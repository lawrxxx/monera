import "server-only";
import { isAltanaError, selectX402Requirement, type X402Requirement } from "@altananetwork/sdk";
import type { Address } from "viem";
import { altana, liveSession } from "@/lib/altana/server";
import { evaluateX402, type Decision } from "@/lib/agent/decide";
import { USDT_CELO, CELO_CHAIN_ID } from "@/lib/config/chain";
import { X402_MAX_PRICE_ATOMIC } from "@/lib/config/app";
import { sessions, x402Payments, newId } from "@/lib/store/repo";
import type { AgentSessionRecord } from "@/types/session";

export type X402Outcome =
  | { ok: true; body: unknown; amountAtomic: bigint; settlementTx?: string; settlement: string; decision: Decision }
  | { ok: false; refused: boolean; reason: string; decision?: Decision };

/**
 * Buy one call from an x402 service with the agent's session key.
 *
 * Two separate limits apply, and they are not the same kind of limit:
 *  1. monera's x402 budget (this function): app-enforced, checked before signing.
 *  2. the SDK's spend-cap check (fetchWithX402 checkSpendCap): applied in the
 *     signer against the session's USD₮ cap. x402 payments are signed, not
 *     executed, so the account contract never sees them; neither check is
 *     on-chain enforcement of the payment amount.
 * The caller must hold the wallet lock (budget reservation is read-modify-write).
 */
export async function payForService(r: AgentSessionRecord, url: string, body: unknown): Promise<X402Outcome> {
  const init: RequestInit = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };

  // 1. Read the challenge without paying, to validate price and asset first.
  const probe = await fetch(url, { ...init, cache: "no-store" });
  if (probe.status !== 402) {
    return { ok: false, refused: true, reason: `service did not ask for payment (HTTP ${probe.status})` };
  }
  const challenge = (await probe.json().catch(() => null)) as { accepts?: X402Requirement[] } | null;
  const req = challenge?.accepts ? selectX402Requirement(challenge.accepts, { chainId: CELO_CHAIN_ID }) : undefined;
  if (!req) return { ok: false, refused: true, reason: "no payable x402 option on Celo" };

  const price = BigInt(req.amount ?? req.maxAmountRequired ?? "0");
  const remaining = BigInt(r.x402BudgetAtomic) - BigInt(r.x402SpentAtomic);
  const decision = evaluateX402({ priceAtomic: price, asset: req.asset, expectedAsset: USDT_CELO, budgetRemainingAtomic: remaining > 0n ? remaining : 0n, maxPriceAtomic: X402_MAX_PRICE_ATOMIC });
  if (decision.action !== "convert") {
    await x402Payments.log({ id: newId("x4"), wallet: r.wallet, sessionId: r.id, url, amountAtomic: price.toString(), token: req.asset as Address, payTo: req.payTo as Address, settlement: "refused", reason: decision.reason, simulated: false, at: new Date().toISOString() });
    return { ok: false, refused: true, reason: decision.reason, decision };
  }

  // 2. Reserve the budget before signing; release it if the payment does not go through.
  const reserved: AgentSessionRecord = { ...r, x402SpentAtomic: (BigInt(r.x402SpentAtomic) + price).toString() };
  await sessions.put(reserved);
  try {
    const res = await altana().fetchWithX402({ session: liveSession(r), url, init, chainId: CELO_CHAIN_ID, preferRail: "permit2" });
    const json = (await res.json().catch(() => null)) as { payment?: { txHash?: string; settlement?: string } } | null;
    if (!res.ok) throw new Error(`service answered HTTP ${res.status}`);
    const settlementTx = json?.payment?.txHash;
    const settlement = json?.payment?.settlement ?? "unknown";
    await x402Payments.log({ id: newId("x4"), wallet: r.wallet, sessionId: r.id, url, amountAtomic: price.toString(), token: req.asset as Address, payTo: req.payTo as Address, settlementTx, settlement: settlement === "confirmed" ? "confirmed" : "pending", simulated: false, at: new Date().toISOString() });
    return { ok: true, body: json, amountAtomic: price, settlementTx, settlement, decision };
  } catch (e) {
    // An AltanaError here is a refusal before anything was signed (spend cap, missing approval): release.
    // Anything else may have happened after a payment was signed, so the reservation stays counted.
    const beforeSigning = isAltanaError(e);
    if (beforeSigning) await sessions.put(r);
    const reason = (e instanceof Error ? e.message : String(e)) + (beforeSigning ? "" : " (budget kept reserved: payment may have been signed)");
    await x402Payments.log({ id: newId("x4"), wallet: r.wallet, sessionId: r.id, url, amountAtomic: price.toString(), token: req.asset as Address, payTo: req.payTo as Address, settlement: "failed", reason, simulated: false, at: new Date().toISOString() });
    return { ok: false, refused: false, reason };
  }
}
