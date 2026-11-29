import { describe, expect, it } from "vitest";
import { encodeFunctionData, erc20Abi, toFunctionSelector, type Address } from "viem";
import { checkApproval, checkSwap, buildApprovalReset } from "@/lib/agent/validate";
import { buildPermissions, isAllowedTarget } from "@/lib/altana/permissions";
import { TEXTILE_CELO, USDT_CELO } from "@/lib/config/chain";

const perms = buildPermissions(50_000_000n, "day");
const approve = (spender: Address, amount: bigint) => encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, amount] });
const tx = (to: string, data: string) => ({ to, data, value: "0", chainId: 42220 });

describe("permissions", () => {
  it("approve selector matches the granted signature", () => expect(toFunctionSelector("approve(address,uint256)")).toBe("0x095ea7b3"));
  it("allows USD₮ approve", () => expect(isAllowedTarget(perms, USDT_CELO, "0x095ea7b3")).toBe(true));
  it("refuses USD₮ transfer (selector not granted)", () => expect(isAllowedTarget(perms, USDT_CELO, toFunctionSelector("transfer(address,uint256)"))).toBe(false));
  it("allows any call to the reactor", () => expect(isAllowedTarget(perms, TEXTILE_CELO.limitOrderReactor, "0x12345678")).toBe(true));
  it("refuses an unrelated contract", () => expect(isAllowedTarget(perms, "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f", "0x095ea7b3")).toBe(false));
  it("rejects a zero cap", () => expect(() => buildPermissions(0n, "day")).toThrow());
});

describe("checkApproval", () => {
  const args = { sellToken: USDT_CELO, expectedSpender: TEXTILE_CELO.limitOrderReactor, requestedAtomic: 10_000_000n, takerPaysAtomic: 10_000_000n, perms };
  it("passes Textile's approval to the reactor", () => expect(checkApproval({ ...args, tx: tx(USDT_CELO, approve(TEXTILE_CELO.limitOrderReactor, 10_000_000n)) }).ok).toBe(true));
  it("rejects an approval to an unknown spender", () => {
    const r = checkApproval({ ...args, tx: tx(USDT_CELO, approve("0x000000000000000000000000000000000000dEaD", 10_000_000n)) });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/not a Textile/);
  });
  it("rejects an unlimited approval", () => expect(checkApproval({ ...args, tx: tx(USDT_CELO, approve(TEXTILE_CELO.limitOrderReactor, 2n ** 256n - 1n)) }).ok).toBe(false));
  it("rejects an approval below takerPays", () => expect(checkApproval({ ...args, tx: tx(USDT_CELO, approve(TEXTILE_CELO.limitOrderReactor, 1n)) }).ok).toBe(false));
  it("rejects an approval on another token", () => expect(checkApproval({ ...args, tx: tx("0xcebA9300f2b948710d2653dD7B07f33A8B32118C", approve(TEXTILE_CELO.limitOrderReactor, 10_000_000n)) }).ok).toBe(false));
  it("rejects native value", () => expect(checkApproval({ ...args, tx: { ...tx(USDT_CELO, approve(TEXTILE_CELO.limitOrderReactor, 10_000_000n)), value: "1" } }).ok).toBe(false));
  it("rejects another chain", () => expect(checkApproval({ ...args, tx: { ...tx(USDT_CELO, approve(TEXTILE_CELO.limitOrderReactor, 10_000_000n)), chainId: 56 } }).ok).toBe(false));
});

describe("checkSwap", () => {
  it("passes a swap to the reactor", () => expect(checkSwap({ tx: tx(TEXTILE_CELO.limitOrderReactor, "0x0d335884"), quoteReactor: TEXTILE_CELO.limitOrderReactor, perms }).ok).toBe(true));
  it("passes a vault fill when the quote names the executor", () => expect(checkSwap({ tx: tx(TEXTILE_CELO.vaultOrderExecutor, "0xabcdef01"), quoteReactor: TEXTILE_CELO.limitOrderReactor, quoteSpender: TEXTILE_CELO.vaultOrderExecutor, perms }).ok).toBe(true));
  it("rejects a swap to an unknown contract", () => expect(checkSwap({ tx: tx("0x000000000000000000000000000000000000dEaD", "0x00"), quoteReactor: TEXTILE_CELO.limitOrderReactor, perms }).ok).toBe(false));
  it("rejects a quote naming a foreign reactor", () => expect(checkSwap({ tx: tx(TEXTILE_CELO.vaultOrderExecutor, "0x00"), quoteReactor: "0x000000000000000000000000000000000000dEaD", quoteSpender: TEXTILE_CELO.vaultOrderExecutor, perms }).ok).toBe(false));
  it("builds a zero-allowance reset", () => {
    const r = buildApprovalReset(USDT_CELO, TEXTILE_CELO.limitOrderReactor);
    expect(r.data).toBe(approve(TEXTILE_CELO.limitOrderReactor, 0n));
  });
});
