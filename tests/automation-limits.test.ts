import { describe, expect, it, vi } from "vitest";
import os from "node:os";
import path from "node:path";
import { __setKVForTests, createFileKV } from "@/lib/store/kv";
import { sessions, withWalletLock } from "@/lib/store/repo";
import { planConversion, evaluateQuote, onNoQuote, type Prefs } from "@/lib/agent/decide";
import { automationState } from "@/lib/agent/automation";
import { evaluateRestrictions, decodePacked } from "@/lib/altana/restrictions";
import type { AgentSessionRecord } from "@/types/session";

vi.mock("@/lib/altana/server", () => ({ altana: () => ({}), liveSession: () => ({}), remainingAuthority: async () => ({}), sessionOnChain: async () => ({}) }));

const U = (x: number) => BigInt(Math.round(x * 1e6));
const NOW = 1_796_000_000;
const EXPIRY = 1_796_205_285; // 2 Dec 2026 09:54:45 UTC = 10:54 in Lagos
// The user's settings: min rate 1,440 cNGN/USDT, keep 1 USDT, max 10 USDT per conversion, partial allowed.
const prefs: Prefs = { autoConvert: true, minConvertAtomic: U(1), maxConvertAtomic: U(10), allowPartial: true, rateFloor: 1440, keepAtomic: U(1) };
const active: { exists: boolean; status: "active" | "revoked" | "expired"; paused: boolean; expiry: number; onChainPresent: boolean | null } = { exists: true, status: "active", paused: false, expiry: EXPIRY, onChainPresent: true };
const plan = (balance: number, over: Partial<typeof active> = {}, remaining = 50) => planConversion({ nowS: NOW, session: { ...active, ...over }, prefs, balanceAtomic: U(balance), remainingAuthorityAtomic: U(remaining), authorityReadable: true, corridorLive: true, trigger: "auto" });

describe("conversion limits (server-side engine)", () => {
  it("expiry is 2 Dec 2026 10:54 Lagos time", () => {
    expect(new Date(EXPIRY * 1000).toLocaleString("en-GB", { timeZone: "Africa/Lagos" })).toBe("02/12/2026, 10:54:45");
  });
  it("keeps 1 USDT (+ fee reserve) and never converts more than 10 USDT at once", () => {
    const p = plan(25);
    expect(p.action).toBe("convert");
    expect(p.amountAtomic).toBe(U(10));
    const q = plan(5);
    expect(q.amountAtomic).toBe(U(5) - U(1) - U(0.25));
    expect(U(5) - q.amountAtomic!).toBeGreaterThanOrEqual(U(1));
  });
  it("below keep + minimum: does nothing", () => {
    expect(plan(2).action).toBe("skip");
    expect(plan(2.25).amountAtomic).toBe(U(1));
  });
  it("wallet cap left caps the amount", () => {
    expect(plan(25, {}, 4).amountAtomic).toBe(U(3.75));
    expect(plan(25, {}, 1).action).toBe("stop");
  });
  it("rate below 1,440 waits; at or above converts", () => {
    const q = (rate: number) => evaluateQuote({ takerPaysAtomic: U(10), requestedAtomic: U(10), rate, expiresAtMs: 60_000, takerMatches: true, sellTokenMatches: true, buyTokenMatches: true }, prefs, 0);
    expect(q(1439.99).action).toBe("wait");
    expect(q(1440).action).toBe("convert");
  });
  it("a quote that would take more than requested is refused (no limit bypass)", () => {
    expect(evaluateQuote({ takerPaysAtomic: U(10.01), requestedAtomic: U(10), rate: 1500, expiresAtMs: 60_000, takerMatches: true, sellTokenMatches: true, buyTokenMatches: true }, prefs, 0).action).toBe("stop");
  });
  it("partial conversions: converts what the exchange can take, only when allowed", () => {
    const n = (allow: boolean, avail: number) => onNoQuote({ reason: "insufficient_liquidity", availableSellAtomic: U(avail), retryAfterMs: null, requestedAtomic: U(10), attempts: 1 }, { ...prefs, allowPartial: allow });
    expect(n(true, 4)).toMatchObject({ action: "convert_partial", amountAtomic: U(4) });
    expect(n(false, 4).action).toBe("wait");
    expect(n(true, 0.5).action).toBe("wait");
  });
  it("paused, stopped, expired and unverifiable never start a conversion", () => {
    expect(plan(25, { paused: true }).action).toBe("stop");
    expect(plan(25, { status: "revoked" as never }).action).toBe("stop");
    expect(plan(25, { onChainPresent: false }).action).toBe("stop");
    expect(planConversion({ nowS: EXPIRY, session: active, prefs, balanceAtomic: U(25), remainingAuthorityAtomic: U(50), authorityReadable: true, corridorLive: true, trigger: "auto" }).action).toBe("stop");
    expect(plan(25, { onChainPresent: null }).action).toBe("retry_later");
  });
});

