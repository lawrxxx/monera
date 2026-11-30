import "server-only";
import type { Address, Hex } from "viem";
import { CELO_CHAIN_ID, USDT_CELO, USDT_DECIMALS } from "@/lib/config/chain";
import type { Corridor } from "@/types/corridor";
import { erc20Allowance, erc20Balance } from "@/lib/blockchain/client";
import { textileAuthMode, requestFirmQuote, TextileError, type TakerProof } from "@/lib/textile/client";
import { hasCode } from "@/lib/blockchain/client";
import { effectiveRate } from "@/lib/textile/rate";
import { buildPermissions } from "@/lib/altana/permissions";
import { buildApprovalReset, checkApproval, checkSwap } from "@/lib/agent/validate";
import { evaluateQuote, MIN_QUOTE_TTL_MS } from "@/lib/agent/decide";
import { prefsView } from "@/lib/agent/run";
import { activity, newId, preferences, tasks, transactions } from "@/lib/store/repo";
import type { ConversionTask } from "@/types/transaction";
import { readConversion, recordConversion } from "./reconcile";

/**
 * Manual conversion: the user converts with their own passkey, no automatic
 * access needed. monera asks Textile for a confirmed rate bound to the
 * user's wallet, checks every returned transaction, and hands the browser the
 * exact calls to approve. The browser executes them as ONE batched wallet
 * action (permission + exchange together), so the permission can never land
 * after the exchange.
 *
 * Textile access: with a live partner key no proof is needed. Without one
 * (keyless, or a test/invalid key that monera ignores on mainnet), Textile
 * asks the taker for a TakerControl proof. The user's passkey signs it as an
 * ERC-1271 signature of their Altana wallet (super-admin key, valid for any
 * caller), which Textile verifies on-chain. That needs the wallet to exist
 * on-chain, i.e. to have made its first transaction.
 */
export async function manualAvailable(): Promise<{ ok: boolean; reason?: string; mode: Awaited<ReturnType<typeof textileAuthMode>> }> {
  return { ok: true, mode: await textileAuthMode() };
}

export interface ProofChallenge {
  taker: Address;
  chainId: number;
  nonce: Hex;
  issuedAt: number;
}

// Same contract scope the automatic assistant gets; reused here only to check targets.
const SCOPE = buildPermissions(1n, "day");

export type PrepareResult =
  | { ok: true; taskId: string; rfqId?: string; claimToken?: string; calls: { to: Address; data: Hex; value: string }[]; quote: { takerPays: string; buyAmount: string; feeAmount: string; rate: number; expiresAt: string } }
  | { ok: false; status: number; error: string; code?: "proof_required" | "wallet_setup_required"; challenge?: ProofChallenge };

