import { beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import path from "node:path";
import { P256, WebAuthnP256, PublicKey, Signature } from "ox";
import type { Hex } from "viem";

// --- environment stubs -------------------------------------------------------
process.env.AGENT_MASTER_SECRET = "test-master-secret-that-is-long-enough-123456";
const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { value: jar.get(k)! } : undefined),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
}));
const chain = { code: false, keys: [] as { isSuperAdmin: boolean; publicKey: Hex }[] };
vi.mock("@/lib/blockchain/client", async (orig) => ({
  ...(await orig<typeof import("@/lib/blockchain/client")>()),
  hasCode: async () => chain.code,
  publicClient: () => ({}),
}));
vi.mock("@altananetwork/sdk", async (orig) => ({
  ...(await orig<typeof import("@altananetwork/sdk")>()),
  getKeys: async () => ({ keys: chain.keys, keyHashes: [] }),
}));

const { __setKVForTests, createFileKV } = await import("@/lib/store/kv");
const { wallets, preferences } = await import("@/lib/store/repo");
const { consumeChallenge, issueChallenge, authedWallet } = await import("@/lib/security/auth");
const verifyRoute = await import("@/app/api/auth/verify/route");
const { runAgent } = await import("@/lib/agent/run");

const ORIGIN = "https://monera.test";
const RP = "monera.test";
const WALLET = "0x04A3232874eF2B1D37DD22c52E70075d34e71A1E" as const;

function passkey() {
  const privateKey = P256.randomPrivateKey();
  return { privateKey, publicKey: PublicKey.toHex(P256.getPublicKey({ privateKey }), { includePrefix: false }) as Hex, credentialId: `cred-${Math.random().toString(36).slice(2)}` };
}
function assertion(pk: ReturnType<typeof passkey>, challenge: Hex) {
  const { payload, metadata } = WebAuthnP256.getSignPayload({ challenge, rpId: RP, origin: ORIGIN });
  const sig = P256.sign({ payload, privateKey: pk.privateKey, hash: true });
  return { challenge, signature: Signature.toHex(sig), metadata, credentialId: pk.credentialId };
}
async function verify(body: Record<string, unknown>) {
  const req = new Request(`${ORIGIN}/api/auth/verify`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN, "x-forwarded-for": `10.0.0.${Math.floor(Math.random() * 250)}` }, body: JSON.stringify(body) });
  const res = await verifyRoute.POST(req);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

beforeEach(() => {
  __setKVForTests(createFileKV(path.join(os.tmpdir(), `monera-id-${Date.now()}-${Math.random()}.json`)));
  jar.clear();
  chain.code = false;
  chain.keys = [];
});

describe("sign-in challenges (stateless, single use)", () => {
  it("accepts a fresh challenge once, then refuses reuse", async () => {
    const c = await issueChallenge();
    expect(await consumeChallenge(c)).toBe(true);
    expect(await consumeChallenge(c)).toBe(false);
  });
  it("works across server instances with no shared storage", async () => {
    const c = await issueChallenge();
    __setKVForTests(createFileKV(path.join(os.tmpdir(), `monera-other-${Date.now()}.json`))); // a different instance
    expect(await consumeChallenge(c)).toBe(true);
  });
  it("refuses tampered or expired challenges", async () => {
    const c = await issueChallenge();
    expect(await consumeChallenge(c.slice(0, -1) + (c.endsWith("0") ? "1" : "0"))).toBe(false);
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 301_000);
    expect(await consumeChallenge(c)).toBe(false);
    vi.useRealTimers();
  });
});

