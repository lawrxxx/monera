import "server-only";
import { decodeEventLog, erc20Abi, type Address, type Hex, type TransactionReceipt } from "viem";
import { publicClient } from "@/lib/blockchain/client";
import { TEXTILE_CELO, USDT_CELO } from "@/lib/config/chain";
import { CORRIDORS, corridorForToken } from "@/lib/corridors/registry";
import { activity, newId, tasks, transactions } from "@/lib/store/repo";
import { submitRfq } from "@/lib/textile/client";
import type { ConversionTask } from "@/types/transaction";

/**
 * What a Celo receipt says about a USDT → local stablecoin conversion.
 * The receipt is the source of truth; nothing here relies on server memory.
 *
 * A Textile fill (verified on mainnet tx 0x908bd411…ff2278): the reactor
 * (or vault executor) emits its fill event, the maker sends the local
 * stablecoin straight to the wallet, the wallet pays USDT to the maker plus
 * a small protocol fee, and, before any of that, Altana's relay takes its
 * network fee in USDT.
 */
export type ConversionReading =
  | { state: "reverted" }
  | { state: "unrecognised" }
  | { state: "confirmed"; buyToken: Address; receivedAtomic: bigint; spentAtomic: bigint; networkFeeAtomic: bigint; blockNumber: bigint };

const lc = (a: string) => a.toLowerCase();
const SETTLEMENT = [TEXTILE_CELO.limitOrderReactor, TEXTILE_CELO.vaultOrderExecutor].map(lc);
const LOCAL_TOKENS = new Set(CORRIDORS.map((c) => lc(c.tokenAddress)));

export function classifyConversion(receipt: Pick<TransactionReceipt, "status" | "logs" | "blockNumber">, wallet: Address): ConversionReading {
  if (receipt.status !== "success") return { state: "reverted" };
  const me = lc(wallet);
  if (!receipt.logs.some((l) => SETTLEMENT.includes(lc(l.address)))) return { state: "unrecognised" };
  const transfers: { i: number; token: string; from: string; to: string; value: bigint }[] = [];
  receipt.logs.forEach((l, i) => {
    try {
      const ev = decodeEventLog({ abi: erc20Abi, data: l.data, topics: l.topics });
      if (ev.eventName === "Transfer") transfers.push({ i, token: lc(l.address), from: lc(ev.args.from), to: lc(ev.args.to), value: ev.args.value });
    } catch {
      /* not an ERC-20 Transfer */
    }
  });
  const inbound = transfers.filter((t) => LOCAL_TOKENS.has(t.token) && t.to === me);
  if (inbound.length === 0) return { state: "unrecognised" };
  const buyToken = inbound[0]!.token;
  const received = inbound.filter((t) => t.token === buyToken).reduce((s, t) => s + t.value, 0n);
  const firstIn = Math.min(...inbound.map((t) => t.i));
  const makers = new Set(inbound.map((t) => t.from));
  const usdtOut = transfers.filter((t) => t.token === lc(USDT_CELO) && t.from === me);
  // The exchange leg: USDT to the maker(s), plus what follows the incoming stablecoin (protocol fee).
  // Anything else (before the swap) is the relay's network fee.
  const exchange = usdtOut.filter((t) => makers.has(t.to) || t.i > firstIn);
  const spent = exchange.reduce((s, t) => s + t.value, 0n);
  const fee = usdtOut.filter((t) => !exchange.includes(t)).reduce((s, t) => s + t.value, 0n);
  if (spent === 0n) return { state: "unrecognised" };
  return { state: "confirmed", buyToken: buyToken as Address, receivedAtomic: received, spentAtomic: spent, networkFeeAtomic: fee, blockNumber: receipt.blockNumber };
}

/** Read a conversion transaction from Celo. "pending" until a receipt exists. */
export async function readConversion(wallet: Address, hash: Hex, waitMs = 0): Promise<ConversionReading | { state: "pending" }> {
  const pc = publicClient();
  const receipt = waitMs > 0 ? await pc.waitForTransactionReceipt({ hash, timeout: waitMs }).catch(() => null) : await pc.getTransactionReceipt({ hash }).catch(() => null);
  return receipt ? classifyConversion(receipt, wallet) : { state: "pending" };
}

