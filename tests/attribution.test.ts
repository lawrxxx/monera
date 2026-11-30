import { afterEach, describe, expect, it } from "vitest";
import { fromDataSuffix, toDataSuffix } from "@celo/attribution-tags";
import { attributionCodes, attributionTag, tagCalls } from "@altananetwork/sdk";
import { encodeFunctionData, erc20Abi, type Hex } from "viem";
import { APP_CODES, CELO_BUILDER_CODE } from "@/lib/celo/attribution";
import { __resetTextileKeyState, __setTextileFetch, requestFirmQuote } from "@/lib/textile/client";

const USDT = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e";
const REACTOR = "0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3";
const codes = attributionCodes([...APP_CODES]);
const tag = attributionTag(codes);

afterEach(() => {
  delete process.env.TEXTILE_API_KEY;
  __resetTextileKeyState();
  __setTextileFetch((u, i) => fetch(u, i));
});

describe("Celo attribution (ERC-8021)", () => {
  it("monera's tag is altana, monera and the issued builder code", () => {
    expect(codes).toEqual(["altana", "monera", CELO_BUILDER_CODE]);
    expect(CELO_BUILDER_CODE).toBe("celo_e97672462153");
  });
  it("the Altana SDK's tag is byte-identical to @celo/attribution-tags toDataSuffix", () => {
    expect(tag.toLowerCase()).toBe(toDataSuffix(codes).toLowerCase());
  });
  it("a conversion batch: the tag goes on the end of Textile's swap call only", () => {
    const approve = { to: USDT, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [REACTOR, 1_000_000n] }), value: 0n } as const;
    const swap = { to: REACTOR, data: `0x0d7a16c3${"11".repeat(64)}` as Hex, value: 0n } as const;
    const [a, s] = tagCalls([approve, swap], tag, { session: false });
    expect(a!.data).toBe(approve.data);
    expect((s!.data ?? "0x").startsWith(swap.data)).toBe(true);
    expect(fromDataSuffix(s!.data as Hex)?.codes).toEqual(codes);
  });
  it("an outgoing transfer is tagged", () => {
    const transfer = { to: USDT, data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: ["0x1111111111111111111111111111111111111111", 5n] }), value: 0n } as const;
    const [t] = tagCalls([transfer], tag, { session: false });
    expect(fromDataSuffix(t!.data as Hex)?.codes).toEqual(codes);
  });
  it("with a partner key, Textile is asked not to add its own tag", async () => {
    process.env.TEXTILE_API_KEY = "sk_live_x";
    let body: Record<string, unknown> = {};
    __setTextileFetch(async (_u, init) => {
      body = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ data: { rfqId: "r", claimToken: "c", status: "no_quote", reason: "no_valid_quote" } }), { status: 200 });
    });
    await requestFirmQuote({ chainId: 42220, sellToken: USDT, buyToken: USDT, sellAmount: 1n, taker: "0x1111111111111111111111111111111111111111" });
    expect(body.includeAttribution).toBe(false);
  });
});
