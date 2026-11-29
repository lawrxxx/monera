import { z } from "zod";
import { rateLimit } from "@/lib/security/ratelimit";
import { requireWallet } from "@/lib/security/auth";
import { getCorridor } from "@/lib/corridors/registry";
import { confirmManual } from "@/lib/conversion/manual";
import { tasks } from "@/lib/store/repo";
import { json, parseJson, serverError } from "@/lib/validation/http";

export const maxDuration = 90;
const body = z.object({ taskId: z.string(), txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/) });

export async function POST(req: Request) {
  const limited = await rateLimit(req, "convert-confirm", 20, 60);
  if (limited) return limited;
  const a = await requireWallet();
  if ("response" in a) return a.response;
  const p = await parseJson(req, body);
  if ("response" in p) return p.response;
  try {
    const t = await tasks.get(p.data.taskId);
    const c = t ? getCorridor(t.corridorId) : undefined;
    if (!t || !c) return json({ error: "Unknown conversion." }, { status: 404 });
    return json(await confirmManual(a.wallet, p.data.taskId, p.data.txHash as `0x${string}`, c));
  } catch (e) {
    return serverError(e, "We couldn't confirm the conversion yet. Check Activity in a minute.");
  }
}
