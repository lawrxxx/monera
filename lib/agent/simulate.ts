import { checkSession, evaluateQuote, evaluateX402, onNoQuote, planConversion, type Prefs, type SessionView } from "./decide";
import { isAllowedTarget, buildPermissions } from "@/lib/altana/permissions";
import { USDT_CELO } from "@/lib/config/chain";

/**
 * Backup demo for unreliable networks. Every event is SIMULATED: it runs the
 * real decision engine against scripted market responses and never touches
 * the chain or Textile. Nothing here has a transaction hash, by design.
 */
export interface SimEvent {
  step: number;
  title: string;
  detail: string;
  outcome: string;
  simulated: true;
}

export function runSimulation(opts: { rateFloor: number | null; marketRate: number }): SimEvent[] {
  const ev: SimEvent[] = [];
  const push = (title: string, detail: string, outcome: string) => ev.push({ step: ev.length + 1, title, detail, outcome, simulated: true });
  const nowS = Math.floor(Date.now() / 1000);
  const prefs: Prefs = { autoConvert: true, minConvertAtomic: 1_000_000n, maxConvertAtomic: 100_000_000n, allowPartial: true, rateFloor: opts.rateFloor };
  const session: SessionView = { exists: true, status: "active", paused: false, expiry: nowS + 86400, onChainPresent: true };
  const perms = buildPermissions(60_000_000n, "day");

  push("Funds received", "50.00 USD₮ arrived from a sender abroad (scripted).", "recorded");
  const plan = planConversion({ nowS, session, prefs, balanceAtomic: 50_000_000n, remainingAuthorityAtomic: 60_000_000n, authorityReadable: true, corridorLive: true, trigger: "auto" });
  push("Agent plans a conversion", plan.reason, plan.action);

  const pay = evaluateX402({ priceAtomic: 10_000n, asset: USDT_CELO, expectedAsset: USDT_CELO, budgetRemainingAtomic: 15_000n, maxPriceAtomic: 50_000n });
  push("x402: pre-trade verification", pay.reason, pay.action === "convert" ? "paid" : "refused");
  const pay2 = evaluateX402({ priceAtomic: 10_000n, asset: USDT_CELO, expectedAsset: USDT_CELO, budgetRemainingAtomic: 5_000n, maxPriceAtomic: 50_000n });
  push("x402: a second paid call", pay2.reason, pay2.action === "convert" ? "paid" : "refused");

  const nq1 = onNoQuote({ reason: "no_valid_quote", availableSellAtomic: null, retryAfterMs: null, requestedAtomic: plan.amountAtomic!, attempts: 1 }, prefs);
  push("Textile: no_quote", nq1.reason, nq1.action);
  const nq2 = onNoQuote({ reason: "no_valid_quote", availableSellAtomic: 30_000_000n, retryAfterMs: null, requestedAtomic: plan.amountAtomic!, attempts: 2 }, prefs);
  push("Textile: partial depth", nq2.reason, nq2.action);

  const q = evaluateQuote({ takerPaysAtomic: nq2.amountAtomic ?? 30_000_000n, requestedAtomic: nq2.amountAtomic ?? 30_000_000n, rate: opts.marketRate, expiresAtMs: Date.now() + 40_000, takerMatches: true, sellTokenMatches: true, buyTokenMatches: true }, prefs, Date.now());
  push("Quote evaluated", q.reason, q.action === "convert" ? "accepted" : q.action);
  if (q.action === "convert") push("Swap executed", "Approval and swap would be sent through the Altana session key. In this simulation no transaction is sent and there is no hash.", "simulated");

  const ok = isAllowedTarget(perms, "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f", "0x095ea7b3");
  push("Unauthorised call attempt", ok ? "Unexpected: cNGN is in the allowlist." : "cNGN.approve is outside the session allowlist; the Altana account refuses it at validation.", ok ? "allowed" : "rejected");

  const revoked = checkSession({ ...session, status: "revoked", onChainPresent: false }, nowS);
  push("Session revoked", revoked?.reason ?? "", revoked?.action ?? "stop");
  const after = planConversion({ nowS, session: { ...session, status: "revoked", onChainPresent: false }, prefs, balanceAtomic: 20_000_000n, remainingAuthorityAtomic: 0n, authorityReadable: true, corridorLive: true, trigger: "auto" });
  push("Agent tries again after revoke", after.reason, after.action);
  return ev;
}
