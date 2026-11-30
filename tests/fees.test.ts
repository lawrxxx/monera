import { describe, expect, it } from "vitest";
import { explainFeeShortfall, USDT_FEE_TOKEN } from "@/lib/altana/fees";

describe("fee messages", () => {
  it("explains the one-time registration (real relay text, mainnet 2026-11-30)", () => {
    const m = explainFeeShortfall("Not enough CELO for the registration: needs about 9.596928 CELO, you have 0 CELO. Add CELO on Celo.");
    expect(m).toMatch(/one-time wallet registration/);
    expect(m).toMatch(/about 9.6 CELO once/);
    expect(m).toMatch(/network fees are paid in USDT/);
  });
  it("names USDT for a USD₮ fee shortfall", () => {
    expect(explainFeeShortfall("Not enough USD₮ to pay the fee: needs about 0.0213 USD₮")).toMatch(/about 0.0213 USDT more/);
  });
  it("returns null for unrelated errors", () => {
    expect(explainFeeShortfall("execution reverted")).toBeNull();
  });
  it("fee token is Celo mainnet USD₮ (the relay's accepted fee currency)", () => {
    expect(USDT_FEE_TOKEN).toBe("0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e");
  });
});
