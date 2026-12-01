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
  /** USD₮ always left in the wallet after a conversion and its network fees. */
  keepAtomic?: bigint;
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

const usd = (a: bigint) => `${(Number(a) / 1e6).toFixed(2)} USDT`;

/** Session gate. Any failure here stops the agent before it asks anyone for a price. */
export function checkSession(s: SessionView, nowS: number): Decision | null {
  if (!s.exists || s.status === "none") return { action: "stop", code: "session_missing", reason: "Automatic conversion is off. Turn it on to let monera convert for you." };
  if (s.status === "revoked" || s.onChainPresent === false) return { action: "stop", code: "session_revoked", reason: "Automatic conversion was stopped, so monera can no longer convert for you." };
  if (s.status !== "active") return { action: "stop", code: "session_missing", reason: "Automatic conversion is not turned on yet." };
  if (nowS >= s.expiry) return { action: "stop", code: "session_expired", reason: "Automatic conversion has expired. Turn it on again to continue." };
  if (s.paused) return { action: "stop", code: "session_paused", reason: "You paused automatic conversion. Nothing will be converted until you resume it." };
  if (s.onChainPresent === null) return { action: "retry_later", code: "session_unverifiable", reason: "We couldn't confirm your settings with the network just now. monera will wait and try again. Your funds are safe.", retryAfterMs: 60_000 };
  return null;
}

