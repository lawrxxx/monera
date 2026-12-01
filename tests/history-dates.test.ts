import { describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import { __setKVForTests, createFileKV } from "@/lib/store/kv";
import { activity, transactions } from "@/lib/store/repo";

const W = "0x00b8F5bEd8A23D417E03bee97b5099e381De04aC" as const;
describe("history rebuilt from the chain is dated and ordered by when it happened", () => {
  it("an old conversion found today sorts below today's events, with its block time", async () => {
    __setKVForTests(createFileKV(path.join(os.tmpdir(), `monera-hist-${Date.now()}.json`)));
    await activity.log({ wallet: W, kind: "session_granted", title: "today", detail: "", simulated: false, at: "2026-12-01T13:00:00.000Z" });
    await activity.log({ wallet: W, kind: "conversion_executed", title: "found later, happened 30 Nov", detail: "", simulated: false, at: "2026-11-30T21:27:41.000Z" });
    const l = await activity.list(W);
    expect(l.map((e) => e.title)).toEqual(["today", "found later, happened 30 Nov"]);
    expect(l[1]!.at).toBe("2026-11-30T21:27:41.000Z");
    await transactions.put({ id: "tx_new", wallet: W, kind: "swap", status: "confirmed", simulated: false, createdAt: "2026-12-01T13:00:00Z", updatedAt: "" });
    await transactions.put({ id: "tx_old", wallet: W, kind: "swap", status: "confirmed", simulated: false, createdAt: "2026-11-30T21:27:41Z", updatedAt: "" });
    expect((await transactions.list(W)).map((t) => t.id)).toEqual(["tx_new", "tx_old"]);
  });
  it("the chain scan and reconcile pass the block time", async () => {
    const fs = await import("node:fs");
    expect(fs.readFileSync("lib/conversion/reconcile.ts", "utf8")).toMatch(/simulated: false, \.\.\.\(blockAt \? \{ at: blockAt \} : \{\}\) \}\)/);
    expect(fs.readFileSync("lib/agent/run.ts", "utf8")).toMatch(/txHash: l\.hash, simulated: false, at \}\)/);
  });
});
