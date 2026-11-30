import "server-only";
import { toHex, type Address, type Hex } from "viem";
import { CELO_CHAIN_ID, TEXTILE_API_URL, USDT_CELO } from "@/lib/config/chain";
import { firmQuoteSchema, previewSchema, rfqStatusSchema, type FirmQuote, type Preview, type RfqStatus } from "./schemas";

/**
 * Textile FX RFQ v2 client — https://fx-docs.textilecredit.com/api/v2/rfq.html
 *
 * Auth: with TEXTILE_API_KEY set (a partner key), requests carry
 * `Authorization: Bearer` and never sign TakerControl. Without one, a firm
 * request is sent unsigned first; on 401 proof_of_control_required the
 * caller-supplied `signProof` produces an EIP-712 TakerControl signature for
 * the taker (for an Altana smart wallet that is an ERC-1271 signature, which
 * Textile verifies on-chain).
 */
export class TextileError extends Error {
  constructor(
    readonly path: string,
    readonly httpStatus: number,
    readonly code: string,
    readonly reason: string | undefined,
    readonly requestId: string | undefined,
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(`Textile ${path} ${httpStatus} ${code}${reason ? `/${reason}` : ""}: ${message}`);
  }
  get transient() {
    return [0, 429, 500, 502, 503].includes(this.httpStatus);
  }
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;
let fetchImpl: FetchLike = (u, i) => fetch(u, i);
export function __setTextileFetch(f: FetchLike) {
  fetchImpl = f;
}

/**
 * Whether TEXTILE_API_KEY works for Celo mainnet. Textile test keys are
 * refused for chain 42220 ("chainId 42220 is not available for test keys").
 * When that happens monera stops sending the key and uses Textile's keyless
 * mode (the same mode it uses with no key at all) instead of failing every
 * request. "unchecked" until the first keyed call answers.
 */
type KeyState = "none" | "unchecked" | "live" | "test_only" | "invalid";
let keyState: KeyState | null = null;
const TEST_KEY_REFUSAL = /not available for test keys/i;
const INVALID_KEY = /invalid api key/i;

function currentKeyState(): KeyState {
  if (!process.env.TEXTILE_API_KEY) return "none";
  return keyState ?? "unchecked";
}
/** True when requests should carry the partner key. */
function keyUsable(): boolean {
  const s = currentKeyState();
  return s === "unchecked" || s === "live";
}

function headers(extra: Record<string, string> = {}, withKey = keyUsable()): Record<string, string> {
  const h: Record<string, string> = { "content-type": "application/json", ...extra };
  const key = process.env.TEXTILE_API_KEY;
  if (key && withKey) h.authorization = `Bearer ${key}`;
  return h;
}

async function call<T>(method: "GET" | "POST", path: string, body: unknown, schema: { parse: (v: unknown) => T }, extra?: Record<string, string>, timeoutMs = 75_000): Promise<T> {
  const keyed = keyUsable() && Boolean(process.env.TEXTILE_API_KEY);
  try {
    const out = await callOnce(method, path, body, schema, extra, timeoutMs, keyed);
    if (keyed) keyState = "live";
    return out;
  } catch (e) {
    if (keyed && e instanceof TextileError && e.httpStatus >= 400 && e.httpStatus < 500) {
      const next: KeyState | null = TEST_KEY_REFUSAL.test(e.message) ? "test_only" : e.httpStatus === 401 && INVALID_KEY.test(e.message) ? "invalid" : null;
      if (next) {
        if (keyState !== next) console.warn(`[monera] TEXTILE_API_KEY ${next === "test_only" ? "is a test key and can't be used on Celo mainnet" : "was rejected as invalid"}; using Textile's keyless mode instead.`);
        keyState = next;
        return callOnce(method, path, body, schema, extra, timeoutMs, false);
      }
    }
    throw e;
  }
}

async function callOnce<T>(method: "GET" | "POST", path: string, body: unknown, schema: { parse: (v: unknown) => T }, extra: Record<string, string> | undefined, timeoutMs: number, withKey: boolean): Promise<T> {
  let res: Response;
  let text: string;
  try {
    res = await fetchImpl(`${TEXTILE_API_URL}${path}`, {
      method,
      headers: headers(extra, withKey),
      body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    text = await res.text();
  } catch (e) {
    const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    throw new TextileError(path, 0, timeout ? "timeout" : "network", undefined, undefined, e instanceof Error ? e.message : String(e));
  }
  let json: { data?: unknown; error?: { code?: string; message?: string; request_id?: string; details?: { reason?: string } } };
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new TextileError(path, res.status, "invalid_response", undefined, res.headers.get("x-request-id") ?? undefined, text.slice(0, 200));
  }
  if (!res.ok) {
    const e = json.error ?? {};
    const ra = res.headers.get("retry-after");
    throw new TextileError(path, res.status, e.code ?? "unknown", e.details?.reason, e.request_id, e.message ?? text.slice(0, 200), ra ? Number(ra) * 1000 : undefined);
  }
  if (json.data === undefined) throw new TextileError(path, res.status, "invalid_response", undefined, undefined, "no data field");
  return schema.parse(json.data);
}

export interface SwapParams {
  chainId: number;
  sellToken: Address;
  buyToken: Address;
  sellAmount: bigint;
}

export function preview(p: SwapParams): Promise<Preview> {
  return call("POST", "/rfq/preview", { chainId: p.chainId, sellToken: p.sellToken, buyToken: p.buyToken, sellAmount: p.sellAmount.toString() }, previewSchema, undefined, 20_000);
}

export interface TakerProof {
  nonce: Hex;
  issuedAt: number;
  signature: Hex;
}

export const TAKER_CONTROL_TYPES = {
  TakerControl: [
    { name: "taker", type: "address" },
    { name: "chainId", type: "uint256" },
    { name: "nonce", type: "bytes32" },
    { name: "issuedAt", type: "uint256" },
  ],
} as const;

export function takerControlTypedData(taker: Address, chainId: number) {
  const nonce = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const issuedAt = Date.now();
  return {
    nonce,
    issuedAt,
    typedData: {
      domain: { name: "Textile Taker Control", version: "1", chainId },
      types: TAKER_CONTROL_TYPES,
      primaryType: "TakerControl" as const,
      message: { taker, chainId: BigInt(chainId), nonce, issuedAt: BigInt(issuedAt) },
    },
  };
}

export async function requestFirmQuote(p: SwapParams & { taker: Address }, signProof?: () => Promise<TakerProof>): Promise<FirmQuote> {
  // With a partner key Textile can add its own ERC-8021 tag to transactions.swap.data. monera's tag is
  // added by the Altana SDK on that same call, and indexers read only the last tag, so keep Textile's off.
  const body = { chainId: p.chainId, sellToken: p.sellToken, buyToken: p.buyToken, sellAmount: p.sellAmount.toString(), taker: p.taker, ...(keyUsable() ? { includeAttribution: false } : {}) };
  try {
    return await call("POST", "/rfq/request", body, firmQuoteSchema);
  } catch (e) {
    const needsProof = e instanceof TextileError && e.httpStatus === 401 && e.reason === "proof_of_control_required";
    if (!needsProof || keyUsable() || !signProof) throw e;
    return call("POST", "/rfq/request", { ...body, takerProof: await signProof() }, firmQuoteSchema);
  }
}

const claimHeader = (claim?: string): Record<string, string> => (claim ? { "X-Rfq-Claim": claim } : {});

export function cancelRfq(rfqId: string, claim?: string) {
  return call("POST", `/rfq/${encodeURIComponent(rfqId)}/cancel`, {}, { parse: (v) => v }, claimHeader(claim), 30_000);
}
export function submitRfq(rfqId: string, txHash: Hex, claim?: string) {
  return call("POST", `/rfq/${encodeURIComponent(rfqId)}/submit`, { txHash }, { parse: (v) => v }, claimHeader(claim), 30_000);
}
export function rfqStatus(rfqId: string, claim?: string): Promise<RfqStatus> {
  return call("GET", `/rfq/${encodeURIComponent(rfqId)}`, undefined, rfqStatusSchema, claimHeader(claim), 30_000);
}

/**
 * How monera talks to Textile on Celo mainnet: "partner" (a live key works),
 * "test_key" (a key is set but only works on test networks, so monera uses
 * keyless mode), "keyless" (no key). Checks the key once with a preview.
 */
export async function textileAuthMode(): Promise<"partner" | "test_key" | "invalid_key" | "keyless"> {
  if (currentKeyState() === "unchecked") {
    await preview({ chainId: CELO_CHAIN_ID, sellToken: USDT_CELO, buyToken: "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f", sellAmount: 10_000_000n }).catch(() => undefined);
  }
  const s = currentKeyState();
  // "unchecked" here means the check couldn't reach Textile; don't claim the key works.
  return s === "live" ? "partner" : s === "test_only" ? "test_key" : s === "invalid" ? "invalid_key" : s === "none" ? "keyless" : "keyless";
}

/** Test hook. */
export function __resetTextileKeyState() {
  keyState = null;
}
