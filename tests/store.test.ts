import { describe, expect, it, beforeAll } from "vitest";
import os from "node:os";
import path from "node:path";
import { __setKVForTests, createFileKV } from "@/lib/store/kv";
import { transactions, withWalletLock } from "@/lib/store/repo";

const W = "0x04A3232874eF2B1D37DD22c52E70075d34e71A1E";
beforeAll(() => __setKVForTests(createFileKV(path.join(os.tmpdir(), `monera-test-${Date.now()}.json`))));

describe("store", () => {
  it("dedupes incoming transfers (duplicate prevention)", async () => {
    expect(await transactions.seen(W, "0xabc:1")).toBe(true);
    expect(await transactions.seen(W, "0xabc:1")).toBe(false);
    expect(await transactions.seen(W, "0xabc:2")).toBe(true);
  });
  it("wallet lock prevents concurrent agent runs", async () => {
    let inner: unknown = null;
    const outer = await withWalletLock(W, 30, async () => {
      inner = await withWalletLock(W, 30, async () => "second");
      return "first";
    });
    expect(outer).toBe("first");
    expect(inner).toBe("locked");
    expect(await withWalletLock(W, 30, async () => "again")).toBe("again");
  });
});
