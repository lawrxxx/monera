import { describe, expect, it, vi } from "vitest";
import os from "node:os";
import path from "node:path";

vi.mock("@/lib/textile/client", async (orig) => ({ ...(await orig<typeof import("@/lib/textile/client")>()), submitRfq: async () => ({}) }));
vi.mock("@/lib/blockchain/client", async (orig) => ({ ...(await orig<typeof import("@/lib/blockchain/client")>()), publicClient: () => ({ getBlock: async () => ({ timestamp: 1_764_500_000n }) }) }));
const { __setKVForTests, createFileKV } = await import("@/lib/store/kv");
const { activity, tasks, transactions } = await import("@/lib/store/repo");
const { recordConversion } = await import("@/lib/conversion/reconcile");

const W = "0x00b8F5bEd8A23D417E03bee97b5099e381De04aC" as const;
const H = "0x54526aed01cb5c1d4ad4c3d27abc38cdcf39139ef4d9626817eddfecc4c78b52" as const;
const reading = { state: "confirmed" as const, buyToken: "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f" as const, receivedAtomic: 2_895_433_713n, spentAtomic: 2_000_000n, networkFeeAtomic: 7421n, blockNumber: 84_173_303n };

describe("a conversion is recorded once", () => {
  it("chain scan after the automatic run recorded it: no second activity or swap record", async () => {
    __setKVForTests(createFileKV(path.join(os.tmpdir(), `monera-dd-${Date.now()}.json`)));
    await tasks.put({ id: "cv_auto", wallet: W, corridorId: "celo-usdt-cngn", sellToken: W, buyToken: reading.buyToken, sellAtomic: "2000000", status: "settled", swapTx: H, receivedAtomic: "2895433713", attempts: 1, simulated: false, createdAt: "", updatedAt: "" });
    await activity.log({ wallet: W, kind: "conversion_executed", title: "Conversion completed", detail: "", txHash: H, simulated: false });
    await recordConversion(W, H, reading);
    await recordConversion(W, H, reading);
    expect((await activity.list(W)).filter((e) => e.txHash === H)).toHaveLength(1);
    expect((await transactions.list(W)).filter((t) => t.hash === H)).toHaveLength(0);
    expect((await tasks.list(W)).filter((t) => t.swapTx === H)).toHaveLength(1);
  });
  it("first sighting on a server with no records: one task, one activity, one swap record", async () => {
    __setKVForTests(createFileKV(path.join(os.tmpdir(), `monera-dd2-${Date.now()}.json`)));
    await recordConversion(W, H, reading);
    await recordConversion(W, H, reading);
    expect((await tasks.list(W)).filter((t) => t.swapTx === H)).toHaveLength(1);
    expect((await activity.list(W)).filter((e) => e.txHash === H)).toHaveLength(1);
    expect((await transactions.list(W)).filter((t) => t.hash === H)).toHaveLength(1);
  });
});
