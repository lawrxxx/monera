import { rateLimit } from "@/lib/security/ratelimit";
import { CORRIDORS } from "@/lib/corridors/registry";
import { corridorAvailability } from "@/lib/corridors/live";
import { json, serverError } from "@/lib/validation/http";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const limited = await rateLimit(req, "corridors", 30, 60);
  if (limited) return limited;
  try {
    const fresh = new URL(req.url).searchParams.get("fresh") === "1";
    const availability = await corridorAvailability({ fresh });
    return json({ corridors: CORRIDORS.filter((c) => c.enabled), availability });
  } catch (e) {
    return serverError(e, "Could not check corridors.");
  }
}
