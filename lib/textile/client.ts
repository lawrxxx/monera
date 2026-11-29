import "server-only";
import { toHex, type Address, type Hex } from "viem";
import { TEXTILE_API_URL } from "@/lib/config/chain";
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

function headers(extra: Record<string, string> = {}): Record<string, string> {
  const h: Record<string, string> = { "content-type": "application/json", ...extra };
  const key = process.env.TEXTILE_API_KEY;
  if (key) h.authorization = `Bearer ${key}`;
  return h;
}

async function call<T>(method: "GET" | "POST", path: string, body: unknown, schema: { parse: (v: unknown) => T }, extra?: Record<string, string>, timeoutMs = 75_000): Promise<T> {
  let res: Response;
  let text: string;
  try {
    res = await fetchImpl(`${TEXTILE_API_URL}${path}`, {
      method,
      headers: headers(extra),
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
  const body = { chainId: p.chainId, sellToken: p.sellToken, buyToken: p.buyToken, sellAmount: p.sellAmount.toString(), taker: p.taker };
  try {
    return await call("POST", "/rfq/request", body, firmQuoteSchema);
  } catch (e) {
    const needsProof = e instanceof TextileError && e.httpStatus === 401 && e.reason === "proof_of_control_required";
    if (!needsProof || process.env.TEXTILE_API_KEY || !signProof) throw e;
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