describe("one status for every screen", () => {
  const st = (o: Partial<typeof active> & { status?: string }, now = NOW) => automationState({ ...active, ...o } as never, now);
  it("active / paused / expired / stopped / checking", () => {
    expect(st({})).toMatchObject({ state: "active", canConvert: true, hasAccess: true });
    expect(st({ paused: true })).toMatchObject({ state: "paused", canConvert: false, hasAccess: true });
    expect(st({}, EXPIRY)).toMatchObject({ state: "expired", canConvert: false, hasAccess: false });
    expect(st({ status: "revoked" })).toMatchObject({ state: "stopped", canConvert: false });
    expect(st({ onChainPresent: false })).toMatchObject({ state: "stopped", canConvert: false });
    expect(st({ onChainPresent: null })).toMatchObject({ state: "checking", canConvert: false });
  });
  it("matches the engine's gate exactly", () => {
    for (const o of [{}, { paused: true }, { onChainPresent: null }, { onChainPresent: false }]) {
      expect(st(o).canConvert).toBe(plan(25, o as never).action === "convert");
    }
  });
});

describe("wallet restriction report", () => {
  const rec = { spendCapAtomic: "20000000", expiry: EXPIRY };
  const packed = ["0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e0000000000000000095ea7b3", "0xa9aa0a64769cbed4d3b1ceb4df01cde915c235b3000000000000000032323232", "0x01b006d5c687bde182aa36f542f1f014144742e2000000000000000032323232"] as const;
  const good = { readable: true, present: true, expiry: EXPIRY, superAdmin: false, packed, spendLimit: 20_000_000n, probes: { usdtApproveAllowed: true, cngnApproveAllowed: false, usdtTransferAllowed: false } };
  it("decodes the contract's allowlist", () => {
    expect(decodePacked(packed)[0]).toEqual({ to: "0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e", selector: "0x095ea7b3" });
    expect(decodePacked(packed)[1]!.selector).toBe("any");
  });
  it("verified only when every check passes", () => {
    const r = evaluateRestrictions(good, rec, "t");
    expect(r.verdict).toBe("verified");
    expect(r.checks.every((c) => c.result === "pass")).toBe(true);
  });
  it("flags a contract monera never asked for", () => {
    const r = evaluateRestrictions({ ...good, packed: [...packed, "0xaf140d0416a994aebb3fa6212b16ce6700f09751000000000000000032323232"] }, rec, "t");
    expect(r.verdict).toBe("warning");
    expect(r.checks.find((c) => c.id === "allowlist")!.result).toBe("fail");
    expect(r.allowed.at(-1)!.requestedByMonera).toBe(false);
  });
  it("fails if the key could transfer USDT, is admin, has the wrong cap or no expiry", () => {
    expect(evaluateRestrictions({ ...good, probes: { ...good.probes, usdtTransferAllowed: true } }, rec, "t").verdict).toBe("warning");
    expect(evaluateRestrictions({ ...good, superAdmin: true }, rec, "t").verdict).toBe("warning");
    expect(evaluateRestrictions({ ...good, spendLimit: 1n }, rec, "t").verdict).toBe("warning");
    expect(evaluateRestrictions({ ...good, expiry: 0 }, rec, "t").verdict).toBe("warning");
  });
  it("never reports success when the chain can't be read; revoked = key gone", () => {
    const u = evaluateRestrictions({ readable: false, present: false }, rec, "t");
    expect(u.verdict).toBe("unreadable");
    expect(u.checks.some((c) => c.result === "pass")).toBe(false);
    expect(evaluateRestrictions({ readable: true, present: false }, rec, "t").verdict).toBe("revoked");
  });
});

describe("duplicates and mid-run changes", () => {
  const W = "0x04A3232874eF2B1D37DD22c52E70075d34e71A1E" as const;
  const base: AgentSessionRecord = { id: "ss_x", wallet: W, keyNonce: "n", sessionAddress: W, sessionPublicKey: "0x04", keyHash: "0x01", permissions: { calls: [], spend: [] }, expiry: Math.floor(Date.now() / 1000) + 3600, x402BudgetAtomic: "0", x402SpentAtomic: "0", spendCapAtomic: "1", spendPeriod: "day", status: "active", createdAt: "", paused: false };
  it("a second run for the same wallet is refused while one runs", async () => {
    __setKVForTests(createFileKV(path.join(os.tmpdir(), `monera-lock-${Date.now()}.json`)));
    let inner: unknown;
    const outer = await withWalletLock(W, 60, async () => {
      inner = await withWalletLock(W, 60, async () => "second");
      return "first";
    });
    expect(outer).toBe("first");
    expect(inner).toBe("locked");
  });
  it("pause, stop or expiry during a run blocks the next on-chain step", async () => {
    __setKVForTests(createFileKV(path.join(os.tmpdir(), `monera-guard-${Date.now()}.json`)));
    const { stillAllowed } = await import("@/lib/agent/run");
    await sessions.put(base);
    expect(await stillAllowed(base)).toBeNull();
    await sessions.put({ ...base, paused: true });
    expect(await stillAllowed(base)).toMatch(/paused/);
    await sessions.put({ ...base, status: "revoked" });
    expect(await stillAllowed(base)).toMatch(/stopped/);
    await sessions.put({ ...base, expiry: Math.floor(Date.now() / 1000) + 60 });
    expect(await stillAllowed(base)).toMatch(/expires/);
  });
});
