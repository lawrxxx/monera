import { rememberSession } from "@/lib/store/state-cookie";
import { rateLimit } from "@/lib/security/ratelimit";
import { z } from "zod";
import { keyHashForSessionOrKey, keyIdForSessionOrKey } from "@altananetwork/sdk";
import { requireWallet } from "@/lib/security/auth";
import { onChainSpendLimit, sessionOnChain } from "@/lib/altana/server";
import { receiptStatus } from "@/lib/blockchain/client";
import { activity, audit, sessions, transactions, newId } from "@/lib/store/repo";
import { json, parseJson, serverError } from "@/lib/validation/http";

const body = z.object({ sessionId: z.string(), transactionHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/).optional() });

/**
 * Step 2: after the user signed the grant in the browser, confirm it on-chain.
 * The server computes the key hash itself and asks the wallet's account
 * contract; nothing the browser claims is taken on trust.
 */
export async function POST(req: Request) {
  const limited = await rateLimit(req, "session-activate", 20, 60);
  if (limited) return limited;
  const a = await requireWallet();
  if ("response" in a) return a.response;
  const p = await parseJson(req, body);
  if ("response" in p) return p.response;
  try {
    const r = await sessions.get(p.data.sessionId);
    if (!r || r.wallet.toLowerCase() !== a.wallet.toLowerCase()) return json({ error: "Unknown session." }, { status: 404 });
    if (r.status === "active") return json({ ok: true, status: "active" });
    const keyHash = keyHashForSessionOrKey(r.sessionPublicKey);
    const keyId = keyIdForSessionOrKey(r.sessionPublicKey);
    const candidate = { ...r, keyHash, keyId };
    const chain = await sessionOnChain(candidate);
    if (!chain.readable) return json({ error: "We couldn't reach the Celo network. Please try again in a moment." }, { status: 503 });
    if (!chain.present) return json({ error: "Your approval hasn't reached the network yet. This can take a few seconds." }, { status: 409 });
    const limit = await onChainSpendLimit(r.wallet, keyHash, r.spendPeriod);
    if (limit !== null && limit.toString() !== r.spendCapAtomic) {
      await sessions.put({ ...candidate, status: "failed" });
      return json({ error: `The limit saved in your wallet (${limit}) is different from what you reviewed (${r.spendCapAtomic}). Please stop automatic conversion and set it up again.` }, { status: 409 });
    }
    const txStatus = p.data.transactionHash ? await receiptStatus(p.data.transactionHash as `0x${string}`) : "pending";
    const active = { ...candidate, status: "active" as const, grantTxHash: p.data.transactionHash as `0x${string}` | undefined, activatedAt: new Date().toISOString(), lastVerifiedAt: new Date().toISOString(), expiry: chain.expiry && chain.expiry > 0 ? Math.min(chain.expiry, r.expiry) : r.expiry };
    await sessions.put(active);
    await rememberSession(r.wallet, active);
    await sessions.setCurrent(r.wallet, r.id);
    await sessions.pushHistory(r.wallet, r.id);
    await transactions.put({ id: newId("tx"), wallet: r.wallet, kind: "session_grant", status: txStatus === "confirmed" ? "confirmed" : txStatus === "failed" ? "failed" : "pending", hash: active.grantTxHash, simulated: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    await activity.log({ wallet: r.wallet, kind: "session_granted", title: "Automatic conversion turned on", detail: `Confirmed on Celo. monera can convert up to ${(Number(r.spendCapAtomic) / 1e6).toFixed(2)} USDT per ${r.spendPeriod}, until ${new Date(active.expiry * 1000).toUTCString()}.`, txHash: active.grantTxHash, simulated: false });
    await audit.log({ wallet: r.wallet, actor: "user", action: "session_granted", detail: `${r.id} keyHash ${keyHash}` });
    return json({ ok: true, status: "active", keyHash });
  } catch (e) {
    return serverError(e, "Could not verify the grant.");
  }
}
