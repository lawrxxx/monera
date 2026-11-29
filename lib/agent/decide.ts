/**
 * monera's decision engine. Deterministic and pure: same inputs, same
 * decision. Every financial action the agent takes goes through here, and
 * every decision carries a plain-language reason that is shown to the user.
 *
 * An LLM is never consulted for execution: limits, session validity and
 * quote checks are decided by these rules alone.
 */

export const TEXTILE_MIN_SELL_ATOMIC = 1_000_000n; // $1 notional on a 6-dp USD₮ leg (Textile RFQ floor)
export const DEFAULT_FEE_RESERVE_ATOMIC = 250_000n; // 0.25 USD₮ headroom kept in the cap for relay fees
export const DEFAULT_MAX_ATTEMPTS = 5;

export type Code =
  | "session_missing"
  | "session_revoked"
  | "session_expired"
  | "session_paused"
  | "session_unverifiable"
  | "auto_off"
  | "corridor_unavailable"
  | "below_minimum"
  | "no_authority"
  | "ready"
  | "ready_capped"
  | "quote_ok"
  | "quote_below_floor"
  | "quote_expired"
  | "quote_too_close_to_expiry"
  | "quote_mismatch"
  | "no_quote_retry"
  | "no_quote_split"
  | "no_quote_wait"
  | "attempts_exhausted"
  | "x402_ok"
  | "x402_over_budget"
  | "x402_wrong_asset"
  | "x402_over_max_price";

export interface Decision {
  action: "convert" | "convert_partial" | "wait" | "retry_later" | "stop" | "skip";
  code: Code;
  reason: string;
  amountAtomic?: bigint;
  retryAfterMs?: number;
}

export interface SessionView {
  exists: boolean;
  status: "pending" | "active" | "revoked" | "expired" | "failed" | "none";
  paused: boolean;
  expiry: number; // unix seconds
  onChainPresent: boolean | null; // null = chain unreadable
}

export interface Prefs {
  autoConvert: boolean;
  minConvertAtomic: bigint;
  maxConvertAtomic: bigint;
  allowPartial: boolean;
  rateFloor: number | null; // local units per 1 USD₮
}

export interface PlanInput {
  nowS: number;
  session: SessionView;
  prefs: Prefs;
  balanceAtomic: bigint;
  remainingAuthorityAtomic: bigint;
  authorityReadable: boolean;
  corridorLive: boolean;
  feeReserveAtomic?: bigint;
  trigger: "auto" | "manual";
}

const usd = (a: bigint) => `${(Number(a) / 1e6).toFixed(2)} USD₮`;

/** Session gate. Any failure here stops the agent before it asks anyone for a price. */
export function checkSession(s: SessionView, nowS: number): Decision | null {
  if (!s.exists || s.status === "none") return { action: "stop", code: "session_missing", reason: "No agent permissions are active. Activate the agent to let it convert." };
  if (s.status === "revoked" || s.onChainPresent === false) return { action: "stop", code: "session_revoked", reason: "The agent's permission was revoked on-chain, so it can no longer act." };
  if (s.status !== "active") return { action: "stop", code: "session_missing", reason: `The agent session is ${s.status}, not active.` };
  if (nowS >= s.expiry) return { action: "stop", code: "session_expired", reason: "The agent's permission has expired. Grant a new one to continue." };
  if (s.paused) return { action: "stop", code: "session_paused", reason: "You paused the agent. It will not convert until you resume it." };
  if (s.onChainPresent === null) return { action: "retry_later", code: "session_unverifiable", reason: "Could not confirm the session on-chain right now. The agent waits rather than act on an unverified permission.", retryAfterMs: 60_000 };
  return null;
}

