import "server-only";
import { checkX402Approvals, checkX402SpendCap, signX402Payment, type X402Requirement } from "@altananetwork/sdk";
import type { Address } from "viem";
import { liveSession } from "@/lib/altana/server";
import { evaluateX402, type Decision } from "@/lib/agent/decide";
import { USDT_CELO } from "@/lib/config/chain";
import { X402_MAX_PRICE_ATOMIC, X402_PRICE_ATOMIC } from "@/lib/config/app";
import { kv } from "@/lib/store/kv";
import { sessions, x402Payments, newId } from "@/lib/store/repo";
import { merchantPayTo } from "./merchant";
import type { AgentSessionRecord } from "@/types/session";

export type X402Outcome =
  | { ok: true; body: unknown; amountAtomic: bigint; settlementTx?: string; settlement: string; decision: Decision }
  | { ok: false; refused: boolean; reason: string; decision?: Decision };

/** Longest validity monera will sign for one payment authorization. */
const MAX_VALIDITY_S = 600;

/**
 * The one payment monera's agent will sign: exactly X402_PRICE_ATOMIC of USD₮
 * on Celo, to monera's own MERCHANT_PAY_TO, over EIP-3009, with a short
 * validity window. Anything else in a 402 challenge is refused, so a changed
 * price, token, recipient or network can never be signed.
 */
export function strictRequirement(accepts: X402Requirement[] | undefined, payTo: Address | null): X402Requirement | null {
  if (!Array.isArray(accepts) || !payTo) return null;
  return (
    accepts.find((q) => {
      const amount = q.amount ?? q.maxAmountRequired;
      const rail = (q.extra as { assetTransferMethod?: string } | undefined)?.assetTransferMethod;
      return (
        q.scheme === "exact" &&
        (q.network === "eip155:42220" || q.network === "celo") &&
        typeof q.asset === "string" && q.asset.toLowerCase() === USDT_CELO.toLowerCase() &&
        typeof q.payTo === "string" && q.payTo.toLowerCase() === payTo.toLowerCase() &&
        amount !== undefined && /^\d+$/.test(amount) && BigInt(amount) === X402_PRICE_ATOMIC &&
        rail === "eip3009" &&
        (q.maxTimeoutSeconds === undefined || (q.maxTimeoutSeconds > 0 && q.maxTimeoutSeconds <= MAX_VALIDITY_S))
      );
    }) ?? null
  );
}

/**
 * Buy one pre-trade check with the agent's session key, from monera's own
 * x402 service (settled by Celo's hosted facilitator).
 *
 * Limits, all checked before anything is signed:
 *  - the exact requirement above (price, token, recipient, network, rail, validity);
 *  - monera's x402 budget for this session (app-enforced) and the 0.05 ceiling;
 *  - the session's on-chain USD₮ spend cap, read by the SDK (checkX402SpendCap);
 *  - the wallet's signature-checker approval for the token (checkX402Approvals);
 *  - at most one payment per conversion (`once`), never retried.
 * x402 payments are signatures, not transactions, so the wallet contract itself
 * does not cap their amount; these checks do. The caller holds the wallet lock.
 */
