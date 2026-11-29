import { z } from "zod";
import { randomBytes } from "node:crypto";
import { requireWallet } from "@/lib/security/auth";
import { sessionIdentity } from "@/lib/altana/server";
import { buildPermissions, AGENT_ALLOWED_TARGETS } from "@/lib/altana/permissions";
import { toAtomic } from "@/lib/textile/rate";
import { USDT_CELO, USDT_DECIMALS } from "@/lib/config/chain";
import { audit, newId, sessions } from "@/lib/store/repo";
import { json, parseJson, serverError } from "@/lib/validation/http";

const body = z.object({
  spendCap: z.string().regex(/^\d{1,7}(\.\d{1,6})?$/),
  period: z.enum(["hour", "day", "week", "month"]),
  durationHours: z.number().int().min(1).max(24 * 90),
  x402Budget: z.string().regex(/^\d{1,4}(\.\d{1,6})?$/),
});

/**
 * Step 1 of activation. The server derives a fresh session key for this
 * wallet (only its public half leaves the server), records a pending session
 * and returns the exact permissions for the user to sign with their passkey.
 */
export async function POST(req: Request) {
  const a = await requireWallet();
  if ("response" in a) return a.response;
  const p = await parseJson(req, body);
  if ("response" in p) return p.response;
  try {
    const current = await sessions.current(a.wallet);
    if (current && current.status === "active") return json({ error: "An agent session is already active. Revoke it before granting a new one." }, { status: 409 });
    const cap = toAtomic(p.data.spendCap, USDT_DECIMALS);
    const x402 = toAtomic(p.data.x402Budget, USDT_DECIMALS);
    if (cap < 1_000_000n) return json({ error: "Spend cap must be at least 1 USD₮ (Textile's minimum order)." }, { status: 400 });
    if (x402 > cap) return json({ error: "The x402 budget cannot exceed the spend cap." }, { status: 400 });
    const keyNonce = randomBytes(16).toString("hex");
    const id = newId("ss");
    const identity = sessionIdentity(a.wallet, keyNonce);
    const expiry = Math.floor(Date.now() / 1000) + p.data.durationHours * 3600;
    const permissions = buildPermissions(cap, p.data.period);
    await sessions.put({
      id,
      wallet: a.wallet,
      keyNonce,
      sessionAddress: identity.address,
      sessionPublicKey: identity.publicKey,
      permissions,
      expiry,
      x402BudgetAtomic: x402.toString(),
      x402SpentAtomic: "0",
      spendCapAtomic: cap.toString(),
      spendPeriod: p.data.period,
      status: "pending",
      createdAt: new Date().toISOString(),
      paused: false,
    });
    await audit.log({ wallet: a.wallet, actor: "user", action: "session_prepared", detail: `${id} cap ${cap} per ${p.data.period}, expiry ${expiry}` });
    return json({ sessionId: id, sessionAddress: identity.address, sessionPublicKey: identity.publicKey, permissions, expiry, feeToken: USDT_CELO, x402Tokens: [USDT_CELO], targets: AGENT_ALLOWED_TARGETS });
  } catch (e) {
    return serverError(e, "Could not prepare the agent session.");
  }
}