/** Decide whether to convert now and how much. */
export function planConversion(i: PlanInput): Decision {
  const gate = checkSession(i.session, i.nowS);
  if (gate) return gate;
  if (i.trigger === "auto" && !i.prefs.autoConvert) return { action: "skip", code: "auto_off", reason: "Automatic conversion is off. Funds stay in USD₮ until you convert manually." };
  if (!i.corridorLive) return { action: "wait", code: "corridor_unavailable", reason: "Your currency has no live Textile liquidity right now. The agent will check again.", retryAfterMs: 5 * 60_000 };

  const minimum = i.prefs.minConvertAtomic > TEXTILE_MIN_SELL_ATOMIC ? i.prefs.minConvertAtomic : TEXTILE_MIN_SELL_ATOMIC;
  if (i.balanceAtomic < minimum) return { action: "skip", code: "below_minimum", reason: `Balance ${usd(i.balanceAtomic)} is below your minimum of ${usd(minimum)}.` };

  if (!i.authorityReadable) return { action: "retry_later", code: "session_unverifiable", reason: "Could not read the agent's remaining spend authority on-chain. Waiting instead of guessing.", retryAfterMs: 60_000 };
  const reserve = i.feeReserveAtomic ?? DEFAULT_FEE_RESERVE_ATOMIC;
  const spendable = i.remainingAuthorityAtomic > reserve ? i.remainingAuthorityAtomic - reserve : 0n;
  if (spendable < minimum) return { action: "stop", code: "no_authority", reason: `The agent has ${usd(i.remainingAuthorityAtomic)} of spend authority left this period, not enough for a conversion plus fees. It stops; it will not split orders to get around your limit.` };

  let amount = i.balanceAtomic;
  const caps: string[] = [];
  if (amount > i.prefs.maxConvertAtomic) {
    amount = i.prefs.maxConvertAtomic;
    caps.push(`your per-conversion maximum of ${usd(i.prefs.maxConvertAtomic)}`);
  }
  if (amount > spendable) {
    amount = spendable;
    caps.push(`the agent's remaining authority (${usd(spendable)} after fee headroom)`);
  }
  if (amount < minimum) return { action: "skip", code: "below_minimum", reason: `After limits, only ${usd(amount)} could be converted, below the minimum.` };
  if (caps.length) return { action: "convert", code: "ready_capped", amountAtomic: amount, reason: `Converting ${usd(amount)}, limited by ${caps.join(" and ")}.` };
  return { action: "convert", code: "ready", amountAtomic: amount, reason: `Converting ${usd(amount)}, the full balance.` };
}

export interface QuoteView {
  takerPaysAtomic: bigint;
  requestedAtomic: bigint;
  rate: number;
  expiresAtMs: number;
  takerMatches: boolean;
  sellTokenMatches: boolean;
  buyTokenMatches: boolean;
}

/** Margin before expiresAt we require to have time to approve and swap. */
export const MIN_QUOTE_TTL_MS = 8_000;

export function evaluateQuote(q: QuoteView, prefs: Prefs, nowMs: number): Decision {
  if (!q.takerMatches || !q.sellTokenMatches || !q.buyTokenMatches) return { action: "stop", code: "quote_mismatch", reason: "The quote does not match the request (taker or tokens differ). Rejected." };
  if (q.takerPaysAtomic > q.requestedAtomic) return { action: "stop", code: "quote_mismatch", reason: "The quote would take more USD₮ than requested. Rejected." };
  if (nowMs >= q.expiresAtMs) return { action: "retry_later", code: "quote_expired", reason: "The quote expired before it could be used. Requesting a new one.", retryAfterMs: 0 };
  if (q.expiresAtMs - nowMs < MIN_QUOTE_TTL_MS) return { action: "retry_later", code: "quote_too_close_to_expiry", reason: "The quote expires too soon to approve and swap safely. Requesting a fresh one.", retryAfterMs: 0 };
  if (prefs.rateFloor !== null && q.rate < prefs.rateFloor) {
    return { action: "wait", code: "quote_below_floor", reason: `Textile offered ${fmtRate(q.rate)} per USD₮, below your floor of ${fmtRate(prefs.rateFloor)}. Waiting for a better rate.`, retryAfterMs: 10 * 60_000 };
  }
  return { action: "convert", code: "quote_ok", reason: `Rate ${fmtRate(q.rate)} per USD₮${prefs.rateFloor !== null ? ` meets your floor of ${fmtRate(prefs.rateFloor)}` : ""}. Accepting.` };
}

