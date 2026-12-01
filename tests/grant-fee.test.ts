import { describe, expect, it } from "vitest";
import { fmtAtomic, summarizeGrantQuote } from "@/lib/altana/grant-fee";

const USDT = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e";
const ZERO = "0x0000000000000000000000000000000000000000";

describe("grant fee", () => {
  it("reads a 9.27 CELO registration as CELO, not trillions of USDT (the reported bug)", () => {
    const wei = 9_273_270_640_403_640_000n;
    const s = summarizeGrantQuote({ lines: [{ fee: 21_000n, feeToken: USDT, value: wei }], balances: [{ token: ZERO, symbol: "CELO", decimals: 18, balance: 10n ** 19n, needed: wei, sufficient: true }, { token: USDT, symbol: "USD₮", decimals: 6, balance: 5_000_000n, needed: 21_000n, sufficient: true }] }, USDT);
    expect(fmtAtomic(s.registrationWei, 18, 2)).toBe("9.27");
    expect(fmtAtomic(s.networkFeeUsdtAtomic!, 6)).toBe("0.021");
    expect(s.ok).toBe(true);
    // The old code divided CELO wei by 10^6:
    expect(Number(wei) / 1e6).toBeGreaterThan(9e12);
    expect(s.needs.map((n) => n.symbol)).toEqual(["CELO", "USDT"]);
  });
  it("no registration on a wallet that already has one; fee only", () => {
    const s = summarizeGrantQuote({ lines: [{ fee: 15_000n, feeToken: USDT, value: 0n }], balances: [{ token: USDT, symbol: "USD₮", decimals: 6, balance: 1n, needed: 15_000n, sufficient: false }] }, USDT);
    expect(s.registrationWei).toBe(0n);
    expect(s.ok).toBe(false);
  });
  it("unquoted fee is unknown, not zero; string amounts from JSON work", () => {
    const s = summarizeGrantQuote({ lines: [{ feeToken: USDT, value: "0", reason: "relay down" }], balances: [] }, USDT);
    expect(s.networkFeeUsdtAtomic).toBeNull();
    expect(s.ok).toBe(false);
    expect(s.problem).toBe("relay down");
  });
  it("formats with token decimals", () => {
    expect(fmtAtomic(1_234_567_890n, 6, 2)).toBe("1,234.56");
    expect(fmtAtomic(10n ** 18n, 18)).toBe("1");
  });
});
