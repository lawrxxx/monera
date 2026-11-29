import "server-only";
import { decodeEventLog, erc20Abi, type Address, type Hex } from "viem";
import { altana, liveSession, remainingAuthority, sessionOnChain } from "@/lib/altana/server";
import { CELO_CHAIN_ID, TEXTILE_CELO, USDT_CELO, USDT_DECIMALS } from "@/lib/config/chain";
import { appUrl } from "@/lib/config/app";
import { getCorridor } from "@/lib/corridors/registry";
import { checkCorridor } from "@/lib/corridors/live";
import { erc20Allowance, erc20Balance, incomingTransfers, publicClient } from "@/lib/blockchain/client";
import { cancelRfq, requestFirmQuote, submitRfq, takerControlTypedData, TextileError } from "@/lib/textile/client";
import { effectiveRate, toAtomic } from "@/lib/textile/rate";
import { activity, audit, cursors, newId, preferences, sessions, tasks, transactions, withWalletLock } from "@/lib/store/repo";
import { evaluateQuote, onNoQuote, planConversion, DEFAULT_MAX_ATTEMPTS, type Decision, type Prefs } from "./decide";
import { buildApprovalReset, checkApproval, checkSwap } from "./validate";
import { merchantConfigured, SERVICE_PATH } from "@/lib/x402/merchant";
import { payForService } from "@/lib/x402/buyer";
import type { AgentSessionRecord } from "@/types/session";
import type { ConversionTask } from "@/types/transaction";
import type { ReceivingPreferences } from "@/types/wallet";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const nowIso = () => new Date().toISOString();

export function prefsView(p: ReceivingPreferences): Prefs {
  const floor = p.rateFloor.trim() === "" ? null : Number(p.rateFloor);
  return {
    autoConvert: p.autoConvert,
    minConvertAtomic: toAtomic(p.minConvertAmount || "1", USDT_DECIMALS),
    maxConvertAtomic: toAtomic(p.maxConvertAmount || "100", USDT_DECIMALS),
    allowPartial: p.allowPartial,
    rateFloor: floor !== null && Number.isFinite(floor) && floor > 0 ? floor : null,
  };
}

async function logDecision(wallet: Address, d: Decision, title: string) {
  await activity.log({ wallet, kind: "decision", title, detail: d.reason, simulated: false, data: { action: d.action, code: d.code } });
}

/** Record incoming USD₮ transfers since the stored cursor. Receiving never depends on the agent. */
export async function scanIncoming(wallet: Address): Promise<number> {
  const latest = await publicClient().getBlockNumber();
  const stored = await cursors.get(wallet);
  const WINDOW = 9_000n;
  let from = stored ? BigInt(stored) + 1n : latest - WINDOW;
  if (latest - from > WINDOW) from = latest - WINDOW;
  if (from > latest) return 0;
  const logs = await incomingTransfers(USDT_CELO, wallet, from, latest);
  let n = 0;
  for (const l of logs) {
    if (!(await transactions.seen(wallet, `${l.hash}:${l.logIndex}`))) continue;
    n++;
    await transactions.put({ id: newId("tx"), wallet, kind: "incoming", status: "confirmed", hash: l.hash, token: USDT_CELO, amountAtomic: l.value.toString(), counterparty: l.from, simulated: false, createdAt: nowIso(), updatedAt: nowIso() });
    await activity.log({ wallet, kind: "funds_received", title: `Received ${(Number(l.value) / 1e6).toFixed(2)} USD₮`, detail: `From ${l.from} on Celo.`, txHash: l.hash, simulated: false });
  }
  await cursors.set(wallet, latest);
  return n;
}

/** Bring the stored session status in line with the chain. The chain wins. */
export async function reconcileSession(r: AgentSessionRecord): Promise<{ record: AgentSessionRecord; onChainPresent: boolean | null }> {
  if (r.status !== "active") return { record: r, onChainPresent: r.status === "revoked" ? false : null };
  const s = await sessionOnChain(r);
  if (!s.readable) return { record: r, onChainPresent: null };
  let next = { ...r, lastVerifiedAt: nowIso() };
  if (!s.present) {
    next = { ...next, status: "revoked", revokedAt: next.revokedAt ?? nowIso() };
    await activity.log({ wallet: r.wallet, kind: "session_revoked", title: "Agent permission no longer on-chain", detail: "The wallet's account no longer holds the agent key. The agent stopped.", simulated: false });
  } else if (Math.floor(Date.now() / 1000) >= r.expiry) {
    next = { ...next, status: "expired" };
  }
  await sessions.put(next);
  return { record: next, onChainPresent: s.present };
}

