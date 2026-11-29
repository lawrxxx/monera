import { z } from "zod";
import { requireWallet } from "@/lib/security/auth";
import { activity, audit, sessions } from "@/lib/store/repo";
import { json, parseJson, serverError } from "@/lib/validation/http";

const body = z.object({ paused: z.boolean() });

/** Pause is an off-chain stop for monera's agent. Revocation is the on-chain one. */
export async function POST(req: Request) {
  const a = await requireWallet();
  if ("response" in a) return a.response;
  const p = await parseJson(req, body);
  if ("response" in p) return p.response;
  try {
    const r = await sessions.current(a.wallet);
    if (!r || r.status !== "active") return json({ error: "No active session." }, { status: 404 });
    await sessions.put({ ...r, paused: p.data.paused });
    await activity.log({ wallet: a.wallet, kind: p.data.paused ? "session_paused" : "session_resumed", title: p.data.paused ? "Agent paused" : "Agent resumed", detail: p.data.paused ? "monera will not convert until you resume. The on-chain permission is unchanged; revoke to remove it." : "The agent may convert again within its permissions.", simulated: false });
    await audit.log({ wallet: a.wallet, actor: "user", action: p.data.paused ? "pause" : "resume", detail: r.id });
    return json({ ok: true, paused: p.data.paused });
  } catch (e) {
    return serverError(e);
  }
}
