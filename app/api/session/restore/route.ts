import { rememberSession } from "@/lib/store/state-cookie";
import { rateLimit } from "@/lib/security/ratelimit";
import { requireWallet } from "@/lib/security/auth";
import { localSessionSchema, restoreSessionRecord } from "@/lib/agent/restore";
import { json, parseJson, serverError } from "@/lib/validation/http";
import { sessions } from "@/lib/store/repo";

/** Put back automatic conversion's record from the browser's copy; verified on Celo (see restoreSessionRecord). */
export async function POST(req: Request) {
  const limited = await rateLimit(req, "session-restore", 10, 60);
  if (limited) return limited;
  const a = await requireWallet();
  if ("response" in a) return a.response;
  const p = await parseJson(req, localSessionSchema);
  if ("response" in p) return p.response;
  try {
    const out = await restoreSessionRecord(a.wallet, p.data);
    if (!out.ok) return json({ error: out.error, code: out.code }, { status: out.status });
    const cur = await sessions.current(a.wallet);
    if (cur) await rememberSession(a.wallet, cur);
    return json({ ok: true, status: "active", restored: out.restored });
  } catch (e) {
    return serverError(e, "Could not restore automatic conversion.");
  }
}
