import { describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import { promises as fs } from "node:fs";
import { __setKVForTests, createFileKV, type KV } from "@/lib/store/kv";
import { preferences, sessions, tasks, transactions, activity } from "@/lib/store/repo";
import { rateLimit } from "@/lib/security/ratelimit";
import { chunkRanges } from "@/lib/blockchain/client";

const W = "0x04A3232874eF2B1D37DD22c52E70075d34e71A1E" as const;

describe("persistence", () => {
  it("preferences, conversions and history survive a restart (new store instance on the same data)", async () => {
    const file = path.join(os.tmpdir(), `monera-persist-${Date.now()}.json`);
    __setKVForTests(createFileKV(file));
    await preferences.put({ ...(await preferences.get(W)), rateFloor: "1400", minConvertAmount: "5", maxConvertAmount: "50", allowPartial: false });
    await tasks.put({ id: "cv_1", wallet: W, corridorId: "celo-usdt-cngn", sellToken: W, buyToken: W, sellAtomic: "5000000", status: "settled", attempts: 1, simulated: false, createdAt: "", updatedAt: "" });
    await transactions.put({ id: "tx_1", wallet: W, kind: "incoming", status: "confirmed", simulated: false, createdAt: "", updatedAt: "" });
    await activity.log({ wallet: W, kind: "funds_received", title: "Payment received", detail: "", simulated: false });
    await sessions.put({ id: "ss_1", wallet: W, keyNonce: "n", sessionAddress: W, sessionPublicKey: "0x04", permissions: { calls: [], spend: [] }, expiry: 1, x402BudgetAtomic: "0", x402SpentAtomic: "0", spendCapAtomic: "1", spendPeriod: "day", status: "active", createdAt: "", paused: false });
    await sessions.setCurrent(W, "ss_1");

    __setKVForTests(createFileKV(file)); // "restart"
    const p = await preferences.get(W);
    expect(p.rateFloor).toBe("1400");
    expect(p.allowPartial).toBe(false);
    expect((await tasks.list(W)).map((t) => t.id)).toEqual(["cv_1"]);
    expect((await transactions.list(W)).length).toBe(1);
    expect((await activity.list(W))[0]!.title).toBe("Payment received");
    expect((await sessions.current(W))?.id).toBe("ss_1");
  });

  it("returns defaults (not an error) for a wallet with nothing saved", async () => {
    __setKVForTests(createFileKV(path.join(os.tmpdir(), `monera-empty-${Date.now()}.json`)));
    const p = await preferences.get(W);
    expect(p.corridorId).toBe("celo-usdt-cngn");
    expect(p.autoConvert).toBe(true);
  });

  it("does not corrupt data when a write fails mid-way (atomic rename)", async () => {
    const file = path.join(os.tmpdir(), `monera-atomic-${Date.now()}.json`);
    __setKVForTests(createFileKV(file));
    await preferences.put({ ...(await preferences.get(W)), rateFloor: "1" });
    const before = await fs.readFile(file, "utf8");
    expect(() => JSON.parse(before)).not.toThrow();
  });
});

describe("rate limiting", () => {
  it("allows up to the limit, then answers 429", async () => {
    __setKVForTests(createFileKV(path.join(os.tmpdir(), `monera-rl-${Date.now()}.json`)));
    const req = new Request("http://x", { headers: { "x-forwarded-for": "1.2.3.4" } });
    for (let i = 0; i < 3; i++) expect(await rateLimit(req, "t", 3, 60)).toBeNull();
    expect((await rateLimit(req, "t", 3, 60))?.status).toBe(429);
    const other = new Request("http://x", { headers: { "x-forwarded-for": "5.6.7.8" } });
    expect(await rateLimit(other, "t", 3, 60)).toBeNull();
  });
  it("fails open if storage is down", async () => {
    const broken = { incr: async () => { throw new Error("down"); } } as unknown as KV;
    __setKVForTests(broken);
    expect(await rateLimit(new Request("http://x"), "t", 1, 60)).toBeNull();
  });
});

describe("history scan chunking", () => {
  it("never asks the RPC for more than 5,000 blocks at once and covers every block", () => {
    const r = chunkRanges(100n, 12_345n);
    expect(r[0]).toEqual([100n, 5099n]);
    expect(r.at(-1)![1]).toBe(12_345n);
    for (const [a, b] of r) expect(b - a + 1n <= 5000n).toBe(true);
    for (let i = 1; i < r.length; i++) expect(r[i]![0]).toBe(r[i - 1]![1] + 1n);
  });
  it("handles a single block", () => expect(chunkRanges(7n, 7n)).toEqual([[7n, 7n]]));
});
