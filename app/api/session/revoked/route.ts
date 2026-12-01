import { rememberSession } from "@/lib/store/state-cookie";
import { rateLimit } from "@/lib/security/ratelimit";
import { z } from "zod";
import { requireWallet } from "@/lib/security/auth";
import { sessionOnChain } from "@/lib/altana/server";
import { activity, audit, sessions, transactions, newId } from "@/lib/store/repo";
import { json, parseJson, serverError } from "@/lib/validation/http";

const body = z.object({ sessionId: z.string(), transactionHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/).optional() });

/** After the browser sent the revoke, confirm against the account contract that the key is gone. */
export async function POST(req: Request) {
  const limited = await rateLimit(req, "session-revoked", 20, 60);
  if (limited) return limited;
  const a = await requireWallet();
  if ("response" in a) return a.response;
  const p = await parseJson(req, body);
  if ("response" in p) return p.response;
  try {
    const r = await sessions.get(p.data.sessionId);
    if (!r || r.wallet.toLowerCase() !== a.wallet.toLowerCase()) return json({ error: "Unknown session." }, { status: 404 });
    const chain = await sessionOnChain(r);
    if (!chain.readable) return json({ error: "We couldn't reach the Celo network. Please try again." }, { status: 503 });
    if (chain.present) return json({ error: "The stop hasn't reached the network yet. This can take a few seconds." }, { status: 409 });
    await rememberSession(a.wallet, null);
    await sessions.put({ ...r, status: "revoked", revokeTxHash: (p.data.transactionHash as `0x${string}`) ?? r.revokeTxHash, revokedAt: new Date().toISOString(), lastVerifiedAt: new Date().toISOString() });
    await transactions.put({ id: newId("tx"), wallet: r.wallet, kind: "session_revoke", status: "confirmed", hash: p.data.transactionHash as `0x${string}` | undefined, simulated: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    await activity.log({ wallet: r.wallet, kind: "session_revoked", title: "Automatic conversion stopped", detail: "Confirmed on Celo: monera no longer has access to your wallet. Conversions already sent before this could still complete. Your wallet keeps receiving payments.", txHash: p.data.transactionHash, simulated: false });
    await audit.log({ wallet: r.wallet, actor: "user", action: "session_revoked", detail: r.id });
    return json({ ok: true, status: "revoked" });
  } catch (e) {
    return serverError(e, "Could not verify the revoke.");
  }
}
