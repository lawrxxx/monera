import "server-only";
import type { Address, Hex } from "viem";
import { CELO_CHAIN_ID, USDT_CELO, USDT_DECIMALS } from "@/lib/config/chain";
import type { Corridor } from "@/types/corridor";
import { erc20Allowance, erc20Balance, publicClient } from "@/lib/blockchain/client";
import { textileAuthMode, requestFirmQuote, submitRfq, TextileError, type TakerProof } from "@/lib/textile/client";
import { hasCode } from "@/lib/blockchain/client";
import { effectiveRate } from "@/lib/textile/rate";
import { buildPermissions } from "@/lib/altana/permissions";
import { buildApprovalReset, checkApproval, checkSwap } from "@/lib/agent/validate";
import { evaluateQuote, MIN_QUOTE_TTL_MS } from "@/lib/agent/decide";
import { prefsView } from "@/lib/agent/run";
import { activity, newId, preferences, tasks, transactions } from "@/lib/store/repo";
import type { ConversionTask } from "@/types/transaction";
import { decodeEventLog, erc20Abi } from "viem";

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
  | { ok: true; taskId: string; calls: { to: Address; data: Hex; value: string }[]; quote: { takerPays: string; buyAmount: string; feeAmount: string; rate: number; expiresAt: string } }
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
  return { ok: true, taskId: task.id, calls, quote: { takerPays: quote.takerPays, buyAmount: quote.buyAmount, feeAmount: quote.feeAmount, rate, expiresAt: quote.expiresAt } };
}

/** After the browser sent the batch: verify it on Celo and record what actually arrived. Idempotent. */
export async function confirmManual(wallet: Address, taskId: string, txHash: Hex, corridor: Corridor): Promise<{ status: "settled" | "failed" | "pending"; receivedAtomic?: string; error?: string }> {
  const t = await tasks.get(taskId);
  if (!t || t.wallet.toLowerCase() !== wallet.toLowerCase()) return { status: "failed", error: "Unknown conversion." };
  if (t.status === "settled") return { status: "settled", receivedAtomic: t.receivedAtomic };
  if (t.swapTx && t.swapTx.toLowerCase() !== txHash.toLowerCase()) return { status: "failed", error: "This conversion was already linked to another transaction." };
  await tasks.put({ ...t, swapTx: txHash, status: "pending_confirmation" });
  let rc;
  try {
    rc = await publicClient().waitForTransactionReceipt({ hash: txHash, timeout: 45_000 });
  } catch {
    return { status: "pending" };
  }
  if (rc.status !== "success") {
    await tasks.put({ ...t, swapTx: txHash, status: "failed", error: "The network rejected the conversion. No money was exchanged." });
    await activity.log({ wallet, kind: "conversion_failed", title: "Conversion failed", detail: "The network rejected the transaction. No money was exchanged.", txHash, simulated: false });
    return { status: "failed", error: "The network rejected the conversion. No money was exchanged." };
  }
  let received = 0n;
  for (const log of rc.logs) {
    if (log.address.toLowerCase() !== corridor.tokenAddress.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: erc20Abi, data: log.data, topics: log.topics });
      if (ev.eventName === "Transfer" && (ev.args as { to: Address }).to.toLowerCase() === wallet.toLowerCase()) received += (ev.args as { value: bigint }).value;
    } catch {
      /* not a Transfer */
    }
  }
  if (received === 0n) {
    await tasks.put({ ...t, swapTx: txHash, status: "failed", error: `The transaction succeeded but no ${corridor.tokenSymbol} arrived.` });
    return { status: "failed", error: `The transaction went through but no ${corridor.tokenSymbol} arrived. Please check Celoscan.` };
  }
  await tasks.put({ ...t, swapTx: txHash, status: "settled", receivedAtomic: received.toString() });
  await transactions.put({ id: newId("tx"), wallet, kind: "swap", status: "confirmed", hash: txHash, token: USDT_CELO, amountAtomic: t.quote?.takerPays, simulated: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
  if (t.rfqId) await submitRfq(t.rfqId, txHash, t.claimToken).catch(() => undefined);
  await activity.log({ wallet, kind: "conversion_executed", title: `Conversion completed: ${(Number(t.quote?.takerPays ?? t.sellAtomic) / 1e6).toFixed(2)} USDT to ${(Number(received) / 10 ** corridor.tokenDecimals).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${corridor.tokenSymbol}`, detail: "Approved by you and confirmed on Celo.", txHash, simulated: false });
  return { status: "settled", receivedAtomic: received.toString() };
}
