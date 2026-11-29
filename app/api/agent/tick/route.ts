import { timingSafeEqual } from "node:crypto";
import type { Address } from "viem";
import { runAgent, scanIncoming } from "@/lib/agent/run";
import { sessions, wallets } from "@/lib/store/repo";
import { json, serverError } from "@/lib/validation/http";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

function authorised(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

/** Vercel Cron entry point. Runs every wallet with an active, unpaused session. */
export async function GET(req: Request) {
  if (!authorised(req)) return json({ error: "unauthorised" }, { status: 401 });
  try {
    const all = (await wallets.all()) as Address[];
    const results: Record<string, string> = {};
    for (const w of all) {
      await scanIncoming(w).catch(() => 0);
      const s = await sessions.current(w);
      if (!s || s.status !== "active" || s.paused) continue;
      const r = await runAgent(w, "auto");
      results[w] = `${r.outcome}: ${r.reason}`;
    }
    return json({ ran: Object.keys(results).length, results });
  } catch (e) {
    return serverError(e);
  }
}
