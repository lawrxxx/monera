import { describe, expect, it } from "vitest";
import { isAddress } from "viem";
import { CORRIDORS, getCorridor, corridorForToken } from "@/lib/corridors/registry";

describe("corridor registry", () => {
  it("includes the six requested Celo corridors", () => {
    for (const s of ["cNGN", "IDRX", "wARS", "wBRL", "wMXN", "wCOP"]) expect(CORRIDORS.some((c) => c.tokenSymbol === s)).toBe(true);
  });
  it("every entry is complete and on Celo against USD₮", () => {
    for (const c of CORRIDORS) {
      expect(isAddress(c.tokenAddress)).toBe(true);
      expect(c.chainId).toBe(42220);
      expect(c.sourceToken).toBe("0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e");
      expect(c.settlementContract).toBe("0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3");
      expect(c.verificationSource).toMatch(/^https:\/\/fx-docs\.textilecredit\.com/);
      expect([2, 6, 18]).toContain(c.tokenDecimals);
    }
  });
  it("ids and token addresses are unique", () => {
    expect(new Set(CORRIDORS.map((c) => c.id)).size).toBe(CORRIDORS.length);
    expect(new Set(CORRIDORS.map((c) => c.tokenAddress.toLowerCase())).size).toBe(CORRIDORS.length);
  });
  it("rejects unsupported corridors", () => {
    expect(getCorridor("eth-usdt-weth")).toBeUndefined();
    expect(corridorForToken("0x000000000000000000000000000000000000dEaD")).toBeUndefined();
  });
});
