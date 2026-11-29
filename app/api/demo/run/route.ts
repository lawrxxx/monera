import { rateLimit } from "@/lib/security/ratelimit";
import { z } from "zod";
import { runSimulation } from "@/lib/agent/simulate";
import { json, parseJson } from "@/lib/validation/http";

const body = z.object({ rateFloor: z.number().positive().nullable(), marketRate: z.number().positive() });

export async function POST(req: Request) {
  const limited = await rateLimit(req, "demo", 10, 60);
  if (limited) return limited;
  const p = await parseJson(req, body);
  if ("response" in p) return p.response;
  return json({ simulated: true, events: runSimulation(p.data) });
}