describe("wallet identity across logins, browsers and devices", () => {
  it("first sign-in records the association; later sign-ins reconnect the same wallet", async () => {
    const pk = passkey();
    const first = await verify({ address: WALLET, publicKey: pk.publicKey, ...assertion(pk, await issueChallenge()) });
    expect(first.status).toBe(200);
    expect((await wallets.get(WALLET))?.passkeyPublicKey).toBe(pk.publicKey);
    expect(await authedWallet()).toBe(WALLET);
    jar.clear(); // logout
    const again = await verify({ address: WALLET, publicKey: pk.publicKey, ...assertion(pk, await issueChallenge()) });
    expect(again.body.address).toBe(WALLET);
    expect(await wallets.all()).toEqual([WALLET.toLowerCase()]); // no second wallet
  });

  it("recovers on a browser with no saved wallet (no public key sent) for a wallet not yet on-chain", async () => {
    const pk = passkey();
    await verify({ address: WALLET, publicKey: pk.publicKey, ...assertion(pk, await issueChallenge()) });
    jar.clear();
    const r = await verify({ address: WALLET, ...assertion(pk, await issueChallenge()) }); // cleared browser: only the passkey
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ address: WALLET, publicKey: pk.publicKey, keySource: "association" });
    expect(await authedWallet()).toBe(WALLET);
  });

  it("recovers from the on-chain admin key once the wallet has transacted, even if the server lost its record", async () => {
    const pk = passkey();
    chain.code = true;
    chain.keys = [{ isSuperAdmin: true, publicKey: pk.publicKey }, { isSuperAdmin: false, publicKey: "0x1234" }];
    const r = await verify({ address: WALLET, ...assertion(pk, await issueChallenge()) });
    expect(r.status).toBe(200);
    expect(r.body.keySource).toBe("onchain");
    expect((await wallets.get(WALLET))?.passkeyPublicKey).toBe(pk.publicKey); // association rewritten
  });

  it("refuses (and creates nothing) when the wallet can't be found", async () => {
    const pk = passkey();
    const r = await verify({ address: WALLET, ...assertion(pk, await issueChallenge()) });
    expect(r.status).toBe(404);
    expect(String(r.body.error)).toMatch(/No new wallet was created/);
    expect(await wallets.all()).toEqual([]);
    expect(await authedWallet()).toBeNull();
  });

  it("refuses a different passkey for an existing wallet", async () => {
    const owner = passkey();
    await verify({ address: WALLET, publicKey: owner.publicKey, ...assertion(owner, await issueChallenge()) });
    jar.clear();
    const other = passkey();
    expect((await verify({ address: WALLET, publicKey: other.publicKey, ...assertion(other, await issueChallenge()) })).status).toBe(401);
    expect((await verify({ address: WALLET, ...assertion(other, await issueChallenge()) })).status).toBe(404);
    // on-chain: a key that isn't the account's admin is refused even with no record
    chain.code = true;
    chain.keys = [{ isSuperAdmin: true, publicKey: owner.publicKey }];
    expect((await verify({ address: WALLET, publicKey: other.publicKey, ...assertion(other, await issueChallenge()) })).status).toBe(401);
    expect(await authedWallet()).toBeNull();
  });

  it("refuses a replayed assertion", async () => {
    const pk = passkey();
    const a = assertion(pk, await issueChallenge());
    expect((await verify({ address: WALLET, publicKey: pk.publicKey, ...a })).status).toBe(200);
    expect((await verify({ address: WALLET, publicKey: pk.publicKey, ...a })).status).toBe(401);
  });
});

describe("background conversion never acts on assumed defaults", () => {
  it("skips an automatic run when the wallet's preferences aren't saved", async () => {
    expect(await preferences.find(WALLET)).toBeNull();
    const r = await runAgent(WALLET, "auto");
    expect(r.outcome).toBe("skipped");
    expect(r.code).toBe("prefs_missing");
    expect(r.reason).toMatch(/settings aren't loaded/);
  });
  it("a manual run also refuses to use defaults (keep 0, max 100)", async () => {
    const r = await runAgent(WALLET, "manual");
    expect(r).toMatchObject({ outcome: "skipped", code: "prefs_missing" });
  });
});
