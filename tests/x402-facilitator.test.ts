import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import path from "node:path";

process.env.AGENT_MASTER_SECRET = "test-master-secret-that-is-long-enough-123456";
const PAY_TO = "0x1111111111111111111111111111111111111111";
const USDT = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e";
const W = "0x00b8F5bEd8A23D417E03bee97b5099e381De04aC" as const;

const chain = { capOk: true, approvalsOk: true, signs: 0 };
vi.mock("@altananetwork/sdk", async (orig) => ({
  ...(await orig<typeof import("@altananetwork/sdk")>()),
  checkX402SpendCap: async () => ({ ok: chain.capOk }),
  checkX402Approvals: async () => ({ ok: chain.approvalsOk }),
  signX402Payment: async (_s: unknown, req: { amount: string; payTo: string }) => {
    chain.signs++;
    return { header: Buffer.from(JSON.stringify({ signed: req })).toString("base64"), payload: {} };
  },
}));

const { __setKVForTests, createFileKV } = await import("@/lib/store/kv");
const { sessions } = await import("@/lib/store/repo");
const { strictRequirement, payForService } = await import("@/lib/x402/buyer");
const { sessionIdentity } = await import("@/lib/altana/server");
const NONCE = "0123456789abcdef0123456789abcdef";
const ID = sessionIdentity(W, NONCE);

const good = { scheme: "exact", network: "eip155:42220", asset: USDT, amount: "10000", payTo: PAY_TO, maxTimeoutSeconds: 300, extra: { assetTransferMethod: "eip3009", name: "Tether USD", version: "1" } };
const session = () => ({ id: "ss_x", wallet: W, keyNonce: NONCE, sessionAddress: ID.address, sessionPublicKey: ID.publicKey, keyHash: ("0x" + "22".repeat(32)) as `0x${string}`, permissions: { calls: [], spend: [{ token: USDT, limit: "50000000", period: "day" as const }] }, expiry: Math.floor(Date.now() / 1000) + 3600, x402BudgetAtomic: "100000", x402SpentAtomic: "0", spendCapAtomic: "50000000", spendPeriod: "day" as const, status: "active" as const, createdAt: "", paused: false }) as never;