async function executeAgentCall(r: AgentSessionRecord, call: { to: Address; data: Hex; value: bigint }) {
  return altana().execute({ session: liveSession(r), chainId: CELO_CHAIN_ID, feeToken: USDT_CELO, calls: [call] });
}

async function receivedFromReceipt(hash: Hex, token: Address, to: Address): Promise<bigint | null> {
  try {
    const rc = await publicClient().getTransactionReceipt({ hash });
    if (rc.status !== "success") return null;
    let total = 0n;
    for (const log of rc.logs) {
      if (log.address.toLowerCase() !== token.toLowerCase()) continue;
      try {
        const ev = decodeEventLog({ abi: erc20Abi, data: log.data, topics: log.topics });
        if (ev.eventName === "Transfer" && (ev.args as { to: Address }).to.toLowerCase() === to.toLowerCase()) total += (ev.args as { value: bigint }).value;
      } catch {
        /* not a Transfer */
      }
    }
    return total;
  } catch {
    return null;
  }
}

export interface RunResult {
  outcome: "locked" | "stopped" | "skipped" | "waiting" | "converted" | "failed" | "rejected";
  reason: string;
  taskId?: string;
}

export async function runAgent(wallet: Address, trigger: "auto" | "manual"): Promise<RunResult> {
  const res = await withWalletLock(wallet, 240, () => runLocked(wallet, trigger));
  return res === "locked" ? { outcome: "locked", reason: "Another agent run is already in progress for this wallet." } : res;
}