/** Decide whether to convert now and how much. */
export function planConversion(i: PlanInput): Decision {
  const gate = checkSession(i.session, i.nowS);
  if (gate) return gate;
  if (i.trigger === "auto" && !i.prefs.autoConvert) return { action: "skip", code: "auto_off", reason: "Automatic conversion is off. Your money stays in USDT until you convert it." };
  if (!i.corridorLive) return { action: "wait", code: "corridor_unavailable", reason: "No exchange rate is available for your currency right now. monera will check again later. Your funds are safe.", retryAfterMs: 5 * 60_000 };

  const minimum = i.prefs.minConvertAtomic > TEXTILE_MIN_SELL_ATOMIC ? i.prefs.minConvertAtomic : TEXTILE_MIN_SELL_ATOMIC;
  if (i.balanceAtomic < minimum) return { action: "skip", code: "below_minimum", reason: `You have ${usd(i.balanceAtomic)}, which is below your minimum of ${usd(minimum)}. Nothing to convert yet.` };
  const keep = i.prefs.keepAtomic ?? 0n;
  // Network fees are paid in USDT from the wallet, so the kept balance also holds back a fee reserve.
  const held = keep > 0n ? keep + (i.feeReserveAtomic ?? DEFAULT_FEE_RESERVE_ATOMIC) : 0n;
  const convertible = i.balanceAtomic > held ? i.balanceAtomic - held : 0n;
  if (convertible < minimum) return { action: "skip", code: "below_minimum", reason: `You asked monera to always keep ${usd(keep)} (plus about ${usd(held - keep)} for network fees). That leaves ${usd(convertible)} to convert, below the minimum of ${usd(minimum)}.` };

  if (!i.authorityReadable) return { action: "retry_later", code: "session_unverifiable", reason: "We couldn't check how much monera can still convert today. It will wait instead of guessing.", retryAfterMs: 60_000 };
  const reserve = i.feeReserveAtomic ?? DEFAULT_FEE_RESERVE_ATOMIC;
  const spendable = i.remainingAuthorityAtomic > reserve ? i.remainingAuthorityAtomic - reserve : 0n;
  if (spendable < minimum) return { action: "stop", code: "no_authority", reason: `monera has reached the maximum amount you allowed for this period (${usd(i.remainingAuthorityAtomic)} left, not enough for a conversion plus fees). It will not go over your limit.` };

  let amount = convertible;
  const caps: string[] = [];
  if (held > 0n) caps.push(`the ${usd(keep)} you keep in your wallet`);
  if (amount > i.prefs.maxConvertAtomic) {
    amount = i.prefs.maxConvertAtomic;
    caps.push(`your maximum per conversion (${usd(i.prefs.maxConvertAtomic)})`);
  }
  if (amount > spendable) {
    amount = spendable;
    caps.push(`what is left of your allowance for this period (${usd(spendable)} after network fees)`);
  }
  if (amount < minimum) return { action: "skip", code: "below_minimum", reason: `After your limits, only ${usd(amount)} could be converted, which is below the minimum.` };
  if (caps.length) return { action: "convert", code: "ready_capped", amountAtomic: amount, reason: `Converting ${usd(amount)}, limited by ${caps.join(" and ")}.` };
  return { action: "convert", code: "ready", amountAtomic: amount, reason: `Converting your full balance of ${usd(amount)}.` };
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
  if (!q.takerMatches || !q.sellTokenMatches || !q.buyTokenMatches) return { action: "stop", code: "quote_mismatch", reason: "The exchange offer didn't match what monera asked for, so it was declined." };
  if (q.takerPaysAtomic > q.requestedAtomic) return { action: "stop", code: "quote_mismatch", reason: "The exchange offer would have used more USDT than requested, so it was declined." };
  if (nowMs >= q.expiresAtMs) return { action: "retry_later", code: "quote_expired", reason: "The exchange rate expired before it could be used. Asking for a new one.", retryAfterMs: 0 };
  if (q.expiresAtMs - nowMs < MIN_QUOTE_TTL_MS) return { action: "retry_later", code: "quote_too_close_to_expiry", reason: "The exchange rate was about to expire. Asking for a fresh one to be safe.", retryAfterMs: 0 };
  if (prefs.rateFloor !== null && q.rate < prefs.rateFloor) {
    return { action: "wait", code: "quote_below_floor", reason: `The rate offered was ${fmtRate(q.rate)} per USDT, below your minimum of ${fmtRate(prefs.rateFloor)}. monera is waiting for a better rate.`, retryAfterMs: 10 * 60_000 };
  }
  return { action: "convert", code: "quote_ok", reason: `Rate ${fmtRate(q.rate)} per USDT${prefs.rateFloor !== null ? ` meets your minimum of ${fmtRate(prefs.rateFloor)}` : ""}. Accepted.` };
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
  if (n.attempts >= max) return { action: "stop", code: "attempts_exhausted", reason: `No exchange rate after ${n.attempts} tries. monera will try again later. Your funds are safe.` };

  // Textile never fills a partial; it reports the depth available. Retry at that size if the user accepts partials.
  if (n.availableSellAtomic !== null && n.availableSellAtomic < n.requestedAtomic) {
    const minimum = prefs.minConvertAtomic > TEXTILE_MIN_SELL_ATOMIC ? prefs.minConvertAtomic : TEXTILE_MIN_SELL_ATOMIC;
    if (prefs.allowPartial && n.availableSellAtomic >= minimum) {
      return { action: "convert_partial", code: "no_quote_split", amountAtomic: n.availableSellAtomic, reason: `Only ${usd(n.availableSellAtomic)} can be exchanged right now. Converting that part now; the rest will be converted later.` };
    }
    return { action: "wait", code: "no_quote_wait", reason: prefs.allowPartial ? `Only ${usd(n.availableSellAtomic)} can be exchanged right now, below your minimum. Waiting.` : `Only ${usd(n.availableSellAtomic)} can be exchanged right now and you turned off partial conversions. Waiting.`, retryAfterMs: 5 * 60_000 };
  }
  if (n.reason === "no_makers_online") return { action: "wait", code: "no_quote_wait", reason: "No exchange partners are available for this currency right now. monera will try again later.", retryAfterMs: n.retryAfterMs ?? 5 * 60_000 };
  return { action: "retry_later", code: "no_quote_retry", reason: n.retryAfterMs ? `The exchange is busy. Trying again in ${Math.ceil(n.retryAfterMs / 1000)} seconds.` : "No exchange rate came back in time. Trying again.", retryAfterMs: n.retryAfterMs ?? 2_000 };
}

export interface X402View {
  priceAtomic: bigint;
  asset: string;
  expectedAsset: string;
  budgetRemainingAtomic: bigint;
  maxPriceAtomic: bigint;
}

export function evaluateX402(x: X402View): Decision {
  if (x.asset.toLowerCase() !== x.expectedAsset.toLowerCase()) return { action: "stop", code: "x402_wrong_asset", reason: "The verification service asked for payment in an unexpected token, so monera refused." };
  if (x.priceAtomic > x.maxPriceAtomic) return { action: "stop", code: "x402_over_max_price", reason: `The verification service asked for ${usd(x.priceAtomic)}, more than the ${usd(x.maxPriceAtomic)} limit per check, so monera refused.` };
  if (x.priceAtomic > x.budgetRemainingAtomic) return { action: "stop", code: "x402_over_budget", reason: `Paying ${usd(x.priceAtomic)} would go over your verification budget (${usd(x.budgetRemainingAtomic)} left), so monera refused.` };
  return { action: "convert", code: "x402_ok", reason: `Paying ${usd(x.priceAtomic)} from your verification budget (${usd(x.budgetRemainingAtomic)} left).` };
}

export function fmtRate(r: number): string {
  return r.toLocaleString("en-US", { maximumFractionDigits: r >= 100 ? 2 : 4 });
}
