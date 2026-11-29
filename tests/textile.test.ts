import { afterEach, describe, expect, it } from "vitest";
import { __setTextileFetch, preview, requestFirmQuote, TextileError } from "@/lib/textile/client";

const USDT = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e";
const CNGN = "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f";
const TAKER = "0x04A3232874eF2B1D37DD22c52E70075d34e71A1E";
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

afterEach(() => __setTextileFetch((u, i) => fetch(u, i)));

describe("textile client", () => {
  it("parses a no_quote preview as a normal outcome", async () => {
    __setTextileFetch(async () => reply(200, { data: { status: "no_quote", reason: "no_makers_online" } }));
    const p = await preview({ chainId: 42220, sellToken: USDT, buyToken: CNGN, sellAmount: 1_000_000n });
    expect(p.status).toBe("no_quote");
    expect(p.reason).toBe("no_makers_online");
  });
  it("signs a takerProof only after proof_of_control_required", async () => {
    const bodies: Record<string, unknown>[] = [];
    __setTextileFetch(async (_u, init) => {
      const b = JSON.parse(String(init.body));
      bodies.push(b);
      if (!b.takerProof) return reply(401, { error: { code: "unauthorized", message: "proof", details: { reason: "proof_of_control_required" } } });
      return reply(200, { data: { rfqId: "rfq_1", claimToken: "rfqc_1", status: "no_quote", reason: "no_valid_quote" } });
    });
    let signed = 0;
    const q = await requestFirmQuote({ chainId: 42220, sellToken: USDT, buyToken: CNGN, sellAmount: 1_000_000n, taker: TAKER }, async () => {
      signed++;
      return { nonce: "0x01", issuedAt: Date.now(), signature: "0x02" };
    });
    expect(signed).toBe(1);
    expect(bodies).toHaveLength(2);
    expect(bodies[0]!.takerProof).toBeUndefined();
    expect(q.status).toBe("no_quote");
  });
  it("classifies 429/503 as transient and 400 as not", async () => {
    __setTextileFetch(async () => reply(503, { error: { code: "venue_unavailable", message: "x" } }));
    await expect(preview({ chainId: 42220, sellToken: USDT, buyToken: CNGN, sellAmount: 1n })).rejects.toSatisfy((e: unknown) => e instanceof TextileError && e.transient);
    __setTextileFetch(async () => reply(400, { error: { code: "invalid_request", message: "x" } }));
    await expect(preview({ chainId: 42220, sellToken: USDT, buyToken: CNGN, sellAmount: 1n })).rejects.toSatisfy((e: unknown) => e instanceof TextileError && !e.transient);
  });
  it("rejects a malformed quote instead of trusting it", async () => {
    __setTextileFetch(async () => reply(200, { data: { rfqId: "r", status: "quoted", quote: { sellAmount: "abc" } } }));
    await expect(requestFirmQuote({ chainId: 42220, sellToken: USDT, buyToken: CNGN, sellAmount: 1_000_000n, taker: TAKER })).rejects.toThrow();
  });
});
