import { describe, expect, it, vi } from "vitest";
import os from "node:os";
import path from "node:path";
import { __setKVForTests, createFileKV } from "@/lib/store/kv";
import { preferences } from "@/lib/store/repo";

const W = "0x00b8F5bEd8A23D417E03bee97b5099e381De04aC" as const;
vi.mock("@/lib/security/auth", () => ({ requireWallet: async () => ({ wallet: W }) }));
vi.mock("@/lib/security/ratelimit", () => ({ rateLimit: async () => null }));
const runAgent = vi.fn(async () => ({ outcome: "waiting", reason: "ok" }));
vi.mock("@/lib/agent/run", () => ({ runAgent: (...a: unknown[]) => runAgent(...(a as [])) }));
const restore = vi.fn(async () => ({ ok: true, restored: true }));
vi.mock("@/lib/agent/restore", async (orig) => ({ ...(await orig<typeof import("@/lib/agent/restore")>()), restoreSessionRecord: (...a: unknown[]) => restore(...(a as [])) }));

const prefs = { corridorId: "celo-usdt-cngn", rateFloor: "1440", autoConvert: true, minConvertAmount: "1", maxConvertAmount: "2", allowPartial: true, keepAmount: "2.5", notifyEmail: false };
const session = { id: "ss_abc", keyNonce: "a".repeat(32), spendCapAtomic: "5000000", spendPeriod: "day", expiry: 1796211700, x402BudgetAtomic: "0", x402SpentAtomic: "0", createdAt: "x", paused: false };

describe("agent run on a server instance that lost its records", () => {
  it("uses the browser's saved settings and verifies the permission in the same request", async () => {
    __setKVForTests(createFileKV(path.join(os.tmpdir(), `monera-run-${Date.now()}.json`)));
    const { POST } = await import("@/app/api/agent/run/route");
    const res = await POST(new Request("http://x/api/agent/run", { method: "POST", body: JSON.stringify({ trigger: "manual", prefs, session }) }));
    expect(res.status).toBe(200);
    const saved = await preferences.find(W);
    expect(saved).toMatchObject({ keepAmount: "2.5", maxConvertAmount: "2", rateFloor: "1440" });
    expect(restore).toHaveBeenCalledOnce(); // on-chain verification path, not trusted blindly
    expect(runAgent).toHaveBeenCalledWith(W, "manual");
  });
  it("never overwrites settings the server already has, and ignores invalid copies", async () => {
    __setKVForTests(createFileKV(path.join(os.tmpdir(), `monera-run2-${Date.now()}.json`)));
    await preferences.put({ wallet: W, ...prefs, maxConvertAmount: "3", updatedAt: "" });
    const { POST } = await import("@/app/api/agent/run/route");
    await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ trigger: "manual", prefs: { ...prefs, maxConvertAmount: "100" } }) }));
    expect((await preferences.find(W))?.maxConvertAmount).toBe("3");
    __setKVForTests(createFileKV(path.join(os.tmpdir(), `monera-run3-${Date.now()}.json`)));
    await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ trigger: "manual", prefs: { ...prefs, minConvertAmount: "0" } }) }));
    expect(await preferences.find(W)).toBeNull();
  });
});
