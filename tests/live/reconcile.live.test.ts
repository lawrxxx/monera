import { describe, expect, it } from "vitest";
import { readConversion } from "@/lib/conversion/reconcile";

describe.skipIf(process.env.LIVE !== "1")("live: the user's real conversion on Celo mainnet", () => {
  it("reads tx 0x908bd411…ff2278 as a confirmed conversion", async () => {
    const r = await readConversion("0x00b8F5bEd8A23D417E03bee97b5099e381De04aC", "0x908bd411b5ace6612956aae746a9ae84a7a7c889d7172043233b59a47aff2278");
    expect(r).toMatchObject({ state: "confirmed", receivedAtomic: 1447566662n, spentAtomic: 1_000_000n, networkFeeAtomic: 14186n });
  }, 30_000);
});

describe.skipIf(process.env.LIVE !== "1")("live: history rebuilt from Celo on a server with no records", () => {
  it("scanning the wallet records the conversion once, not as an ordinary payment", async () => {
    const os = await import("node:os");
    const path = await import("node:path");
    const { __setKVForTests, createFileKV } = await import("@/lib/store/kv");
    const { tasks, activity } = await import("@/lib/store/repo");
    const { scanIncoming } = await import("@/lib/agent/run");
    __setKVForTests(createFileKV(path.join(os.tmpdir(), `monera-live-rec-${Date.now()}.json`)));
    const W = "0x00b8F5bEd8A23D417E03bee97b5099e381De04aC" as const;
    const cngn = { address: "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f" as const, symbol: "cNGN", decimals: 6 };
    for (let i = 0; i < 4; i++) await scanIncoming(W, cngn); // forward window + backfill
    const conv = (await tasks.list(W)).filter((t) => t.swapTx?.toLowerCase().startsWith("0x908bd411"));
    expect(conv).toHaveLength(1);
    expect(conv[0]).toMatchObject({ status: "settled", receivedAtomic: "1447566662", sellAtomic: "1000000" });
    const ev = await activity.list(W);
    expect(ev.filter((e) => e.txHash?.startsWith("0x908bd411") && e.kind === "conversion_executed")).toHaveLength(1);
    expect(ev.filter((e) => e.txHash?.startsWith("0x908bd411") && e.kind === "funds_received")).toHaveLength(0);
  }, 240_000);
});