export async function prepareManual(wallet: Address, corridor: Corridor, amount: bigint, takerProof?: TakerProof): Promise<PrepareResult> {
  if (amount < 1_000_000n) return { ok: false, status: 400, error: "The smallest conversion is 1 USDT." };
  const balance = await erc20Balance(USDT_CELO, wallet).catch(() => null);
  if (balance === null) return { ok: false, status: 503, error: "We couldn't check your balance on the Celo network. Please try again." };
  if (balance < amount) return { ok: false, status: 400, error: "You don't have enough USDT available for this conversion." };

  let q;
  try {
    q = await requestFirmQuote({ chainId: CELO_CHAIN_ID, sellToken: USDT_CELO, buyToken: corridor.tokenAddress, sellAmount: amount, taker: wallet }, takerProof ? async () => takerProof : undefined);
  } catch (e) {
    if (e instanceof TextileError && e.httpStatus === 401 && e.reason === "proof_of_control_required" && !takerProof) {
      // Textile verifies the proof against the wallet contract, so the wallet must exist on-chain first.
      if (!(await hasCode(wallet).catch(() => false)))
        return { ok: false, status: 409, code: "wallet_setup_required", error: "Your wallet needs a one-time setup on the Celo network before its first conversion. It's a small transaction you approve once." };
      const nonce = `0x${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex")}` as Hex;
      return { ok: false, status: 401, code: "proof_required", error: "Confirm that you own this wallet to get a confirmed rate.", challenge: { taker: wallet, chainId: CELO_CHAIN_ID, nonce, issuedAt: Date.now() } };
    }
    if (e instanceof TextileError && e.httpStatus === 401 && takerProof) return { ok: false, status: 401, error: "The exchange couldn't verify your wallet confirmation. Nothing was sent. Please try again." };
    if (e instanceof TextileError && e.reason === "insufficient_funds") return { ok: false, status: 400, error: "You don't have enough USDT available for this conversion." };
    return { ok: false, status: 503, error: "We can't get a confirmed exchange rate right now. Your funds are safe. Try again later." };
  }
  if (q.status !== "quoted" || !q.quote || !q.transactions?.swap) {
    const partial = q.availableSellAmount ? ` Right now about ${(Number(q.availableSellAmount) / 1e6).toFixed(2)} USDT can be exchanged; try a smaller amount.` : "";
    return { ok: false, status: 409, error: `We can't get a confirmed exchange rate right now. Your funds are safe.${partial}` };
  }
  const quote = q.quote;
  const rate = effectiveRate({ takerPays: quote.takerPays, buyAmount: quote.buyAmount, sellDecimals: USDT_DECIMALS, buyDecimals: corridor.tokenDecimals });
  const prefs = prefsView(await preferences.get(wallet));
  const ev = evaluateQuote({ takerPaysAtomic: BigInt(quote.takerPays), requestedAtomic: amount, rate, expiresAtMs: Date.parse(quote.expiresAt), takerMatches: quote.taker.toLowerCase() === wallet.toLowerCase(), sellTokenMatches: true, buyTokenMatches: true }, { ...prefs, autoConvert: true }, Date.now() + MIN_QUOTE_TTL_MS);
  if (ev.action !== "convert") return { ok: false, status: 409, error: ev.code === "quote_below_floor" ? `${ev.reason} You can lower your minimum rate in settings.` : ev.reason };

  const spender = (quote.spender ?? quote.reactor) as Address;
  const sc = checkSwap({ tx: q.transactions.swap, quoteReactor: quote.reactor as Address, quoteSpender: quote.spender as Address | undefined, perms: SCOPE });
  const ac = checkApproval({ tx: q.transactions.approval, sellToken: USDT_CELO, expectedSpender: spender, requestedAtomic: amount, takerPaysAtomic: BigInt(quote.takerPays), perms: SCOPE });
  if (!sc.ok || !ac.ok) return { ok: false, status: 409, error: "A safety check blocked this conversion. Nothing was sent and your funds are safe." };

  const calls: { to: Address; data: Hex; value: string }[] = [];
  const allowance = await erc20Allowance(USDT_CELO, wallet, spender);
  if (allowance < BigInt(quote.takerPays)) {
    if (allowance > 0n) {
      const r = buildApprovalReset(USDT_CELO, spender);
      calls.push({ to: r.to, data: r.data, value: "0" });
    }
    calls.push({ to: q.transactions.approval.to as Address, data: q.transactions.approval.data as Hex, value: "0" });
  }
  calls.push({ to: q.transactions.swap.to as Address, data: q.transactions.swap.data as Hex, value: "0" });

  const task: ConversionTask = {
    id: newId("cv"), wallet, corridorId: corridor.id, sellToken: USDT_CELO, buyToken: corridor.tokenAddress, sellAtomic: amount.toString(), status: "quoted", rfqId: q.rfqId, claimToken: q.claimToken,
    quote: { sellAmount: quote.sellAmount, buyAmount: quote.buyAmount, feeAmount: quote.feeAmount, takerPays: quote.takerPays, expiresAt: quote.expiresAt, orderDeadline: quote.orderDeadline, reactor: quote.reactor as Address, spender: quote.spender as Address | undefined, rate },
    attempts: 1, simulated: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  await tasks.put(task);
  await activity.log({ wallet, kind: "quote_accepted", title: `Exchange rate confirmed: ${rate.toFixed(2)} ${corridor.tokenSymbol} per USDT`, detail: "Waiting for you to approve the conversion.", simulated: false });
  return { ok: true, taskId: task.id, rfqId: q.rfqId, claimToken: q.claimToken, calls, quote: { takerPays: quote.takerPays, buyAmount: quote.buyAmount, feeAmount: quote.feeAmount, rate, expiresAt: quote.expiresAt } };
}

/**
 * After the browser sent the batch: the Celo receipt decides. Works on any
 * server, with or without the task saved at "Get confirmed rate". Idempotent.
 */
export async function confirmManual(
  wallet: Address,
  txHash: Hex,
  hint: { taskId?: string; rfqId?: string; claimToken?: string },
): Promise<{ status: "settled" | "failed" | "pending" | "unrecognised"; receivedAtomic?: string; spentAtomic?: string; networkFeeAtomic?: string; error?: string }> {
  const r = await readConversion(wallet, txHash, 45_000);
  if (r.state === "pending") {
    // Keep it visible as "waiting for confirmation" (and checked again later) instead of losing it.
    const t = hint.taskId ? await tasks.get(hint.taskId) : null;
    if (t && t.wallet.toLowerCase() === wallet.toLowerCase() && t.status !== "settled") await tasks.put({ ...t, swapTx: txHash, status: "pending_confirmation" });
    return { status: "pending" };
  }
  if (r.state === "reverted") {
    if (await transactions.seen(wallet, `conversion-failed:${txHash.toLowerCase()}`))
      await activity.log({ wallet, kind: "conversion_failed", title: "Conversion failed", detail: "The network rejected the transaction. No money was exchanged.", txHash, simulated: false });
    const t = hint.taskId ? await tasks.get(hint.taskId) : null;
    if (t && t.wallet.toLowerCase() === wallet.toLowerCase()) await tasks.put({ ...t, swapTx: txHash, status: "failed", error: "The network rejected the conversion. No money was exchanged." });
    return { status: "failed", error: "The network rejected the conversion. No money was exchanged." };
  }
  if (r.state === "unrecognised")
    return { status: "unrecognised", error: "This transaction went through, but it doesn't look like a conversion from your wallet. Check your balances and Activity before trying again." };
  await recordConversion(wallet, txHash, r, hint);
  return { status: "settled", receivedAtomic: r.receivedAtomic.toString(), spentAtomic: r.spentAtomic.toString(), networkFeeAtomic: r.networkFeeAtomic.toString() };
}
