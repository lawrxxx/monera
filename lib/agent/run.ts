import "server-only";
import { decodeEventLog, erc20Abi, type Address, type Hex } from "viem";
import { altana, liveSession, remainingAuthority, sessionOnChain } from "@/lib/altana/server";
import { CELO_CHAIN_ID, TEXTILE_CELO, USDT_CELO, USDT_DECIMALS } from "@/lib/config/chain";
import { appUrl } from "@/lib/config/app";
import { getCorridor } from "@/lib/corridors/registry";
import { checkCorridor } from "@/lib/corridors/live";
import { erc20Allowance, erc20Balance, incomingTransfers, LOG_CHUNK, publicClient, receiptStatus } from "@/lib/blockchain/client";
import { cancelRfq, requestFirmQuote, rfqStatus, submitRfq, takerControlTypedData, TextileError } from "@/lib/textile/client";
import { effectiveRate, toAtomic } from "@/lib/textile/rate";
import { readConversion, recordConversion } from "@/lib/conversion/reconcile";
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

const BLOCKS_PER_DAY = 86_400n; // Celo: ~1 s blocks
const FORWARD_CAP = 30n * LOG_CHUNK; // at most ~41 h scanned forward per run
const BACKFILL_PER_RUN = 10n * LOG_CHUNK;
const HISTORY_DAYS = 7n;

/**
 * Rebuild incoming payments from Celo itself, so history survives even if
 * the database is reset: scan forward from the last checkpoint, and backfill
 * up to 7 days a little at a time. Covers incoming USDT and incoming local
 * stablecoin (which includes conversion proceeds). Receiving never depends on
 * automatic conversion. A chunk that fails stops the scan without moving the
 * checkpoint past unread blocks.
 */
export async function scanIncoming(wallet: Address, localToken?: { address: Address; symbol: string; decimals: number }): Promise<number> {
  const latest = await publicClient().getBlockNumber();
  const tokens = [{ address: USDT_CELO, symbol: "USDT", decimals: USDT_DECIMALS, kind: "incoming" as const }, ...(localToken ? [{ ...localToken, kind: "incoming_local" as const }] : [])];
  let n = 0;
  for (const t of tokens) {
    const fwd = await cursors.get(wallet, t.address, "fwd");
    let from = fwd ? BigInt(fwd) + 1n : latest - 4n * LOG_CHUNK;
    if (latest - from > FORWARD_CAP) from = latest - FORWARD_CAP;
    const ranges: [bigint, bigint][] = [];
    if (from <= latest) ranges.push([from, latest]);
    const backStr = await cursors.get(wallet, t.address, "back");
    const back = backStr ? BigInt(backStr) : from;
    const floor = latest - HISTORY_DAYS * BLOCKS_PER_DAY;
    if (back > floor) ranges.push([back - BACKFILL_PER_RUN > floor ? back - BACKFILL_PER_RUN : floor, back - 1n]);
    for (const [a, b] of ranges) {
      const logs = await incomingTransfers(t.address, wallet, a, b);
      for (const l of logs) {
        if (!(await transactions.seen(wallet, `${l.hash}:${l.logIndex}`))) continue;
        n++;
        const amount = (Number(l.value) / 10 ** t.decimals).toLocaleString("en-US", { maximumFractionDigits: 2 });
        // Conversion proceeds come from the maker, not from Textile's contract, so read the receipt:
        // a Textile fill paying this wallet is recorded as a conversion (once per hash), not as a payment.
        let fromConversion = t.kind === "incoming_local" && isTextileSettlement(l.from);
        if (t.kind === "incoming_local" && !fromConversion) {
          const r = await readConversion(wallet, l.hash).catch(() => null);
          if (r?.state === "confirmed") {
            fromConversion = true;
            await recordConversion(wallet, l.hash, r).catch((e) => console.error("[monera] record conversion", e instanceof Error ? e.message : e));
          }
        }
        await transactions.put({ id: newId("tx"), wallet, kind: t.kind, status: "confirmed", hash: l.hash, token: t.address, amountAtomic: l.value.toString(), counterparty: l.from, note: fromConversion ? "conversion proceeds" : undefined, simulated: false, createdAt: nowIso(), updatedAt: nowIso() });
        if (!fromConversion) {
          await activity.log({ wallet, kind: "funds_received", title: `Payment received: ${amount} ${t.symbol}`, detail: `Confirmed on the Celo network. Sent from ${l.from}.`, txHash: l.hash, simulated: false });
        }
      }
      if (b === latest) await cursors.set(wallet, t.address, "fwd", latest);
      else await cursors.set(wallet, t.address, "back", a);
    }
    if (!fwd && !backStr) await cursors.set(wallet, t.address, "back", from);
  }
  return n;
}

