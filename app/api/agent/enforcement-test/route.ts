import { rateLimit } from "@/lib/security/ratelimit";
import { requireWallet } from "@/lib/security/auth";
import { enforcementTest } from "@/lib/agent/run";
import { activity, newId, sessions, transactions, withWalletLock } from "@/lib/store/repo";
import { json, serverError } from "@/lib/validation/http";

export const maxDuration = 120;

export async function POST(req: Request) {
  const limited = await rateLimit(req, "enforcement", 4, 60);
  if (limited) return limited;
  const a = await requireWallet();
  if ("response" in a) return a.response;
  try {
    const r = await sessions.current(a.wallet);
    if (!r || (r.status !== "active" && r.status !== "revoked")) return json({ error: "Turn on automatic conversion first." }, { status: 409 });
    const out = await withWalletLock(a.wallet, 120, () => enforcementTest(r));
    if (out === "locked") return json({ error: "monera is busy. Try again in a moment." }, { status: 409 });
    await transactions.put({ id: newId("tx"), wallet: a.wallet, kind: "enforcement_test", status: out.rejected ? "rejected" : "confirmed", hash: out.hash, note: out.detail, simulated: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    await activity.log({ wallet: a.wallet, kind: "enforcement_rejected", title: out.rejected ? "Safety test passed: blocked action refused" : "Safety test FAILED: action was not refused", detail: `${out.mode === "after_revoke" ? "After revocation, the agent tried USD₮.approve — a call its old permission allowed" : "The agent tried cNGN.approve — a contract outside its allowlist"} — with monera's own checks bypassed. ${out.detail}`, txHash: out.hash, simulated: false });
    return json(out);
  } catch (e) {
    return serverError(e);
  }
}
