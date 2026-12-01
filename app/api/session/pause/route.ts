import { rememberSession } from "@/lib/store/state-cookie";
import { rateLimit } from "@/lib/security/ratelimit";
import { z } from "zod";
import { requireWallet } from "@/lib/security/auth";
import { activity, audit, sessions } from "@/lib/store/repo";
import { json, parseJson, serverError } from "@/lib/validation/http";

const body = z.object({ paused: z.boolean() });

/** Pause is an off-chain stop for monera's agent. Revocation is the on-chain one. */
export async function POST(req: Request) {
  const limited = await rateLimit(req, "session-pause", 10, 60);
  if (limited) return limited;
  const a = await requireWallet();
  if ("response" in a) return a.response;
  const p = await parseJson(req, body);
  if ("response" in p) return p.response;
  try {
    const r = await sessions.current(a.wallet);
    if (!r) return json({ error: "Automatic conversion is not turned on.", code: "session_missing" }, { status: 404 });
    if (r.status !== "active") return json({ error: r.status === "revoked" ? "Automatic conversion was stopped, so there's nothing to pause." : r.status === "expired" ? "Automatic conversion has expired." : "Automatic conversion is not turned on.", code: "not_active" }, { status: 409 });
    await sessions.put({ ...r, paused: p.data.paused });
    await rememberSession(a.wallet, { ...r, paused: p.data.paused });
    await activity.log({ wallet: a.wallet, kind: p.data.paused ? "session_paused" : "session_resumed", title: p.data.paused ? "Automatic conversion paused" : "Automatic conversion resumed", detail: p.data.paused ? "monera won't convert until you resume. Your wallet still gives monera limited access; use Stop to remove it completely." : "monera may convert again within your limits.", simulated: false });
    await audit.log({ wallet: a.wallet, actor: "user", action: p.data.paused ? "pause" : "resume", detail: r.id });
    return json({ ok: true, paused: p.data.paused });
  } catch (e) {
    return serverError(e);
  }
}