/**
 * Record a confirmed conversion exactly once per transaction hash. Updates the
 * task created at "Get confirmed rate" when this server still has it,
 * otherwise creates the record from the chain alone (so a different server,
 * a reset, or a page refresh never loses it).
 */
export async function recordConversion(
  wallet: Address,
  hash: Hex,
  r: Extract<ConversionReading, { state: "confirmed" }>,
  hint?: { taskId?: string; rfqId?: string; claimToken?: string },
): Promise<ConversionTask> {
  const list = await tasks.list(wallet, 100);
  const corridor = corridorForToken(r.buyToken);
  const existing = list.find((t) => t.swapTx && lc(t.swapTx) === lc(hash)) ?? (hint?.taskId ? list.find((t) => t.id === hint.taskId) ?? (await tasks.get(hint.taskId)) : null);
  const decimals = corridor?.tokenDecimals ?? 18;
  const rate = Number(r.receivedAtomic) / 10 ** decimals / (Number(r.spentAtomic) / 1e6);
  // Already recorded as settled for this hash (e.g. by the automatic-conversion run, which logs its own
  // activity and swap record): mark it seen and stop, so the scan never records it a second time.
  if (existing && lc(existing.wallet) === lc(wallet) && existing.status === "settled" && existing.swapTx && lc(existing.swapTx) === lc(hash)) {
    await transactions.seen(wallet, `conversion:${lc(hash)}`);
    return existing;
  }
  // Date everything by the block, not by when this server noticed it.
  const blockAt = await publicClient().getBlock({ blockNumber: r.blockNumber }).then((b) => new Date(Number(b.timestamp) * 1000).toISOString()).catch(() => null);
  let base: ConversionTask;
  if (existing && lc(existing.wallet) === lc(wallet)) base = existing;
  else {
    // Rebuilt from the chain: date it by its block, not by when this server noticed it.
    const ts = blockAt ?? new Date().toISOString();
    base = { id: newId("cv"), wallet, corridorId: corridor?.id ?? "unknown", sellToken: USDT_CELO, buyToken: r.buyToken, sellAtomic: r.spentAtomic.toString(), status: "pending_confirmation", attempts: 1, simulated: false, createdAt: ts, updatedAt: ts };
  }
  const task: ConversionTask = {
    ...base,
    status: "settled",
    swapTx: hash,
    receivedAtomic: r.receivedAtomic.toString(),
    sellAtomic: r.spentAtomic.toString(),
    error: undefined,
    // Amounts from the chain; the quote's fee/expiry kept when we have them.
    quote: { sellAmount: r.spentAtomic.toString(), buyAmount: r.receivedAtomic.toString(), feeAmount: base.quote?.feeAmount ?? "0", takerPays: r.spentAtomic.toString(), expiresAt: base.quote?.expiresAt ?? "", orderDeadline: base.quote?.orderDeadline ?? "", reactor: (base.quote?.reactor ?? TEXTILE_CELO.limitOrderReactor) as Address, spender: base.quote?.spender, rate },
  };
  if (base.status !== "settled" || !existing) await tasks.put(task);
  // Side effects once per hash, whichever server or path sees it first.
  if (await transactions.seen(wallet, `conversion:${lc(hash)}`)) {
    await transactions.put({ id: newId("tx"), wallet, kind: "swap", status: "confirmed", hash, token: USDT_CELO, amountAtomic: r.spentAtomic.toString(), simulated: false, createdAt: blockAt ?? new Date().toISOString(), updatedAt: blockAt ?? new Date().toISOString() });
    const sym = corridor?.tokenSymbol ?? "local stablecoin";
    await activity.log({ wallet, kind: "conversion_executed", title: `Conversion completed: ${(Number(r.spentAtomic) / 1e6).toFixed(2)} USDT to ${(Number(r.receivedAtomic) / 10 ** decimals).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${sym}`, detail: `Confirmed on Celo. Network fee ${(Number(r.networkFeeAtomic) / 1e6).toFixed(4)} USDT.`, txHash: hash, simulated: false, ...(blockAt ? { at: blockAt } : {}) });
    const rfqId = hint?.rfqId ?? base.rfqId;
    if (rfqId) await submitRfq(rfqId, hash, hint?.claimToken ?? base.claimToken).catch(() => undefined);
  }
  return task;
}
