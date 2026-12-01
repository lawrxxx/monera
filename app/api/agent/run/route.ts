import { rateLimit } from "@/lib/security/ratelimit";
import { requireWallet } from "@/lib/security/auth";
import { runAgent } from "@/lib/agent/run";
import { localSessionSchema, restoreSessionRecord } from "@/lib/agent/restore";
import { prefsSchema } from "@/lib/validation/prefs";
import { preferences, sessions } from "@/lib/store/repo";
import { json, serverError } from "@/lib/validation/http";
import { rememberPrefs, rememberSession } from "@/lib/store/state-cookie";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * trigger "manual" = the user pressed convert; "auto" = the open dashboard's periodic check.
 *
 * Storage may not be shared between server instances, so the browser sends its
 * own copy of the user's saved settings and of the permission's public record
 * with every run. They're used only when this instance has none, and the
 * permission is accepted only after it is verified on Celo (restoreSessionRecord).
 * Everything happens in this one request, so it doesn't matter which instance answers.
 */
export async function POST(req: Request) {
  const limited = await rateLimit(req, "agent-run", 8, 60);
  if (limited) return limited;
  const a = await requireWallet();
  if ("response" in a) return a.response;
  const body = (await req.json().catch(() => ({}))) as { trigger?: string; prefs?: unknown; session?: unknown };
  const trigger = body.trigger === "auto" ? "auto" : "manual";
  try {
    if (body.prefs && !(await preferences.find(a.wallet))) {
      const p = prefsSchema.safeParse(body.prefs);
      if (p.success) await preferences.put({ wallet: a.wallet, ...p.data, updatedAt: new Date().toISOString() });
    }
    if (body.session) {
      const cur = await sessions.current(a.wallet);
      if (!cur || cur.status !== "active") {
        const s = localSessionSchema.safeParse(body.session);
        if (s.success) await restoreSessionRecord(a.wallet, s.data);
      }
    }
    const [saved, cur] = await Promise.all([preferences.find(a.wallet), sessions.current(a.wallet)]);
    if (saved) await rememberPrefs(a.wallet, saved);
    if (cur?.status === "active") await rememberSession(a.wallet, cur);
    return json(await runAgent(a.wallet, trigger));
  } catch (e) {
    return serverError(e, "The agent run failed. Check activity for what happened before the error.");
  }
}
