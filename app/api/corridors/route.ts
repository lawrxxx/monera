import { CORRIDORS } from "@/lib/corridors/registry";
import { corridorAvailability } from "@/lib/corridors/live";
import { json, serverError } from "@/lib/validation/http";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const fresh = new URL(req.url).searchParams.get("fresh") === "1";
    const availability = await corridorAvailability({ fresh });
    return json({ corridors: CORRIDORS.filter((c) => c.enabled), availability });
  } catch (e) {
    return serverError(e, "Could not check corridors.");
  }
}
