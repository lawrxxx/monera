import { rateLimit } from "@/lib/security/ratelimit";
import { requireWallet } from "@/lib/security/auth";
import { runAgent } from "@/lib/agent/run";
import { json, serverError } from "@/lib/validation/http";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/** trigger "manual" = the user pressed convert; "auto" = the open dashboard's periodic check (respects auto-convert). */
export async function POST(req: Request) {
  const limited = await rateLimit(req, "agent-run", 8, 60);
  if (limited) return limited;
  const a = await requireWallet();
  if ("response" in a) return a.response;
  const body = (await req.json().catch(() => ({}))) as { trigger?: string };
  const trigger = body.trigger === "auto" ? "auto" : "manual";
  try {
    const out = await runAgent(a.wallet, trigger);
    // 409 + code lets the browser put back the record this instance lost, then retry once.
    return json(out, out.code ? { status: 409 } : undefined);
  } catch (e) {
    return serverError(e, "The agent run failed. Check activity for what happened before the error.");
  }
}
