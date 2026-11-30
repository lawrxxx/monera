import { afterEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import path from "node:path";

const W = "0x04A3232874eF2B1D37DD22c52E70075d34e71A1E" as const;
const chain = { code: true };
vi.mock("@/lib/blockchain/client", async (orig) => ({
  ...(await orig<typeof import("@/lib/blockchain/client")>()),
  erc20Balance: async () => 50_000_000n,
  erc20Allowance: async () => 0n,
  hasCode: async () => chain.code,
}));
const { __setTextileFetch, __resetTextileKeyState } = await import("@/lib/textile/client");
const { __setKVForTests, createFileKV } = await import("@/lib/store/kv");
const { prepareManual } = await import("@/lib/conversion/manual");
const { getCorridor } = await import("@/lib/corridors/registry");
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const NEEDS_PROOF = { error: { code: "unauthorized", message: "Sign the quote request with the taker wallet to request a firm quote", details: { reason: "proof_of_control_required" } } };
const c = getCorridor("celo-usdt-cngn")!;

afterEach(() => {
  __setTextileFetch((u, i) => fetch(u, i));
  __resetTextileKeyState();
  chain.code = true;
});

describe("manual conversion without a partner key", () => {
  it("asks the browser for a passkey-signed TakerControl proof when Textile requires one", async () => {
    __setKVForTests(createFileKV(path.join(os.tmpdir(), `monera-mp-${Date.now()}.json`)));
    __setTextileFetch(async () => reply(401, NEEDS_PROOF));
    const r = await prepareManual(W, c, 10_000_000n);
    expect(r).toMatchObject({ ok: false, status: 401, code: "proof_required", challenge: { taker: W, chainId: 42220 } });
    const ch = (r as { challenge: { nonce: string; issuedAt: number } }).challenge;
    expect(ch.nonce).toMatch(/^0x[0-9a-f]{64}$/);
    expect(Math.abs(ch.issuedAt - Date.now())).toBeLessThan(5_000);
  });
  it("asks for the one-time wallet setup first when the wallet isn't on-chain (Textile checks the proof on-chain)", async () => {
    chain.code = false;
    __setTextileFetch(async () => reply(401, NEEDS_PROOF));
    expect(await prepareManual(W, c, 10_000_000n)).toMatchObject({ ok: false, code: "wallet_setup_required" });
  });
  it("sends the signed proof to Textile and reports a rejected proof plainly", async () => {
    const bodies: Record<string, unknown>[] = [];
    __setTextileFetch(async (_u, init) => {
      const b = JSON.parse(String(init.body));
      bodies.push(b);
      return reply(401, b.takerProof ? { error: { code: "unauthorized", message: "bad proof", details: { reason: "invalid_proof" } } } : NEEDS_PROOF);
    });
    const proof = { nonce: `0x${"11".repeat(32)}` as const, issuedAt: Date.now(), signature: "0xabcdef" as const };
    const r = await prepareManual(W, c, 10_000_000n, proof);
    expect(bodies.at(-1)!.takerProof).toEqual(proof);
    expect(r).toMatchObject({ ok: false, status: 401 });
    expect((r as { error: string }).error).toMatch(/couldn't verify your wallet confirmation/);
  });
});
