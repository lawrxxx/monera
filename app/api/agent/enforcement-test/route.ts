import { rateLimit } from "@/lib/security/ratelimit";
import { requireWallet } from "@/lib/security/auth";
import { readRestrictions } from "@/lib/altana/verify";
import { activity, sessions } from "@/lib/store/repo";
import { json, serverError } from "@/lib/validation/http";

/**
 * Safety check: ask the wallet contract itself, with read-only calls, what
 * monera's session key may do. Nothing is signed or sent and no fee is paid.
 * Works whether automatic conversion is on, paused, expired or stopped.
 */
export async function POST(req: Request) {
  const limited = await rateLimit(req, "enforcement", 6, 60);
  if (limited) return limited;
  const a = await requireWallet();
  if ("response" in a) return a.response;
  try {
    const r = await sessions.current(a.wallet);
    if (!r || !r.keyHash) return json({ error: "There's no automatic-conversion access to check on this wallet.", code: "session_missing" }, { status: 409 });
    const report = await readRestrictions(r);
    if (report.verdict !== "unreadable" && new URL(req.url).searchParams.get("log") === "1") {
      await activity.log({ wallet: a.wallet, kind: "enforcement_rejected", title: report.verdict === "verified" ? "Safety check passed" : report.verdict === "revoked" ? "Safety check: monera's access is removed" : "Safety check found a problem", detail: report.checks.map((c) => `${c.result === "pass" ? "✓" : c.result === "fail" ? "✗" : "?"} ${c.label}`).join(" · ") + " (read from your wallet on Celo; nothing was sent)", simulated: false });
    }
    return json(report);
  } catch (e) {
    return serverError(e);
  }
}
