import { rateLimit } from "@/lib/security/ratelimit";
import { z } from "zod";
import { keyHashForSessionOrKey, keyIdForSessionOrKey } from "@altananetwork/sdk";
import { requireWallet } from "@/lib/security/auth";
import { onChainSpendLimit, sessionIdentity, sessionOnChain } from "@/lib/altana/server";
import { buildPermissions } from "@/lib/altana/permissions";
import { audit, sessions } from "@/lib/store/repo";
import { json, parseJson, serverError } from "@/lib/validation/http";

const atomic = z.string().regex(/^\d{1,30}$/);
const body = z.object({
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

/**
 * Put back automatic conversion's record after the server lost it (storage
 * reset), using the browser's copy. Nothing is taken on trust: the key is
 * re-derived on the server from the nonce, and it must still be on the
 * wallet's account on Celo with exactly the spend limit claimed. The browser
 * copy holds no secret (the key needs AGENT_MASTER_SECRET).
 */
export async function POST(req: Request) {
  const limited = await rateLimit(req, "session-restore", 10, 60);
  if (limited) return limited;
  const a = await requireWallet();
  if ("response" in a) return a.response;
  const p = await parseJson(req, body);
  if ("response" in p) return p.response;
  try {
    const existing = await sessions.current(a.wallet);
    if (existing && existing.status === "active") return json({ ok: true, status: "active", restored: false });
    const d = p.data;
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
    return json({ ok: true, status: "active", restored: true });
  } catch (e) {
    return serverError(e, "Could not restore automatic conversion.");
  }
}
