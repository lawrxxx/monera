import { z } from "zod";
import { rateLimit } from "@/lib/security/ratelimit";
import { requireWallet } from "@/lib/security/auth";
import { confirmManual } from "@/lib/conversion/manual";
import { json, parseJson, serverError } from "@/lib/validation/http";

export const maxDuration = 90;
const body = z.object({
  txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  taskId: z.string().max(64).optional(),
  // Returned to this wallet by /api/convert/prepare; used only to report the fill to Textile.
  rfqId: z.string().max(128).optional(),
  claimToken: z.string().max(256).optional(),
});

export async function POST(req: Request) {
  const limited = await rateLimit(req, "convert-confirm", 20, 60);
  if (limited) return limited;
  const a = await requireWallet();
  if ("response" in a) return a.response;
  const p = await parseJson(req, body);
  if ("response" in p) return p.response;
  try {
    // The Celo receipt decides; the task saved at quote time is optional (it may live on another server).
    return json(await confirmManual(a.wallet, p.data.txHash as `0x${string}`, { taskId: p.data.taskId, rfqId: p.data.rfqId, claimToken: p.data.claimToken }));
  } catch (e) {
    return serverError(e, "We couldn't confirm the conversion yet. Check Activity in a minute.");
  }
}
