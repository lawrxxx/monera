import "server-only";
import { z } from "zod";
import type { Address } from "viem";
import { keyHashForSessionOrKey, keyIdForSessionOrKey } from "@altananetwork/sdk";
import { onChainSpendLimit, sessionIdentity, sessionOnChain } from "@/lib/altana/server";
import { buildPermissions } from "@/lib/altana/permissions";
import { audit, sessions } from "@/lib/store/repo";

const atomic = z.string().regex(/^\d{1,30}$/);
/** The browser's public copy of automatic conversion's permission (no secret: the key also needs AGENT_MASTER_SECRET). */
export const localSessionSchema = z.object({
  id: z.string().regex(/^ss_[a-z0-9]{1,40}$/),
  keyNonce: z.string().regex(/^[0-9a-f]{32}$/),
  spendCapAtomic: atomic,
  spendPeriod: z.enum(["hour", "day", "week", "month"]),
  expiry: z.number().int().positive(),
  x402BudgetAtomic: atomic,
  x402SpentAtomic: atomic,
  grantTxHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/).optional(),
  createdAt: z.string().max(40),
  paused: z.boolean(),
});


type Out = { ok: true; restored: boolean } | { ok: false; status: number; error: string; code?: string };

/**
 * Put back automatic conversion's record from the browser's copy after this
 * server instance lost it. Nothing is taken on trust: the key is re-derived
 * from the nonce, and it must be on the wallet on Celo with exactly the spend
 * limit claimed and not expired.
 */
export async function restoreSessionRecord(wallet: Address, d: z.infer<typeof localSessionSchema>): Promise<Out> {
  const a = { wallet };
  const json = (x: { error: string; code?: string } | Record<string, unknown>, o?: { status: number }) => (o ? ({ ok: false, status: o.status, ...(x as { error: string; code?: string }) } as Out) : ({ ok: true, restored: false } as Out));
    const existing = await sessions.current(a.wallet);
    if (existing && existing.status === "active") return { ok: true, restored: false };
    const identity = sessionIdentity(a.wallet, d.keyNonce);
    const keyHash = keyHashForSessionOrKey(identity.publicKey);
    const record = {
      id: d.id,
      wallet: a.wallet,
      keyNonce: d.keyNonce,
      sessionAddress: identity.address,
      sessionPublicKey: identity.publicKey,
      keyHash,
      keyId: keyIdForSessionOrKey(identity.publicKey),
      permissions: buildPermissions(BigInt(d.spendCapAtomic), d.spendPeriod),
      expiry: d.expiry,
      x402BudgetAtomic: d.x402BudgetAtomic,
      x402SpentAtomic: d.x402SpentAtomic,
      spendCapAtomic: d.spendCapAtomic,
      spendPeriod: d.spendPeriod,
      status: "active" as const,
      grantTxHash: d.grantTxHash as `0x${string}` | undefined,
      createdAt: d.createdAt,
      paused: d.paused,
    };
    const chain = await sessionOnChain(record);
    if (!chain.readable) return json({ error: "We couldn't reach the Celo network. Please try again in a moment." }, { status: 503 });
    if (!chain.present) return json({ error: "This permission is no longer in your wallet, so there is nothing to restore.", code: "not_on_chain" }, { status: 409 });
    const limit = await onChainSpendLimit(a.wallet, keyHash, d.spendPeriod);
    if (limit === null || limit.toString() !== d.spendCapAtomic) return json({ error: "The limit saved in your wallet doesn't match this copy, so it wasn't restored.", code: "limit_mismatch" }, { status: 409 });
    const now = new Date().toISOString();
    const expiry = chain.expiry && chain.expiry > 0 ? Math.min(chain.expiry, d.expiry) : d.expiry;
    if (expiry <= Math.floor(Date.now() / 1000)) return json({ error: "This permission has expired.", code: "expired" }, { status: 409 });
    await sessions.put({ ...record, expiry, activatedAt: now, lastVerifiedAt: now });
    await sessions.setCurrent(a.wallet, d.id);
    await sessions.pushHistory(a.wallet, d.id);
    await audit.log({ wallet: a.wallet, actor: "user", action: "session_restored", detail: `${d.id} keyHash ${keyHash} (verified on-chain)` });
    return { ok: true, restored: true };
}