function isTextileSettlement(a: Address): boolean {
  const x = a.toLowerCase();
  return x === TEXTILE_CELO.limitOrderReactor.toLowerCase() || x === TEXTILE_CELO.vaultOrderExecutor.toLowerCase();
}

/** Bring the stored session status in line with the chain. The chain wins. */
export async function reconcileSession(r: AgentSessionRecord): Promise<{ record: AgentSessionRecord; onChainPresent: boolean | null }> {
  if (r.status !== "active") return { record: r, onChainPresent: r.status === "revoked" ? false : null };
  const s = await sessionOnChain(r);
  if (!s.readable) return { record: r, onChainPresent: null };
  let next = { ...r, lastVerifiedAt: nowIso() };
  if (!s.present) {
    next = { ...next, status: "revoked", revokedAt: next.revokedAt ?? nowIso() };
    await activity.log({ wallet: r.wallet, kind: "session_revoked", title: "Automatic conversion stopped", detail: "Your wallet no longer gives monera access, so it can't convert for you. Your wallet still receives payments.", simulated: false });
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
  outcome: "locked" | "stopped" | "skipped" | "waiting" | "converted" | "failed" | "rejected" | "pending";
  reason: string;
  taskId?: string;
}

export async function runAgent(wallet: Address, trigger: "auto" | "manual"): Promise<RunResult> {
  const res = await withWalletLock(wallet, 240, () => runLocked(wallet, trigger));
  return res === "locked" ? { outcome: "locked", reason: "monera is already working on a conversion for this wallet. Please wait a moment." } : res;
}

const fmt = (atomic: string | bigint, decimals: number) => (Number(atomic) / 10 ** decimals).toLocaleString("en-US", { maximumFractionDigits: 2 });

function txStatusOf(s: "PENDING" | "CONFIRMED" | "FAILED") {
  return s === "CONFIRMED" ? ("confirmed" as const) : s === "FAILED" ? ("failed" as const) : ("pending" as const);
}

/**
 * Before starting anything new, settle what we don't know yet. A conversion
 * whose transaction was sent but not confirmed is checked on Celo (and with
 * Textile). monera never sends a second conversion while the first one's
 * outcome is unknown, so a slow network can't cause a double conversion.
 */
async function reconcilePending(wallet: Address): Promise<RunResult | null> {
  const recent = await tasks.list(wallet, 15);
  for (const t of recent.filter((x) => x.status === "pending_confirmation" || x.status === "approving" || x.status === "swapping")) {
    const corridor = getCorridor(t.corridorId);
    if (t.swapTx) {
      const st = await receiptStatus(t.swapTx);
      if (st === "confirmed" && corridor) {
        const received = await receivedFromReceipt(t.swapTx, t.buyToken, wallet);
        await tasks.put({ ...t, status: "settled", receivedAtomic: received?.toString(), error: undefined });
        if (await transactions.seen(wallet, `conversion:${t.swapTx.toLowerCase()}`)) await activity.log({ wallet, kind: "conversion_executed", title: `Conversion completed: ${fmt(t.quote?.takerPays ?? t.sellAtomic, USDT_DECIMALS)} USDT to ${received !== null ? fmt(received, corridor.tokenDecimals) : "?"} ${corridor.tokenSymbol}`, detail: "Confirmed on the Celo network after a delay.", txHash: t.swapTx, simulated: false });
        continue;
      }
      if (st === "failed") {
        await tasks.put({ ...t, status: "failed", error: "The conversion transaction was rejected by the network. No money was exchanged." });
        await activity.log({ wallet, kind: "conversion_failed", title: "Conversion failed", detail: "The network rejected the transaction. No money was exchanged.", txHash: t.swapTx, simulated: false });
        continue;
      }
      return { outcome: "pending", reason: "A previous conversion is still being confirmed. monera won't start another one until it knows the result.", taskId: t.id };
    }
    // No hash yet: ask Textile whether the order filled.
    if (t.rfqId) {
      const status = await rfqStatus(t.rfqId, t.claimToken).catch(() => null);
      if (status?.status === "filled" && status.txHash) {
        await tasks.put({ ...t, swapTx: status.txHash as Hex, status: "pending_confirmation" });
        return reconcilePending(wallet);
      }
      if (status && ["expired", "failed", "no_quote"].includes(status.status)) {
        await tasks.put({ ...t, status: "failed", error: "The exchange rate expired before the conversion completed. No money was exchanged." });
        continue;
      }
      if (t.quote && Date.now() > Date.parse(t.quote.orderDeadline) + 5 * 60_000 && status?.status !== "submitted") {
        await tasks.put({ ...t, status: "failed", error: "The conversion did not go through before its deadline. No money was exchanged." });
        continue;
      }
      return { outcome: "pending", reason: "A previous conversion is still being confirmed. monera won't start another one until it knows the result.", taskId: t.id };
    }
    await tasks.put({ ...t, status: "failed", error: "Interrupted before anything was sent." });
  }
  return null;
}

async function runLocked(wallet: Address, trigger: "auto" | "manual"): Promise<RunResult> {
  const saved = await preferences.find(wallet);
  // Never convert on assumed defaults: without the user's saved choice we don't know which currency they want.
  if (!saved && trigger === "auto") return { outcome: "skipped", reason: "Your conversion preferences aren't saved on monera right now, so automatic conversion is waiting. Open monera to restore them." };
  const prefs = saved ?? (await preferences.get(wallet));
  const pv = prefsView(prefs);
  const corridor = getCorridor(prefs.corridorId);
  await scanIncoming(wallet, corridor ? { address: corridor.tokenAddress, symbol: corridor.tokenSymbol, decimals: corridor.tokenDecimals } : undefined).catch((e) => console.error("[monera] history scan", e instanceof Error ? e.message : e));

  const pending = await reconcilePending(wallet);
  if (pending) return pending;

  const current = await sessions.current(wallet);
  const { record, onChainPresent } = current ? await reconcileSession(current) : { record: null, onChainPresent: null };

  const [balance, authority, live] = await Promise.all([
    erc20Balance(USDT_CELO, wallet).catch(() => null),
    record ? remainingAuthority(record) : Promise.resolve({ limit: 0n, spent: 0n, remaining: 0n, readable: false }),
    corridor ? checkCorridor(corridor) : Promise.resolve(null),
  ]);
  if (balance === null) return { outcome: "skipped", reason: "We couldn't read your balance from the Celo network just now. Please try again." };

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
    if (trigger === "manual" || plan.action === "stop") await logDecision(wallet, plan, "No conversion right now");
    return { outcome: plan.action === "stop" ? "stopped" : plan.action === "wait" ? "waiting" : "skipped", reason: plan.reason };
  }
  if (!record || !corridor) return { outcome: "stopped", reason: "Automatic conversion is not set up." };
  await logDecision(wallet, plan, "Starting a conversion");

  const task: ConversionTask = { id: newId("cv"), wallet, corridorId: corridor.id, sellToken: USDT_CELO, buyToken: corridor.tokenAddress, sellAtomic: plan.amountAtomic!.toString(), status: "evaluating", attempts: 0, simulated: false, createdAt: nowIso(), updatedAt: nowIso() };
  await tasks.put(task);

  // Paid verification over x402, when the service is configured on this deployment.
  let r = record;
  if (merchantConfigured().ok) {
    const out = await payForService(r, `${appUrl()}${SERVICE_PATH}`, { kind: "pre_trade", wallet, sellToken: USDT_CELO, buyToken: corridor.tokenAddress, reactor: TEXTILE_CELO.limitOrderReactor }, task.id);
    r = (await sessions.get(r.id)) ?? r;
    if (out.ok) {
      const verdict = (out.body as { verdict?: string })?.verdict;
      await activity.log({ wallet, kind: "x402_payment", title: `Safety check paid: ${(Number(out.amountAtomic) / 1e6).toFixed(2)} USDT`, detail: verdict === "pass" ? "The exchange contracts and tokens were checked and look correct." : "The safety check found a problem.", txHash: out.settlementTx, simulated: false });
      if (verdict !== "pass") {
        await tasks.put({ ...task, status: "rejected", error: "The safety check did not pass." });
        return { outcome: "rejected", reason: "The safety check found a problem, so monera did not convert. Your funds are safe.", taskId: task.id };
      }
    } else {
      await activity.log({ wallet, kind: "x402_refused", title: out.refused ? "Safety check not purchased" : "Safety check payment failed", detail: `${out.reason} monera still runs its own checks before converting.`, simulated: false });
    }
  }

  let amount = plan.amountAtomic!;
  for (let attempt = 1; attempt <= DEFAULT_MAX_ATTEMPTS; attempt++) {
    task.attempts = attempt;
    await activity.log({ wallet, kind: "quote_requested", title: "Asking for a confirmed exchange rate", detail: `${fmt(amount, USDT_DECIMALS)} USDT to ${corridor.tokenSymbol}${attempt > 1 ? ` (try ${attempt})` : ""}.`, simulated: false });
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
      const friendly = e instanceof TextileError && e.reason === "insufficient_funds" ? "You don't have enough USDT available for this conversion." : "We can't get a confirmed exchange rate right now. Your funds are safe. monera will try again later.";
      await tasks.put({ ...task, status: "failed", error: msg });
      await activity.log({ wallet, kind: "conversion_failed", title: "Couldn't get an exchange rate", detail: friendly, simulated: false });
      return { outcome: "failed", reason: friendly, taskId: task.id };
    }

    if (q.status === "no_quote" || !q.quote || !q.transactions) {
      const d = onNoQuote({ reason: q.reason ?? "no_valid_quote", availableSellAtomic: q.availableSellAmount ? BigInt(q.availableSellAmount) : null, retryAfterMs: q.retryAfterMs ?? null, requestedAtomic: amount, attempts: attempt }, pv);
      await activity.log({ wallet, kind: "no_quote", title: "No exchange rate available", detail: d.reason, simulated: false });
      if (d.action === "convert_partial" && d.amountAtomic) {
        await activity.log({ wallet, kind: "order_split", title: "Converting part of your balance", detail: d.reason, simulated: false });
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
      await activity.log({ wallet, kind: "quote_rejected", title: ev.code === "quote_below_floor" ? "Waiting for a better rate" : "Exchange rate not used", detail: ev.reason, simulated: false });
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
      await activity.log({ wallet, kind: "quote_rejected", title: "Conversion blocked by a safety check", detail: `monera checks every transaction before signing. This one didn't pass (${why}), so nothing was sent. Your funds are safe.`, simulated: false });
      return { outcome: "rejected", reason: "A safety check blocked this conversion. Nothing was sent and your funds are safe.", taskId: task.id };
    }
    await activity.log({ wallet, kind: "quote_accepted", title: `Rate confirmed: ${rate.toFixed(2)} ${corridor.tokenSymbol} per USDT`, detail: `${ev.reason} Exchange fee ${(Number(quote.feeAmount) / 1e6).toFixed(4)} USDT, already included.`, simulated: false });
    await tasks.put({ ...task, status: "quoted" });

    // Permission to use USDT (reset to zero first when needed: USDT refuses nonzero -> nonzero).
    const allowance = await erc20Allowance(USDT_CELO, wallet, spender);
    if (allowance < BigInt(quote.takerPays)) {
      await tasks.put({ ...task, status: "approving" });
      if (allowance > 0n) {
        const reset = await executeAgentCall(r, buildApprovalReset(USDT_CELO, spender));
        await transactions.put({ id: newId("tx"), wallet, kind: "approval_reset", status: txStatusOf(reset.status), hash: reset.transactionHash, callsId: reset.callsId, token: USDT_CELO, simulated: false, createdAt: nowIso(), updatedAt: nowIso() });
        if (reset.status !== "CONFIRMED") return failTask(task, reset.status === "PENDING" ? "Still waiting for the network to confirm a permission update. Nothing was exchanged; monera will check again." : "The network rejected a permission update. Nothing was exchanged.");
      }
      const a = q.transactions.approval;
      const ar = await executeAgentCall(r, { to: a.to as Address, data: a.data as Hex, value: 0n });
      task.approvalTx = ar.transactionHash;
      await transactions.put({ id: newId("tx"), wallet, kind: "approval", status: txStatusOf(ar.status), hash: ar.transactionHash, callsId: ar.callsId, token: USDT_CELO, amountAtomic: approvalCheck.amount?.toString(), counterparty: spender, simulated: false, createdAt: nowIso(), updatedAt: nowIso() });
      await activity.log({ wallet, kind: "approval_sent", title: ar.status === "CONFIRMED" ? "Allowed the exchange to use your USDT" : "Permission to use USDT not confirmed", detail: `Only the amount needed for this conversion (${fmt(quote.takerPays, USDT_DECIMALS)} USDT).`, txHash: ar.transactionHash, simulated: false });
      if (ar.status !== "CONFIRMED") return failTask(task, ar.status === "PENDING" ? "The network hasn't confirmed the permission yet. Nothing was exchanged; monera will check again." : "The network rejected the permission. Nothing was exchanged.");
    }

    if (Date.now() >= Date.parse(quote.expiresAt)) {
      await cancelRfq(q.rfqId, q.claimToken).catch(() => undefined);
      await activity.log({ wallet, kind: "quote_rejected", title: "Exchange rate expired", detail: "The rate expired while preparing. Asking for a new one instead of sending late.", simulated: false });
      continue;
    }

    await tasks.put({ ...task, status: "swapping" });
    const s = q.transactions.swap!;
    const sr = await executeAgentCall(r, { to: s.to as Address, data: s.data as Hex, value: 0n });
    task.swapTx = sr.transactionHash;
    await transactions.put({ id: newId("tx"), wallet, kind: "swap", status: txStatusOf(sr.status), hash: sr.transactionHash, callsId: sr.callsId, token: USDT_CELO, amountAtomic: quote.takerPays, counterparty: s.to as Address, simulated: false, createdAt: nowIso(), updatedAt: nowIso() });
    if (sr.transactionHash) await submitRfq(q.rfqId, sr.transactionHash, q.claimToken).catch(() => undefined);
    if (sr.status === "PENDING") {
      // Unknown outcome: never resend. The next run checks the chain first (reconcilePending).
      await tasks.put({ ...task, status: "pending_confirmation" });
      await activity.log({ wallet, kind: "decision", title: "Waiting for confirmation", detail: "The conversion was sent and is waiting for the network to confirm it. monera will not send it again.", txHash: sr.transactionHash, simulated: false });
      return { outcome: "pending", reason: "Your conversion was sent and is waiting for the network to confirm it.", taskId: task.id };
    }
    if (sr.status !== "CONFIRMED" || !sr.transactionHash) return failTask(task, "The network rejected the conversion. No money was exchanged.");

    const received = await receivedFromReceipt(sr.transactionHash, corridor.tokenAddress, wallet);
    if (received === null) return failTask(task, "The conversion couldn't be confirmed on the network, so it isn't counted as completed.");
    task.receivedAtomic = received.toString();
    await tasks.put({ ...task, status: "settled" });
    await transactions.seen(wallet, `conversion:${sr.transactionHash.toLowerCase()}`); // recorded here; the chain scan must not record it again
    await activity.log({ wallet, kind: "conversion_executed", title: `Conversion completed: ${fmt(quote.takerPays, USDT_DECIMALS)} USDT to ${fmt(received, corridor.tokenDecimals)} ${corridor.tokenSymbol}`, detail: `Rate ${rate.toFixed(2)} ${corridor.tokenSymbol} per USDT. Fee ${(Number(quote.feeAmount) / 1e6).toFixed(4)} USDT. Confirmed on Celo.`, txHash: sr.transactionHash, simulated: false });
    await audit.log({ wallet, actor: "agent", action: "conversion", detail: `${quote.takerPays} USDT atomic -> ${received} ${corridor.tokenSymbol} atomic, tx ${sr.transactionHash}` });
    return { outcome: "converted", reason: `Converted ${fmt(quote.takerPays, USDT_DECIMALS)} USDT to ${fmt(received, corridor.tokenDecimals)} ${corridor.tokenSymbol}.`, taskId: task.id };
  }
  await tasks.put({ ...task, status: "waiting", error: "attempts exhausted" });
  return { outcome: "waiting", reason: "We can't get a confirmed exchange rate right now. Your funds are safe. monera will try again later.", taskId: task.id };
}

async function failTask(task: ConversionTask, why: string): Promise<RunResult> {
  const pendingish = /hasn't confirmed|Still waiting/.test(why);
  await tasks.put({ ...task, status: pendingish ? "pending_confirmation" : "failed", error: why });
  await activity.log({ wallet: task.wallet, kind: "conversion_failed", title: pendingish ? "Waiting for confirmation" : "Conversion failed", detail: why, txHash: task.swapTx ?? task.approvalTx, simulated: false });
  return { outcome: pendingish ? "pending" : "failed", reason: why, taskId: task.id };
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
