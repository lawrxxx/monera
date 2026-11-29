import { describe, expect, it } from "vitest";
import { checkSession, evaluateQuote, evaluateX402, onNoQuote, planConversion, type Prefs, type SessionView } from "@/lib/agent/decide";

const nowS = 1_800_000_000;
const active: SessionView = { exists: true, status: "active", paused: false, expiry: nowS + 3600, onChainPresent: true };
const prefs: Prefs = { autoConvert: true, minConvertAtomic: 1_000_000n, maxConvertAtomic: 100_000_000n, allowPartial: true, rateFloor: null };
const base = { nowS, session: active, prefs, balanceAtomic: 20_000_000n, remainingAuthorityAtomic: 50_000_000n, authorityReadable: true, corridorLive: true, trigger: "auto" as const };

describe("session gate", () => {
  it("stops when no session", () => expect(checkSession({ ...active, exists: false, status: "none" }, nowS)?.code).toBe("session_missing"));
  it("stops when revoked on-chain even if stored active", () => expect(checkSession({ ...active, onChainPresent: false }, nowS)?.code).toBe("session_revoked"));
  it("stops when expired", () => expect(checkSession({ ...active, expiry: nowS - 1 }, nowS)?.code).toBe("session_expired"));
  it("stops when paused", () => expect(checkSession({ ...active, paused: true }, nowS)?.code).toBe("session_paused"));
  it("waits when the chain is unreadable", () => expect(checkSession({ ...active, onChainPresent: null }, nowS)?.action).toBe("retry_later"));
  it("passes an active, present session", () => expect(checkSession(active, nowS)).toBeNull());
});

describe("planConversion", () => {
  it("converts the full balance", () => {
    const d = planConversion(base);
    expect(d.action).toBe("convert");
    expect(d.amountAtomic).toBe(20_000_000n);
  });
  it("skips below the minimum", () => expect(planConversion({ ...base, balanceAtomic: 500_000n }).code).toBe("below_minimum"));
  it("respects the user's minimum above Textile's floor", () => expect(planConversion({ ...base, balanceAtomic: 4_000_000n, prefs: { ...prefs, minConvertAtomic: 5_000_000n } }).code).toBe("below_minimum"));
  it("caps at the per-conversion maximum", () => {
    const d = planConversion({ ...base, balanceAtomic: 500_000_000n, remainingAuthorityAtomic: 1_000_000_000n });
    expect(d.code).toBe("ready_capped");
    expect(d.amountAtomic).toBe(100_000_000n);
  });
  it("caps at remaining authority minus fee headroom", () => {
    const d = planConversion({ ...base, remainingAuthorityAtomic: 10_000_000n });
    expect(d.amountAtomic).toBe(10_000_000n - 250_000n);
  });
  it("stops (never splits) when authority is exhausted", () => {
    const d = planConversion({ ...base, remainingAuthorityAtomic: 1_100_000n });
    expect(d.action).toBe("stop");
    expect(d.code).toBe("no_authority");
  });
  it("waits when the corridor is not live", () => expect(planConversion({ ...base, corridorLive: false }).action).toBe("wait"));
  it("skips automatic runs when auto-convert is off", () => expect(planConversion({ ...base, prefs: { ...prefs, autoConvert: false } }).code).toBe("auto_off"));
  it("still converts on a manual run when auto-convert is off", () => expect(planConversion({ ...base, trigger: "manual", prefs: { ...prefs, autoConvert: false } }).action).toBe("convert"));
  it("refuses when authority cannot be read", () => expect(planConversion({ ...base, authorityReadable: false }).action).toBe("retry_later"));
});

describe("evaluateQuote", () => {
  const q = { takerPaysAtomic: 10_000_000n, requestedAtomic: 10_000_000n, rate: 1440, expiresAtMs: 100_000, takerMatches: true, sellTokenMatches: true, buyTokenMatches: true };
  it("accepts a fresh quote with no floor", () => expect(evaluateQuote(q, prefs, 50_000).code).toBe("quote_ok"));
  it("waits below the floor", () => expect(evaluateQuote(q, { ...prefs, rateFloor: 1500 }, 50_000).code).toBe("quote_below_floor"));
  it("accepts at or above the floor", () => expect(evaluateQuote(q, { ...prefs, rateFloor: 1440 }, 50_000).action).toBe("convert"));
  it("re-requests an expired quote", () => expect(evaluateQuote(q, prefs, 100_000).code).toBe("quote_expired"));
  it("re-requests a quote about to expire", () => expect(evaluateQuote(q, prefs, 95_000).code).toBe("quote_too_close_to_expiry"));
  it("rejects a quote bound to another taker", () => expect(evaluateQuote({ ...q, takerMatches: false }, prefs, 50_000).code).toBe("quote_mismatch"));
  it("rejects a quote that takes more than requested", () => expect(evaluateQuote({ ...q, takerPaysAtomic: 10_000_001n }, prefs, 50_000).code).toBe("quote_mismatch"));
});

describe("onNoQuote", () => {
  const n = { reason: "no_valid_quote", availableSellAtomic: null, retryAfterMs: null, requestedAtomic: 50_000_000n, attempts: 1 };
  it("retries no_valid_quote quickly", () => expect(onNoQuote(n, prefs).code).toBe("no_quote_retry"));
  it("backs off when no makers are online", () => expect(onNoQuote({ ...n, reason: "no_makers_online" }, prefs).action).toBe("wait"));
  it("honours retryAfterMs", () => expect(onNoQuote({ ...n, retryAfterMs: 4000 }, prefs).retryAfterMs).toBe(4000));
  it("splits to the available depth when partials are allowed", () => {
    const d = onNoQuote({ ...n, availableSellAtomic: 30_000_000n }, prefs);
    expect(d.action).toBe("convert_partial");
    expect(d.amountAtomic).toBe(30_000_000n);
  });
  it("does not split when partials are off", () => expect(onNoQuote({ ...n, availableSellAtomic: 30_000_000n }, { ...prefs, allowPartial: false }).action).toBe("wait"));
  it("does not split below the minimum", () => expect(onNoQuote({ ...n, availableSellAtomic: 500_000n }, prefs).action).toBe("wait"));
  it("stops after the retry limit", () => expect(onNoQuote({ ...n, attempts: 5 }, prefs).code).toBe("attempts_exhausted"));
});

describe("evaluateX402", () => {
  const usdt = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e";
  const x = { priceAtomic: 10_000n, asset: usdt, expectedAsset: usdt, budgetRemainingAtomic: 100_000n, maxPriceAtomic: 50_000n };
  it("pays within budget", () => expect(evaluateX402(x).code).toBe("x402_ok"));
  it("refuses over budget", () => expect(evaluateX402({ ...x, budgetRemainingAtomic: 9_999n }).code).toBe("x402_over_budget"));
  it("refuses over the per-call ceiling", () => expect(evaluateX402({ ...x, priceAtomic: 60_000n, budgetRemainingAtomic: 1_000_000n }).code).toBe("x402_over_max_price"));
  it("refuses an unexpected asset", () => expect(evaluateX402({ ...x, asset: "0xcebA9300f2b948710d2653dD7B07f33A8B32118C" }).code).toBe("x402_wrong_asset"));
});