async function runLocked(wallet: Address, trigger: "auto" | "manual"): Promise<RunResult> {
  await scanIncoming(wallet).catch(() => 0);
  const prefs = await preferences.get(wallet);
  const pv = prefsView(prefs);
  const corridor = getCorridor(prefs.corridorId);
  const current = await sessions.current(wallet);
  const { record, onChainPresent } = current ? await reconcileSession(current) : { record: null, onChainPresent: null };

  const [balance, authority, live] = await Promise.all([
    erc20Balance(USDT_CELO, wallet).catch(() => null),
    record ? remainingAuthority(record) : Promise.resolve({ limit: 0n, spent: 0n, remaining: 0n, readable: false }),
    corridor ? checkCorridor(corridor) : Promise.resolve(null),
  ]);
  if (balance === null) return { outcome: "skipped", reason: "Could not read the wallet balance from Celo." };

  const plan = planConversion({
    nowS: Math.floor(Date.now() / 1000),
    session: record ? { exists: true, status: record.status, paused: record.paused, expiry: record.expiry, onChainPresent } : { exists: false, status: "none", paused: false, expiry: 0, onChainPresent: null },
    prefs: pv,
    balanceAtomic: balance,
    remainingAuthorityAtomic: authority.remaining,
    authorityReadable: authority.readable,
    corridorLive: live?.status === "live" || live?.status === "thin",
    trigger,
  });
  if (plan.action !== "convert") {
    if (trigger === "manual" || plan.action === "stop") await logDecision(wallet, plan, "Agent decided not to convert");
    return { outcome: plan.action === "stop" ? "stopped" : plan.action === "wait" ? "waiting" : "skipped", reason: plan.reason };
  }
  if (!record || !corridor) return { outcome: "stopped", reason: "No session or corridor." };
  await logDecision(wallet, plan, "Agent decided to convert");

  const task: ConversionTask = { id: newId("cv"), wallet, corridorId: corridor.id, sellToken: USDT_CELO, buyToken: corridor.tokenAddress, sellAtomic: plan.amountAtomic!.toString(), status: "evaluating", attempts: 0, simulated: false, createdAt: nowIso(), updatedAt: nowIso() };
  await tasks.put(task);

  // Paid pre-trade verification over x402 (when the service is configured).
  let r = record;
  if (merchantConfigured().ok) {
    const out = await payForService(r, `${appUrl()}${SERVICE_PATH}`, { kind: "pre_trade", wallet, sellToken: USDT_CELO, buyToken: corridor.tokenAddress, reactor: TEXTILE_CELO.limitOrderReactor });
    r = (await sessions.get(r.id)) ?? r;
    if (out.ok) {
      const verdict = (out.body as { verdict?: string })?.verdict;
      await activity.log({ wallet, kind: "x402_payment", title: `Paid ${(Number(out.amountAtomic) / 1e6).toFixed(2)} USD₮ for pre-trade verification`, detail: `Verdict: ${verdict ?? "unknown"}. Settlement ${out.settlement}.`, txHash: out.settlementTx, simulated: false });
      if (verdict !== "pass") {
        await tasks.put({ ...task, status: "rejected", error: "pre-trade verification failed" });
        return { outcome: "rejected", reason: "Paid verification did not pass. The agent stopped.", taskId: task.id };
      }
    } else {
      await activity.log({ wallet, kind: "x402_refused", title: out.refused ? "x402 payment refused" : "x402 payment failed", detail: `${out.reason} Conversion continues with monera's built-in checks.`, simulated: false });
    }
  } else {
    await activity.log({ wallet, kind: "decision", title: "Paid verification skipped", detail: "The x402 verification service is not configured on this deployment (MERCHANT_SETTLER_KEY / MERCHANT_PAY_TO). Built-in transaction checks still apply.", simulated: false });
  }

  let amount = plan.amountAtomic!;
  for (let attempt = 1; attempt <= DEFAULT_MAX_ATTEMPTS; attempt++) {
    task.attempts = attempt;
    await activity.log({ wallet, kind: "quote_requested", title: `Requested a firm Textile quote (attempt ${attempt})`, detail: `Sell ${(Number(amount) / 1e6).toFixed(2)} USD₮ for ${corridor.tokenSymbol}.`, simulated: false });
    let q;
    try {
      q = await requestFirmQuote({ chainId: CELO_CHAIN_ID, sellToken: USDT_CELO, buyToken: corridor.tokenAddress, sellAmount: amount, taker: wallet }, async () => {
        const { nonce, issuedAt, typedData } = takerControlTypedData(wallet, CELO_CHAIN_ID);
        const signature = await altana().signOrderTypedData({ session: liveSession(r), typedData });
        return { nonce, issuedAt, signature };
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (e instanceof TextileError && e.transient && attempt < DEFAULT_MAX_ATTEMPTS) {
        await sleep(Math.min(e.retryAfterMs ?? 3000, 10_000));
        continue;
      }
      await tasks.put({ ...task, status: "failed", error: msg });
      await activity.log({ wallet, kind: "conversion_failed", title: "Textile request failed", detail: msg, simulated: false });
      return { outcome: "failed", reason: msg, taskId: task.id };
    }

    if (q.status === "no_quote" || !q.quote || !q.transactions) {
      const d = onNoQuote({ reason: q.reason ?? "no_valid_quote", availableSellAtomic: q.availableSellAmount ? BigInt(q.availableSellAmount) : null, retryAfterMs: q.retryAfterMs ?? null, requestedAtomic: amount, attempts: attempt }, pv);
      await activity.log({ wallet, kind: "no_quote", title: "Textile returned no quote", detail: `${q.reason ?? "no_quote"}. ${d.reason}`, simulated: false });
      if (d.action === "convert_partial" && d.amountAtomic) {
        await activity.log({ wallet, kind: "order_split", title: "Order resized to available liquidity", detail: d.reason, simulated: false });
        amount = d.amountAtomic;
        continue;
      }
      if (d.action === "retry_later" && (d.retryAfterMs ?? 0) <= 10_000) {
        await sleep(d.retryAfterMs ?? 2000);
        continue;
      }
      await tasks.put({ ...task, status: "waiting", error: d.reason });
      return { outcome: d.action === "stop" ? "stopped" : "waiting", reason: d.reason, taskId: task.id };
    }

    const quote = q.quote;
    const rate = effectiveRate({ takerPays: quote.takerPays, buyAmount: quote.buyAmount, sellDecimals: USDT_DECIMALS, buyDecimals: corridor.tokenDecimals });
    const spender = (quote.spender ?? quote.reactor) as Address;
    task.rfqId = q.rfqId;
    task.claimToken = q.claimToken;
    task.quote = { sellAmount: quote.sellAmount, buyAmount: quote.buyAmount, feeAmount: quote.feeAmount, takerPays: quote.takerPays, expiresAt: quote.expiresAt, orderDeadline: quote.orderDeadline, reactor: quote.reactor as Address, spender: quote.spender as Address | undefined, rate };
    task.sellAtomic = amount.toString();

    const ev = evaluateQuote({ takerPaysAtomic: BigInt(quote.takerPays), requestedAtomic: amount, rate, expiresAtMs: Date.parse(quote.expiresAt), takerMatches: quote.taker.toLowerCase() === wallet.toLowerCase(), sellTokenMatches: true, buyTokenMatches: true }, pv, Date.now());
    if (ev.action !== "convert") {
      await cancelRfq(q.rfqId, q.claimToken).catch(() => undefined);
      await activity.log({ wallet, kind: "quote_rejected", title: `Quote rejected at ${rate.toFixed(2)} ${corridor.tokenSymbol}/USD₮`, detail: ev.reason, simulated: false });
      if (ev.action === "retry_later" && attempt < DEFAULT_MAX_ATTEMPTS) continue;
      await tasks.put({ ...task, status: ev.action === "wait" ? "waiting" : "rejected", error: ev.reason });
      return { outcome: ev.action === "wait" ? "waiting" : "rejected", reason: ev.reason, taskId: task.id };
    }

    const swapCheck = q.transactions.swap ? checkSwap({ tx: q.transactions.swap, quoteReactor: quote.reactor as Address, quoteSpender: quote.spender as Address | undefined, perms: r.permissions }) : { ok: false, reason: "quote has no swap transaction" };
    const approvalCheck = checkApproval({ tx: q.transactions.approval, sellToken: USDT_CELO, expectedSpender: spender, requestedAtomic: amount, takerPaysAtomic: BigInt(quote.takerPays), perms: r.permissions });
    if (!swapCheck.ok || !approvalCheck.ok) {
      const why = !swapCheck.ok ? swapCheck.reason : approvalCheck.reason;
      await cancelRfq(q.rfqId, q.claimToken).catch(() => undefined);
      await tasks.put({ ...task, status: "rejected", error: why });
      await activity.log({ wallet, kind: "quote_rejected", title: "Quote rejected by transaction checks", detail: why, simulated: false });
      return { outcome: "rejected", reason: why, taskId: task.id };
    }
    await activity.log({ wallet, kind: "quote_accepted", title: `Accepted ${rate.toFixed(2)} ${corridor.tokenSymbol} per USD₮`, detail: `${ev.reason} Textile fee ${(Number(quote.feeAmount) / 1e6).toFixed(4)} USD₮, included in what leaves the wallet.`, simulated: false });
    await tasks.put({ ...task, status: "quoted" });

    // Approval (reset first if a non-zero allowance is too low: USD₮ refuses nonzero -> nonzero).
    const allowance = await erc20Allowance(USDT_CELO, wallet, spender);
    if (allowance < BigInt(quote.takerPays)) {
      await tasks.put({ ...task, status: "approving" });
      if (allowance > 0n) {
        const reset = await executeAgentCall(r, buildApprovalReset(USDT_CELO, spender));
        await transactions.put({ id: newId("tx"), wallet, kind: "approval_reset", status: reset.status === "CONFIRMED" ? "confirmed" : reset.status === "FAILED" ? "failed" : "pending", hash: reset.transactionHash, callsId: reset.callsId, token: USDT_CELO, simulated: false, createdAt: nowIso(), updatedAt: nowIso() });
        if (reset.status !== "CONFIRMED") return failTask(task, `Allowance reset did not confirm (${reset.status}).`);
      }
      const a = q.transactions.approval;
      const ar = await executeAgentCall(r, { to: a.to as Address, data: a.data as Hex, value: 0n });
      task.approvalTx = ar.transactionHash;
      await transactions.put({ id: newId("tx"), wallet, kind: "approval", status: ar.status === "CONFIRMED" ? "confirmed" : ar.status === "FAILED" ? "failed" : "pending", hash: ar.transactionHash, callsId: ar.callsId, token: USDT_CELO, amountAtomic: approvalCheck.amount?.toString(), counterparty: spender, simulated: false, createdAt: nowIso(), updatedAt: nowIso() });
      await activity.log({ wallet, kind: "approval_sent", title: ar.status === "CONFIRMED" ? "Approved USD₮ for Textile settlement" : `Approval ${ar.status.toLowerCase()}`, detail: `Spender ${spender}.`, txHash: ar.transactionHash, simulated: false });
      if (ar.status !== "CONFIRMED") return failTask(task, `Approval did not confirm (${ar.status}).`);
    }

    if (Date.now() >= Date.parse(quote.expiresAt)) {
      await cancelRfq(q.rfqId, q.claimToken).catch(() => undefined);
      await activity.log({ wallet, kind: "quote_rejected", title: "Quote expired during approval", detail: "Requesting a fresh quote instead of sending a late swap.", simulated: false });
      continue;
    }

    await tasks.put({ ...task, status: "swapping" });
    const s = q.transactions.swap!;
    const sr = await executeAgentCall(r, { to: s.to as Address, data: s.data as Hex, value: 0n });
    task.swapTx = sr.transactionHash;
    await transactions.put({ id: newId("tx"), wallet, kind: "swap", status: sr.status === "CONFIRMED" ? "confirmed" : sr.status === "FAILED" ? "failed" : "pending", hash: sr.transactionHash, callsId: sr.callsId, token: USDT_CELO, amountAtomic: quote.takerPays, counterparty: s.to as Address, simulated: false, createdAt: nowIso(), updatedAt: nowIso() });
    if (sr.transactionHash) await submitRfq(q.rfqId, sr.transactionHash, q.claimToken).catch(() => undefined);
    if (sr.status !== "CONFIRMED" || !sr.transactionHash) return failTask(task, `Swap ${sr.status.toLowerCase()}; nothing is reported as converted until the chain confirms it.`);

    const received = await receivedFromReceipt(sr.transactionHash, corridor.tokenAddress, wallet);
    if (received === null) return failTask(task, "Swap receipt is not a success. Not counted as converted.");
    task.receivedAtomic = received.toString();
    await tasks.put({ ...task, status: "settled" });
    await activity.log({ wallet, kind: "conversion_executed", title: `Converted ${(Number(quote.takerPays) / 1e6).toFixed(2)} USD₮ to ${(Number(received) / 10 ** corridor.tokenDecimals).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${corridor.tokenSymbol}`, detail: `Rate ${rate.toFixed(2)}. Settled on Celo by Textile's reactor.`, txHash: sr.transactionHash, simulated: false });
    await audit.log({ wallet, actor: "agent", action: "conversion", detail: `${quote.takerPays} USDT atomic -> ${received} ${corridor.tokenSymbol} atomic, tx ${sr.transactionHash}` });
    return { outcome: "converted", reason: `Converted at ${rate.toFixed(2)}.`, taskId: task.id };
  }
  await tasks.put({ ...task, status: "waiting", error: "attempts exhausted" });
  return { outcome: "waiting", reason: "No usable quote after the retry limit.", taskId: task.id };
}

async function failTask(task: ConversionTask, why: string): Promise<RunResult> {
  await tasks.put({ ...task, status: "failed", error: why });
  await activity.log({ wallet: task.wallet, kind: "conversion_failed", title: "Conversion did not complete", detail: why, txHash: task.swapTx ?? task.approvalTx, simulated: false });
  return { outcome: "failed", reason: why, taskId: task.id };
}

/**
 * Prove on-chain enforcement, with monera's own guard deliberately bypassed so
 * the Altana account itself must refuse:
 *  - active session: a call OUTSIDE the allowlist (cNGN.approve, never granted)
 *  - revoked session: a call that WAS allowed (USD₮.approve(reactor, 0)) —
 *    the key itself is gone, so even an in-scope call fails.
 * Both calls approve 0, so nothing could move even if one were accepted.
 */
export async function enforcementTest(r: AgentSessionRecord): Promise<{ rejected: boolean; detail: string; hash?: Hex; mode: "unauthorised_target" | "after_revoke" }> {
  const mode = r.status === "revoked" ? "after_revoke" : "unauthorised_target";
  const target = (mode === "after_revoke" ? USDT_CELO : "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f") as Address;
  const data = ("0x095ea7b3" + TEXTILE_CELO.limitOrderReactor.slice(2).toLowerCase().padStart(64, "0") + "0".repeat(64)) as Hex;
  try {
    const res = await executeAgentCall(r, { to: target, data, value: 0n });
    const rejected = res.status !== "CONFIRMED";
    return { mode, rejected, detail: rejected ? `Relay/account refused the call (status ${res.status}${res.statusCode ? `, code ${res.statusCode}` : ""}).` : "UNEXPECTED: the call was accepted.", hash: res.transactionHash };
  } catch (e) {
    return { mode, rejected: true, detail: `Refused before inclusion: ${(e instanceof Error ? e.message : String(e)).slice(0, 300)}` };
  }
}
