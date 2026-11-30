import { describe, expect, it } from "vitest";
import { encodeAbiParameters, encodeEventTopics, erc20Abi, type Address } from "viem";
import { classifyConversion } from "@/lib/conversion/reconcile";

// Shape of mainnet tx 0x908bd411…ff2278 (block 84169141): 1 USDT → 1,447.566662 cNGN.
const W = "0x00b8F5bEd8A23D417E03bee97b5099e381De04aC" as Address;
const USDT = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e" as Address;
const CNGN = "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f" as Address;
const REACTOR = "0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3" as Address;
const MAKER = "0xa601E4AdAE099c1C98a2186Fc0A151DC4BFBBA40" as Address;
const RELAY_FEE = "0xaF089b4ECA94A4B2f51D8F5668cFf244f2c6C4bC" as Address;
const PROTO_FEE = "0x51727A09b55d56BF8f3CBe61f460327330aECbA4" as Address;
const tr = (token: Address, from: Address, to: Address, v: bigint) => ({ address: token, topics: encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from, to } }), data: encodeAbiParameters([{ type: "uint256" }], [v]) });
const other = (a: Address) => ({ address: a, topics: ["0x78ad7ec0" + "0".repeat(56)] as [`0x${string}`], data: "0x" as const });
const real = [tr(USDT, W, RELAY_FEE, 14186n), other("0x83b30935f36d6ccf9b1ec3b5e47f2866b97cd27c"), tr(CNGN, MAKER, W, 1447566662n), tr(USDT, W, MAKER, 999801n), tr(USDT, W, PROTO_FEE, 199n), other(REACTOR)];
const rc = (logs: unknown[], status: "success" | "reverted" = "success") => ({ status, logs: logs as never, blockNumber: 84169141n });

describe("conversion receipts", () => {
  it("recognises the real Textile fill: received from the maker, spent = maker + protocol fee, relay fee separate", () => {
    expect(classifyConversion(rc(real), W)).toEqual({ state: "confirmed", buyToken: CNGN.toLowerCase(), receivedAtomic: 1447566662n, spentAtomic: 1_000_000n, networkFeeAtomic: 14186n, blockNumber: 84169141n });
  });
  it("reverted stays reverted", () => {
    expect(classifyConversion(rc(real, "reverted"), W).state).toBe("reverted");
  });
  it("no Textile settlement event → unrecognised (e.g. a plain transfer)", () => {
    expect(classifyConversion(rc(real.filter((l) => l.address !== REACTOR)), W).state).toBe("unrecognised");
  });
  it("Textile fill for someone else → unrecognised for this wallet", () => {
    expect(classifyConversion(rc(real), "0x1111111111111111111111111111111111111111").state).toBe("unrecognised");
  });
});
