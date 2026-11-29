import { describe, expect, it } from "vitest";
import { toFunctionSelector } from "viem";
import { AGENT_ALLOWED_TARGETS, ALLOWED_APPROVAL_SPENDERS, buildPermissions, isAllowedTarget } from "@/lib/altana/permissions";
import { evaluateX402, planConversion } from "@/lib/agent/decide";
import { TEXTILE_CELO, USDT_CELO } from "@/lib/config/chain";

describe("permission boundaries", () => {
  const perms = buildPermissions(50_000_000n, "day");
  it("grants exactly three targets: USDT approve, Textile reactor, Textile vault executor", () => {
    expect(AGENT_ALLOWED_TARGETS.map((t) => t.to)).toEqual([USDT_CELO, TEXTILE_CELO.limitOrderReactor, TEXTILE_CELO.vaultOrderExecutor]);
    expect(perms.calls).toHaveLength(3);
  });
  it("has a single spend limit, on USDT", () => {
    expect(perms.spend).toEqual([{ token: USDT_CELO, limit: "50000000", period: "day" }]);
  });
  it("cannot transfer USDT, call transferFrom, or touch Permit2", () => {
    expect(isAllowedTarget(perms, USDT_CELO, toFunctionSelector("transfer(address,uint256)"))).toBe(false);
    expect(isAllowedTarget(perms, USDT_CELO, toFunctionSelector("transferFrom(address,address,uint256)"))).toBe(false);
    expect(isAllowedTarget(perms, TEXTILE_CELO.permit2, "0x87517c45")).toBe(false);
  });
  it("cannot call the local stablecoin (no way to send converted money out)", () => {
    expect(isAllowedTarget(perms, "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f", toFunctionSelector("transfer(address,uint256)"))).toBe(false);
  });
  it("only approves Textile settlement contracts", () => expect(ALLOWED_APPROVAL_SPENDERS).toEqual([TEXTILE_CELO.limitOrderReactor, TEXTILE_CELO.vaultOrderExecutor]));
  it("matches targets case-insensitively but not by prefix", () => {
    expect(isAllowedTarget(perms, TEXTILE_CELO.limitOrderReactor.toLowerCase() as `0x${string}`, "0x00000000")).toBe(true);
    expect(isAllowedTarget(perms, (TEXTILE_CELO.limitOrderReactor.slice(0, -1) + "0") as `0x${string}`, "0x00000000")).toBe(false);
  });
});

describe("never exceeds the user's allowance", () => {
  const base = { nowS: 1_800_000_000, session: { exists: true, status: "active" as const, paused: false, expiry: 1_900_000_000, onChainPresent: true }, prefs: { autoConvert: true, minConvertAtomic: 1_000_000n, maxConvertAtomic: 1_000_000_000n, allowPartial: true, rateFloor: null }, authorityReadable: true, corridorLive: true, trigger: "auto" as const };
  it("plans at most remaining authority minus fee headroom, for any balance", () => {
    for (const bal of [2_000_000n, 30_000_000n, 999_000_000n]) {
      for (const rem of [1_300_000n, 5_000_000n, 40_000_000n]) {
        const d = planConversion({ ...base, balanceAtomic: bal, remainingAuthorityAtomic: rem });
        if (d.amountAtomic !== undefined) expect(d.amountAtomic <= rem - 250_000n).toBe(true);
      }
    }
  });
});

describe("x402 budget exhaustion", () => {
  it("pays until the budget runs out, then refuses", () => {
    let spent = 0n;
    const budget = 30_000n;
    const outcomes: string[] = [];
    for (let i = 0; i < 5; i++) {
      const d = evaluateX402({ priceAtomic: 10_000n, asset: USDT_CELO, expectedAsset: USDT_CELO, budgetRemainingAtomic: budget - spent, maxPriceAtomic: 50_000n });
      outcomes.push(d.code);
      if (d.action === "convert") spent += 10_000n;
    }
    expect(outcomes).toEqual(["x402_ok", "x402_ok", "x402_ok", "x402_over_budget", "x402_over_budget"]);
    expect(spent).toBe(budget);
  });
});
