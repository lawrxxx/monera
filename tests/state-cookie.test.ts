import { describe, expect, it, vi, beforeEach } from "vitest";
import os from "node:os";
import path from "node:path";
import { __setKVForTests, createFileKV } from "@/lib/store/kv";
import { preferences, sessions } from "@/lib/store/repo";

process.env.AGENT_MASTER_SECRET ??= "x".repeat(48);
const jar = new Map<string, string>();
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (k: string) => (jar.has(k) ? { value: jar.get(k) } : undefined), set: (k: string, v: string) => jar.set(k, v), delete: (k: string) => jar.delete(k) }) }));
const restore = vi.fn(async (): Promise<{ ok: boolean; restored?: boolean; status?: number; error?: string; code?: string }> => ({ ok: true, restored: true }));
vi.mock("@/lib/agent/restore", async (orig) => ({ ...(await orig<typeof import("@/lib/agent/restore")>()), restoreSessionRecord: (...a: unknown[]) => restore(...(a as [])) }));

const W = "0x00b8F5bEd8A23D417E03bee97b5099e381De04aC" as const;
const prefs = { wallet: W, corridorId: "celo-usdt-cngn", rateFloor: "1440", autoConvert: true, minConvertAmount: "1", maxConvertAmount: "2", allowPartial: true, keepAmount: "2.5", notifyEmail: false, updatedAt: "" };
const rec = { id: "ss_live", wallet: W, keyNonce: "b".repeat(32), sessionAddress: W, sessionPublicKey: "0x04" as const, permissions: { calls: [], spend: [] }, expiry: 1796211700, x402BudgetAtomic: "0", x402SpentAtomic: "0", spendCapAtomic: "5000000", spendPeriod: "day" as const, status: "active" as const, createdAt: "t", paused: false };
const fresh = () => __setKVForTests(createFileKV(path.join(os.tmpdir(), `monera-sc-${Date.now()}-${Math.random()}.json`)));

describe("signed state cookie: any server instance can rebuild what the agent needs", () => {
  beforeEach(() => { jar.clear(); restore.mockClear(); });
  it("a fresh instance gets the user's saved settings back (no browser script involved)", async () => {
    const { rememberPrefs, hydrateFromStateCookie } = await import("@/lib/store/state-cookie");
    fresh(); await rememberPrefs(W, prefs);
    fresh(); // a different instance: empty store
    expect(await preferences.find(W)).toBeNull();
    await hydrateFromStateCookie(W);
    expect(await preferences.find(W)).toMatchObject({ keepAmount: "2.5", maxConvertAmount: "2", rateFloor: "1440" });
  });
  it("the permission is put back only through the on-chain check, keeping the pause flag", async () => {
    const { rememberSession, hydrateFromStateCookie } = await import("@/lib/store/state-cookie");
    fresh(); await rememberSession(W, { ...rec, paused: true });
    fresh(); await hydrateFromStateCookie(W);
    expect(restore).toHaveBeenCalledOnce();
    expect((restore.mock.calls[0] as unknown[])[1]).toMatchObject({ id: "ss_live", paused: true, spendCapAtomic: "5000000" });
  });
  it("once stopped (or the chain says it's gone) it is no longer carried", async () => {
    const { rememberSession, hydrateFromStateCookie, decodeState } = await import("@/lib/store/state-cookie");
    fresh(); await rememberSession(W, rec); await rememberSession(W, null);
    fresh(); await hydrateFromStateCookie(W);
    expect(restore).not.toHaveBeenCalled();
    await rememberSession(W, rec); restore.mockResolvedValueOnce({ ok: false, status: 409, error: "gone", code: "not_on_chain" });
    fresh(); await hydrateFromStateCookie(W);
    expect(decodeState(jar.get("monera_state"), W)?.s).toBeNull();
  });
  it("a tampered or other-wallet cookie is ignored", async () => {
    const { rememberPrefs, hydrateFromStateCookie, decodeState } = await import("@/lib/store/state-cookie");
    fresh(); await rememberPrefs(W, prefs);
    const [body, mac] = jar.get("monera_state")!.split(".");
    const evil = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body!, "base64url").toString()), p: { ...prefs, maxConvertAmount: "100" } })).toString("base64url");
    jar.set("monera_state", `${evil}.${mac}`);
    fresh(); await hydrateFromStateCookie(W);
    expect(await preferences.find(W)).toBeNull();
    expect(decodeState(`${body}.${mac}`, "0x0000000000000000000000000000000000000001")).toBeNull();
  });
  it("the store wins when it already has the records", async () => {
    const { rememberPrefs, hydrateFromStateCookie } = await import("@/lib/store/state-cookie");
    fresh(); await rememberPrefs(W, prefs);
    await preferences.put({ ...prefs, maxConvertAmount: "3" }); await sessions.put(rec); await sessions.setCurrent(W, rec.id);
    await hydrateFromStateCookie(W);
    expect((await preferences.find(W))?.maxConvertAmount).toBe("3");
    expect(restore).not.toHaveBeenCalled();
  });
});