export interface NoQuoteView {
  reason: string;
  availableSellAtomic: bigint | null;
  retryAfterMs: number | null;
  requestedAtomic: bigint;
  attempts: number;
  maxAttempts?: number;
}

export function onNoQuote(n: NoQuoteView, prefs: Prefs): Decision {
  const max = n.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  if (n.attempts >= max) return { action: "stop", code: "attempts_exhausted", reason: `No quote after ${n.attempts} attempts. The agent stops for this conversion and will try again on the next run.` };

  // Textile never fills a partial; it reports the depth available. Retry at that size if the user accepts partials.
  if (n.availableSellAtomic !== null && n.availableSellAtomic < n.requestedAtomic) {
    const minimum = prefs.minConvertAtomic > TEXTILE_MIN_SELL_ATOMIC ? prefs.minConvertAtomic : TEXTILE_MIN_SELL_ATOMIC;
    if (prefs.allowPartial && n.availableSellAtomic >= minimum) {
      return { action: "convert_partial", code: "no_quote_split", amountAtomic: n.availableSellAtomic, reason: `Only ${usd(n.availableSellAtomic)} of liquidity is available. Converting that part now; the rest waits for the next run.` };
    }
    return { action: "wait", code: "no_quote_wait", reason: prefs.allowPartial ? `Available liquidity (${usd(n.availableSellAtomic)}) is below your minimum. Waiting.` : `Only ${usd(n.availableSellAtomic)} is available and you turned off partial conversions. Waiting.`, retryAfterMs: 5 * 60_000 };
  }
  if (n.reason === "no_makers_online") return { action: "wait", code: "no_quote_wait", reason: "No market makers are online for this currency. Backing off before asking again.", retryAfterMs: n.retryAfterMs ?? 5 * 60_000 };
  return { action: "retry_later", code: "no_quote_retry", reason: n.retryAfterMs ? `Liquidity is briefly reserved by another quote. Retrying in ${Math.ceil(n.retryAfterMs / 1000)}s.` : "Makers did not return a usable quote in time. Retrying.", retryAfterMs: n.retryAfterMs ?? 2_000 };
}

export interface X402View {
  priceAtomic: bigint;
  asset: string;
  expectedAsset: string;
  budgetRemainingAtomic: bigint;
  maxPriceAtomic: bigint;
}

export function evaluateX402(x: X402View): Decision {
  if (x.asset.toLowerCase() !== x.expectedAsset.toLowerCase()) return { action: "stop", code: "x402_wrong_asset", reason: "The service asked to be paid in an unexpected token. Payment refused." };
  if (x.priceAtomic > x.maxPriceAtomic) return { action: "stop", code: "x402_over_max_price", reason: `The service asked ${usd(x.priceAtomic)}, above the ${usd(x.maxPriceAtomic)} per-call ceiling. Payment refused.` };
  if (x.priceAtomic > x.budgetRemainingAtomic) return { action: "stop", code: "x402_over_budget", reason: `Paying ${usd(x.priceAtomic)} would exceed the remaining x402 budget of ${usd(x.budgetRemainingAtomic)}. Payment refused.` };
  return { action: "convert", code: "x402_ok", reason: `Paying ${usd(x.priceAtomic)} from the x402 budget (${usd(x.budgetRemainingAtomic)} left).` };
}

export function fmtRate(r: number): string {
  return r.toLocaleString("en-US", { maximumFractionDigits: r >= 100 ? 2 : 4 });
}
