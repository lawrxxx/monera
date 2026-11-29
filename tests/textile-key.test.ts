import { afterEach, describe, expect, it } from "vitest";
import { __resetTextileKeyState, __setTextileFetch, preview, requestFirmQuote, textileAuthMode } from "@/lib/textile/client";

const USDT = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e";
const CNGN = "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f";
const TAKER = "0x04A3232874eF2B1D37DD22c52E70075d34e71A1E";
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const PREVIEW = { status: "preview", sellAmount: "10000000", buyAmount: "14415668061", feeAmount: "1999", takerPays: "10000000" };
// Textile's real answer to a test key on Celo mainnet.
const TEST_KEY_REFUSAL = { error: { code: "invalid_request", message: "chainId 42220 is not available for test keys. Allowed: 31337, 84532, 11142220, 11155111, 97" } };
const params = { chainId: 42220, sellToken: USDT, buyToken: CNGN, sellAmount: 10_000_000n } as const;

afterEach(() => {
  delete process.env.TEXTILE_API_KEY;
  __resetTextileKeyState();
  __setTextileFetch((u, i) => fetch(u, i));
});

describe("Textile key handling on Celo mainnet", () => {
  it("a test key: retries keyless, gets the real preview, and stops sending the key", async () => {
    process.env.TEXTILE_API_KEY = "sk_test_x";
    const auth: (string | undefined)[] = [];
    __setTextileFetch(async (_u, init) => {
      const a = (init.headers as Record<string, string>).authorization;
      auth.push(a);
      return a ? reply(400, TEST_KEY_REFUSAL) : reply(200, { data: PREVIEW });
    });
    expect((await preview(params)).buyAmount).toBe("14415668061");
    expect(auth).toEqual(["Bearer sk_test_x", undefined]);
    await preview(params);
    expect(auth.slice(2)).toEqual([undefined]); // no more keyed attempts
    expect(await textileAuthMode()).toBe("test_key");
  });

  it("a test key: firm quotes fall back to the taker proof like keyless mode", async () => {
    process.env.TEXTILE_API_KEY = "sk_test_x";
    let signed = 0;
    __setTextileFetch(async (_u, init) => {
      const h = init.headers as Record<string, string>;
      const b = JSON.parse(String(init.body));
      if (h.authorization) return reply(400, TEST_KEY_REFUSAL);
      if (!b.takerProof) return reply(401, { error: { code: "unauthorized", message: "proof", details: { reason: "proof_of_control_required" } } });
      return reply(200, { data: { rfqId: "rfq_1", claimToken: "rfqc_1", status: "no_quote", reason: "no_valid_quote" } });
    });
    const q = await requestFirmQuote({ ...params, taker: TAKER }, async () => {
      signed++;
      return { nonce: "0x01", issuedAt: Date.now(), signature: "0x02" };
    });
    expect(signed).toBe(1);
    expect(q.status).toBe("no_quote");
  });

  it("a live key keeps being used and is reported as a partner key", async () => {
    process.env.TEXTILE_API_KEY = "sk_live_x";
    const auth: (string | undefined)[] = [];
    __setTextileFetch(async (_u, init) => {
      auth.push((init.headers as Record<string, string>).authorization);
      return reply(200, { data: PREVIEW });
    });
    await preview(params);
    expect(auth).toEqual(["Bearer sk_live_x"]);
    expect(await textileAuthMode()).toBe("partner");
  });

  it("other 400 errors are not mistaken for a test key", async () => {
    process.env.TEXTILE_API_KEY = "sk_live_x";
    let calls = 0;
    __setTextileFetch(async () => {
      calls++;
      return reply(400, { error: { code: "invalid_request", message: "sellAmount too small" } });
    });
    await expect(preview(params)).rejects.toThrow(/too small/);
    expect(calls).toBe(1);
  });

  it("an invalid key: falls back to keyless and says so", async () => {
    process.env.TEXTILE_API_KEY = "bad";
    __setTextileFetch(async (_u, init) => ((init.headers as Record<string, string>).authorization ? reply(401, { error: { code: "unauthorized", message: "Missing or invalid API key" } }) : reply(200, { data: PREVIEW })));
    expect((await preview(params)).status).toBe("preview");
    expect(await textileAuthMode()).toBe("invalid_key");
  });

  it("no key: keyless", async () => {
    expect(await textileAuthMode()).toBe("keyless");
  });
});