let calls: { headers: Record<string, string> }[] = [];
let challenge: unknown = { x402Version: 2, accepts: [good] };
let paidStatus = 200;
beforeEach(() => {
  process.env.MERCHANT_PAY_TO = PAY_TO;
  process.env.X402_FACILITATOR_API_KEY = "test";
  __setKVForTests(createFileKV(path.join(os.tmpdir(), `monera-x402-${Date.now()}-${Math.random()}.json`)));
  Object.assign(chain, { capOk: true, approvalsOk: true, signs: 0 });
  calls = [];
  challenge = { x402Version: 2, accepts: [good] };
  paidStatus = 200;
  vi.stubGlobal("fetch", async (_u: string, init: { headers: Record<string, string> }) => {
    calls.push(init);
    if (!init.headers["X-PAYMENT"]) return new Response(JSON.stringify(challenge), { status: 402 });
    return new Response(JSON.stringify({ verdict: "pass", payment: { txHash: "0xabc", settlement: paidStatus === 200 ? "confirmed" : "pending" } }), { status: paidStatus });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("strict requirement: only 0.01 USDT on Celo to monera over EIP-3009", () => {
  it("accepts exactly that", () => expect(strictRequirement([good] as never, PAY_TO)).toBeTruthy());
  it.each([
    ["a different amount", { amount: "10001" }],
    ["a different recipient", { payTo: "0x2222222222222222222222222222222222222222" }],
    ["a different token", { asset: "0xcebA9300f2b948710d2653dD7B07f33A8B32118C" }],
    ["another network", { network: "eip155:8453" }],
    ["the Permit2 rail", { extra: { assetTransferMethod: "permit2" } }],
    ["a long validity", { maxTimeoutSeconds: 86400 }],
  ])("refuses %s", (_n, patch) => expect(strictRequirement([{ ...good, ...patch }] as never, PAY_TO)).toBeNull());
  it("refuses when monera has no receiving address configured", () => expect(strictRequirement([good] as never, null)).toBeNull());
});

describe("paying for one safety check", () => {
  it("signs the validated requirement once, sends X-PAYMENT once, counts 0.01 against the budget", async () => {
    await sessions.put(session());
    const out = await payForService(session(), "https://monera.test/api/services/verify", { kind: "pre_trade" }, "cv_1");
    expect(out.ok).toBe(true);
    expect(chain.signs).toBe(1);
    expect(calls.filter((c) => c.headers["X-PAYMENT"])).toHaveLength(1);
    expect((await sessions.get("ss_x"))?.x402SpentAtomic).toBe("10000");
  });
  it("never pays twice for the same conversion, even on a retry", async () => {
    await payForService(session(), "https://monera.test/x", {}, "cv_2");
    const again = await payForService(session(), "https://monera.test/x", {}, "cv_2");
    expect(again).toMatchObject({ ok: false, refused: true });
    expect(chain.signs).toBe(1);
  });
  it("refuses a challenge asking for more, without signing", async () => {
    challenge = { x402Version: 2, accepts: [{ ...good, amount: "50000" }] };
    expect(await payForService(session(), "https://monera.test/x", {}, "cv_3")).toMatchObject({ ok: false, refused: true });
    expect(chain.signs).toBe(0);
  });
  it("refuses when the budget is used up, the spend cap doesn't fit, or approvals are missing", async () => {
    expect((await payForService({ ...(session() as object), x402SpentAtomic: "100000" } as never, "https://monera.test/x", {}, "cv_4")).ok).toBe(false);
    chain.capOk = false;
    expect((await payForService(session(), "https://monera.test/x", {}, "cv_5")).ok).toBe(false);
    chain.capOk = true; chain.approvalsOk = false;
    expect((await payForService(session(), "https://monera.test/x", {}, "cv_6")).ok).toBe(false);
    expect(chain.signs).toBe(0);
  });
  it("a payment still settling keeps the budget counted and is not resent", async () => {
    await sessions.put(session());
    paidStatus = 503;
    const out = await payForService(session(), "https://monera.test/x", {}, "cv_7");
    expect(out).toMatchObject({ ok: false, refused: false });
    expect(calls.filter((c) => c.headers["X-PAYMENT"])).toHaveLength(1);
    expect((await sessions.get("ss_x"))?.x402SpentAtomic).toBe("10000");
  });
});

describe("monera's merchant (Celo hosted facilitator)", () => {
  it("is configured by the facilitator API key and receiving address, no funded settler key", async () => {
    delete process.env.MERCHANT_SETTLER_KEY;
    const { merchantConfigured } = await import("@/lib/x402/merchant");
    expect(merchantConfigured()).toEqual({ ok: true, missing: [] });
    delete process.env.X402_FACILITATOR_API_KEY;
    expect(merchantConfigured().missing).toContain("X402_FACILITATOR_API_KEY");
    process.env.CELO_X402_API_KEY = "alt-name";
    expect(merchantConfigured().ok).toBe(true);
    delete process.env.CELO_X402_API_KEY;
  });
  it("challenges for exactly 0.01 USDT over EIP-3009 to MERCHANT_PAY_TO, and the buyer accepts it", async () => {
    vi.unstubAllGlobals();
    const { x402Merchant } = await import("@/lib/x402/merchant");
    const { response } = await x402Merchant().guard(new Request("https://monera.test/api/services/verify", { method: "POST", body: "{}" }));
    expect(response?.status).toBe(402);
    const body = (await response!.json()) as { accepts: { amount?: string; maxAmountRequired?: string; payTo: string; asset: string; extra?: { assetTransferMethod?: string } }[] };
    expect(body.accepts).toHaveLength(1);
    expect(body.accepts[0]).toMatchObject({ payTo: PAY_TO, asset: USDT });
    expect(body.accepts[0]!.extra?.assetTransferMethod).toBe("eip3009");
    expect(strictRequirement(body.accepts as never, PAY_TO)).toBeTruthy();
  });
});
