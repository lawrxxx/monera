import { beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import path from "node:path";
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, erc20Abi, type Address } from "viem";

const W = "0x04A3232874eF2B1D37DD22c52E70075d34e71A1E" as Address;
const R = "0x1111111111111111111111111111111111111111" as Address;
vi.mock("@/lib/security/auth", () => ({ requireWallet: async () => ({ wallet: W }) }));
const chain = { balance: 10_000_000n as bigint | null, code: "0x" as string, receipt: null as unknown };
vi.mock("@/lib/blockchain/client", async (orig) => ({
  ...(await orig<typeof import("@/lib/blockchain/client")>()),
  erc20Balance: async () => { if (chain.balance === null) throw new Error("rpc"); return chain.balance; },
  publicClient: () => ({ getCode: async () => chain.code, waitForTransactionReceipt: async () => { if (!chain.receipt) throw new Error("timeout"); return chain.receipt; } }),
}));

const { checkRecipient, parseAmount, formatAmount } = await import("@/lib/send/address");
const { transferInReceipt } = await import("@/lib/send/verify");
const { SENDABLE_TOKENS } = await import("@/lib/send/tokens");
const { __setKVForTests, createFileKV } = await import("@/lib/store/kv");
const { activity, transactions } = await import("@/lib/store/repo");
const prepare = await import("@/app/api/send/prepare/route");
const confirm = await import("@/app/api/send/confirm/route");
const USDT = SENDABLE_TOKENS[0]!;

const post = async (mod: { POST: (r: Request) => Promise<Response> }, body: unknown) => {
  const r = await mod.POST(new Request("https://monera.test/x", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `10.2.0.${Math.floor(Math.random() * 250)}` }, body: JSON.stringify(body) }));
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
};
const transferLog = (token: Address, from: Address, to: Address, value: bigint) => ({
  address: token,
  topics: encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from, to } }),
  data: encodeAbiParameters([{ type: "uint256" }], [value]),
});
const HASH = `0x${"ab".repeat(32)}`;

beforeEach(() => {
  __setKVForTests(createFileKV(path.join(os.tmpdir(), `monera-send-${Date.now()}-${Math.random()}.json`)));
  Object.assign(chain, { balance: 10_000_000n, code: "0x", receipt: null });
});

describe("recipient checks", () => {
  it("accepts valid Celo addresses (lowercase or correct checksum)", () => {
    expect(checkRecipient(R.toLowerCase())).toEqual({ ok: true, address: R });
    expect(checkRecipient(" 0x04A3232874eF2B1D37DD22c52E70075d34e71A1E ")).toMatchObject({ ok: true });
  });
  it("refuses a typo that breaks the checksum", () => {
    expect(checkRecipient("0x04A3232874eF2B1D37DD22c52E70075d34e71A1e")).toMatchObject({ ok: false, code: "checksum" });
  });
  it("names other networks as not supported", () => {
    expect(checkRecipient("TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE")).toMatchObject({ ok: false, code: "unsupported_network" });
    expect(checkRecipient("bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq")).toMatchObject({ ok: false, code: "unsupported_network" });
    expect(checkRecipient("7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV")).toMatchObject({ ok: false, code: "unsupported_network" });
    const m = checkRecipient("TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE");
    expect(!m.ok && m.message).toMatch(/This network is not supported by monera/);
  });
  it("refuses bad input, the zero address, the user's own wallet and token/exchange contracts", () => {
    expect(checkRecipient("0x123")).toMatchObject({ ok: false, code: "invalid" });
    expect(checkRecipient("vitalik.eth")).toMatchObject({ ok: false, code: "invalid" });
    expect(checkRecipient(`0x${"0".repeat(40)}`)).toMatchObject({ ok: false, code: "zero" });
    expect(checkRecipient(W, W.toLowerCase())).toMatchObject({ ok: false, code: "self" });
    expect(checkRecipient(USDT.address)).toMatchObject({ ok: false, code: "contract" });
    const bad = checkRecipient("0x123");
    expect(!bad.ok && bad.message).toMatch(/^Please check this wallet address/);
  });
});

describe("amounts", () => {
  it("parses decimals exactly and refuses too many", () => {
    expect(parseAmount("12.5", 6)).toBe(12_500_000n);
    expect(parseAmount("0.000001", 6)).toBe(1n);
    expect(parseAmount("0.0000001", 6)).toBeNull();
    expect(parseAmount("1,000", 6)).toBeNull();
    expect(parseAmount("-1", 6)).toBeNull();
    expect(parseAmount("1.25", 2)).toBe(125n);
    expect(formatAmount(12_500_000n, 6)).toBe("12.5");
  });
});