export async function payForService(r: AgentSessionRecord, url: string, body: unknown, once: string): Promise<X402Outcome> {
  const init = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
  const payTo = merchantPayTo();

  // 1. Read the challenge without paying.
  const probe = await fetch(url, { ...init, cache: "no-store" });
  if (probe.status !== 402) return { ok: false, refused: true, reason: `the safety check service didn't ask for payment (HTTP ${probe.status})` };
  const challenge = (await probe.json().catch(() => null)) as { accepts?: X402Requirement[]; x402Version?: number } | null;
  const req = strictRequirement(challenge?.accepts, payTo);
  if (!req) return { ok: false, refused: true, reason: "the safety check didn't offer the exact payment monera allows (0.01 USDT on Celo to monera)" };
  if (challenge?.x402Version && !req.x402Version) req.x402Version = challenge.x402Version;

  const price = X402_PRICE_ATOMIC;
  const remaining = BigInt(r.x402BudgetAtomic) - BigInt(r.x402SpentAtomic);
  const decision = evaluateX402({ priceAtomic: price, asset: req.asset, expectedAsset: USDT_CELO, budgetRemainingAtomic: remaining > 0n ? remaining : 0n, maxPriceAtomic: X402_MAX_PRICE_ATOMIC });
  const log = (settlement: "confirmed" | "pending" | "failed" | "refused", extra: { reason?: string; settlementTx?: string } = {}) =>
    x402Payments.log({ id: newId("x4"), wallet: r.wallet, sessionId: r.id, url, amountAtomic: price.toString(), token: req.asset as Address, payTo: req.payTo as Address, settlement, simulated: false, at: new Date().toISOString(), ...extra });
  if (decision.action !== "convert") {
    await log("refused", { reason: decision.reason });
    return { ok: false, refused: true, reason: decision.reason, decision };
  }

  // 2. One payment per conversion, ever: a retried or concurrent run can't sign a second one.
  if (!(await kv().setNX(`x402-once:${r.wallet.toLowerCase()}:${once}`, 1, 60 * 60 * 24 * 7))) {
    return { ok: false, refused: true, reason: "a safety check was already paid for (or attempted) for this conversion" };
  }

  // 3. Chain-side checks before signing.
  const session = liveSession(r);
  try {
    const [cap, appr] = await Promise.all([checkX402SpendCap(session, req), checkX402Approvals(session, req)]);
    if (!cap.ok) {
      await log("refused", { reason: "over the session's USDT spend cap" });
      return { ok: false, refused: true, reason: "The payment doesn't fit within automatic conversion's limit.", decision };
    }
    if (!appr.ok) {
      await log("refused", { reason: "wallet hasn't approved this payment type for automatic conversion" });
      return { ok: false, refused: true, reason: "Automatic conversion was set up without paid safety checks. Turn it on again with a safety-check budget to use them.", decision };
    }
  } catch (e) {
    await log("refused", { reason: `couldn't read the wallet's limits: ${e instanceof Error ? e.message : String(e)}` });
    return { ok: false, refused: true, reason: "We couldn't check your wallet's limits on Celo, so no safety check was bought.", decision };
  }

  // 4. Reserve the budget, sign exactly the validated requirement, send once.
  await sessions.put({ ...r, x402SpentAtomic: (BigInt(r.x402SpentAtomic) + price).toString() });
  let header: string;
  try {
    ({ header } = await signX402Payment(session, req));
  } catch (e) {
    await sessions.put(r); // nothing was signed: give the budget back
    await log("failed", { reason: `not signed: ${e instanceof Error ? e.message : String(e)}` });
    return { ok: false, refused: true, reason: "The safety check payment couldn't be signed. Nothing was paid." };
  }
  try {
    const res = await fetch(url, { ...init, headers: { ...init.headers, "X-PAYMENT": header }, cache: "no-store" });
    const json = (await res.json().catch(() => null)) as { payment?: { txHash?: string; settlement?: string } } | null;
    const settlementTx = json?.payment?.txHash;
    if (!res.ok) {
      // Signed and possibly settling: the budget stays counted and this conversion won't pay again.
      await log(json?.payment?.settlement === "pending" ? "pending" : "failed", { reason: `service answered HTTP ${res.status}`, settlementTx });
      return { ok: false, refused: false, reason: json?.payment?.settlement === "pending" ? "The safety check payment is still being confirmed." : `The safety check service answered HTTP ${res.status}.` };
    }
    const settlement = json?.payment?.settlement ?? "unknown";
    await log(settlement === "confirmed" ? "confirmed" : "pending", { settlementTx });
    return { ok: true, body: json, amountAtomic: price, settlementTx, settlement, decision };
  } catch (e) {
    await log("failed", { reason: `${e instanceof Error ? e.message : String(e)} (signed: budget kept reserved)` });
    return { ok: false, refused: false, reason: "The safety check service didn't respond. The payment may still settle; it won't be sent again." };
  }
}
