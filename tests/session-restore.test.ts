import { beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import path from "node:path";

process.env.AGENT_MASTER_SECRET = "test-master-secret-that-is-long-enough-123456";
const W = "0x04A3232874eF2B1D37DD22c52E70075d34e71A1E" as const;
vi.mock("@/lib/security/auth", () => ({ requireWallet: async () => ({ wallet: W }) }));
const onchain = { present: true, limit: 50_000_000n as bigint | null, expiry: 0 };
vi.mock("@/lib/altana/server", async (orig) => ({
  ...(await orig<typeof import("@/lib/altana/server")>()),
  sessionOnChain: async () => ({ present: onchain.present, expiry: onchain.expiry, readable: true }),
  onChainSpendLimit: async () => onchain.limit,
}));

const { __setKVForTests, createFileKV } = await import("@/lib/store/kv");
const { sessions } = await import("@/lib/store/repo");
const { sessionIdentity } = await import("@/lib/altana/server");
const route = await import("@/app/api/session/restore/route");

const copy = () => ({ id: "ss_abc123", keyNonce: "0123456789abcdef0123456789abcdef", spendCapAtomic: "50000000", spendPeriod: "day", expiry: Math.floor(Date.now() / 1000) + 86400, x402BudgetAtomic: "100000", x402SpentAtomic: "20000", createdAt: "2026-11-29T00:00:00Z", paused: false });
const post = async (b: unknown) => {
  const r = await route.POST(new Request("https://monera.test/api/session/restore", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `10.1.0.${Math.floor(Math.random() * 250)}` }, body: JSON.stringify(b) }));
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
};

beforeEach(() => {
  __setKVForTests(createFileKV(path.join(os.tmpdir(), `monera-sr-${Date.now()}-${Math.random()}.json`)));
  Object.assign(onchain, { present: true, limit: 50_000_000n, expiry: 0 });
});

describe("restoring automatic conversion after the server lost its record", () => {
  it("rebuilds the record from the browser copy only after Celo confirms the key and limit", async () => {
    const r = await post(copy());
    expect(r.status).toBe(200);
    const s = await sessions.current(W);
    expect(s?.status).toBe("active");
    expect(s?.sessionAddress).toBe(sessionIdentity(W, copy().keyNonce).address); // re-derived on the server
    expect(s?.permissions.spend[0]?.limit).toBe("50000000");
  });
  it("refuses when the key is no longer on the wallet (revoked)", async () => {
    onchain.present = false;
    expect((await post(copy())).status).toBe(409);
    expect(await sessions.current(W)).toBeNull();
  });
  it("refuses a copy that claims a bigger limit than the wallet holds", async () => {
    expect((await post({ ...copy(), spendCapAtomic: "900000000" })).status).toBe(409);
    expect(await sessions.current(W)).toBeNull();
  });
  it("uses the earlier of the claimed and on-chain expiry", async () => {
    onchain.expiry = Math.floor(Date.now() / 1000) + 60;
    await post(copy());
    expect((await sessions.current(W))?.expiry).toBe(onchain.expiry);
  });
});