describe("only USD₮ and verified local stablecoins on Celo can be sent", () => {
  it("lists tokens from the verified registry, all on Celo", () => {
    expect(SENDABLE_TOKENS.map((t) => t.symbol)).toEqual(expect.arrayContaining(["USDT", "cNGN", "IDRX", "wARS", "wBRL"]));
    expect(SENDABLE_TOKENS.every((t) => t.chainId === 42220)).toBe(true);
  });
});

describe("POST /api/send/prepare", () => {
  const ok = { token: USDT.address, to: R, amount: "2.5", chainId: 42220 };
  it("builds exactly one ERC-20 transfer to the recipient, signed later by the user's passkey", async () => {
    const r = await post(prepare, ok);
    expect(r.status).toBe(200);
    const call = r.body.call as { to: string; data: `0x${string}`; value: string };
    expect(call.to).toBe(USDT.address);
    expect(call.value).toBe("0");
    expect(decodeFunctionData({ abi: erc20Abi, data: call.data })).toEqual({ functionName: "transfer", args: [R, 2_500_000n] });
    expect(r.body.warnings).toEqual([]);
  });
  it("refuses other networks, unknown tokens, bad addresses and amounts", async () => {
    expect((await post(prepare, { ...ok, chainId: 1 })).body.error).toMatch(/This network is not supported by monera/);
    expect((await post(prepare, { ...ok, token: R })).status).toBe(400);
    expect((await post(prepare, { ...ok, to: "0x12" })).body.code).toBe("invalid");
    expect((await post(prepare, { ...ok, to: W })).body.code).toBe("self");
    expect((await post(prepare, { ...ok, amount: "0" })).body.code).toBe("bad_amount");
    expect((await post(prepare, { ...ok, amount: "1.0000001" })).body.code).toBe("bad_amount");
  });
  it("checks the live balance", async () => {
    chain.balance = 1_000_000n;
    const r = await post(prepare, ok);
    expect(r.body).toMatchObject({ code: "insufficient", error: "You don't have enough funds for this transfer and its network fee." });
    chain.balance = null;
    expect((await post(prepare, ok)).status).toBe(503);
  });
  it("warns for smart contracts but not for smart wallets (EIP-7702)", async () => {
    chain.code = "0x6080604052";
    expect(((await post(prepare, ok)).body.warnings as string[])[0]).toMatch(/smart contract/);
    chain.code = `0xef0100${"22".repeat(20)}`;
    expect((await post(prepare, ok)).body.warnings).toEqual([]);
  });
});

describe("POST /api/send/confirm: never complete before Celo confirms it", () => {
  const body = { hash: HASH, token: USDT.address, to: R, amountAtomic: "2500000" };
  it("is 'pending' while there's no receipt, and records nothing", async () => {
    expect((await post(confirm, body)).body.status).toBe("pending");
    expect(await activity.list(W)).toEqual([]);
  });
  it("is 'failed' when the transaction reverted", async () => {
    chain.receipt = { status: "reverted", logs: [], blockNumber: 5n };
    const r = await post(confirm, body);
    expect(r.body.status).toBe("failed");
    expect((await transactions.list(W))[0]).toMatchObject({ kind: "outgoing", status: "failed" });
  });
  it("is 'failed' when the receipt succeeded but holds no matching transfer", async () => {
    chain.receipt = { status: "success", logs: [transferLog(USDT.address, W, R, 1n)], blockNumber: 5n };
    expect((await post(confirm, body)).body.status).toBe("failed");
  });
  it("is 'confirmed' only with the exact transfer, and records it once", async () => {
    chain.receipt = { status: "success", logs: [transferLog(USDT.address, W, R, 2_500_000n)], blockNumber: 5n };
    expect((await post(confirm, body)).body.status).toBe("confirmed");
    expect((await post(confirm, body)).body.status).toBe("confirmed");
    const ev = await activity.list(W);
    expect(ev.length).toBe(1);
    expect(ev[0]).toMatchObject({ kind: "funds_sent", title: "Sent 2.5 USDT", txHash: HASH });
  });
  it("transferInReceipt ignores look-alike tokens and other senders", () => {
    const r = (logs: ReturnType<typeof transferLog>[]) => ({ status: "success" as const, logs: logs as never });
    expect(transferInReceipt(r([transferLog(R, W, R, 5n)]), USDT.address, W, R, 5n)).toBe("missing");
    expect(transferInReceipt(r([transferLog(USDT.address, R, R, 5n)]), USDT.address, W, R, 5n)).toBe("missing");
    expect(transferInReceipt(r([transferLog(USDT.address, W, R, 5n)]), USDT.address, W, R, 5n)).toBe("confirmed");
  });
});
