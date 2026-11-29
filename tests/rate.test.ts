import { describe, expect, it } from "vitest";
import { atomicToNumber, effectiveRate, toAtomic } from "@/lib/textile/rate";

describe("rates from Textile atomic amounts", () => {
  it("6dp -> 6dp (cNGN)", () => expect(effectiveRate({ takerPays: "10000000", buyAmount: "14424174267", sellDecimals: 6, buyDecimals: 6 })).toBeCloseTo(1442.4174, 3));
  it("6dp -> 18dp (wARS)", () => expect(effectiveRate({ takerPays: "10000000", buyAmount: "17395421305648204694571", sellDecimals: 6, buyDecimals: 18 })).toBeCloseTo(1739.54, 1));
  it("6dp -> 2dp (IDRX)", () => expect(effectiveRate({ takerPays: "10000000", buyAmount: "18504878", sellDecimals: 6, buyDecimals: 2 })).toBeCloseTo(18504.878, 2));
  it("zero sell is a zero rate, not Infinity", () => expect(effectiveRate({ takerPays: "0", buyAmount: "1", sellDecimals: 6, buyDecimals: 6 })).toBe(0));
  it("parses decimals exactly", () => {
    expect(toAtomic("12.5", 6)).toBe(12_500_000n);
    expect(toAtomic("1", 18)).toBe(10n ** 18n);
    expect(() => toAtomic("1.1234567", 6)).toThrow();
    expect(() => toAtomic("-1", 6)).toThrow();
  });
  it("converts atomic to number", () => expect(atomicToNumber(1_234_567n, 6)).toBeCloseTo(1.234567));
});
