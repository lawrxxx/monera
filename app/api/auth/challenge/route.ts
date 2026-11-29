import { rateLimit } from "@/lib/security/ratelimit";
import { issueChallenge } from "@/lib/security/auth";
import { json, serverError } from "@/lib/validation/http";

export async function POST(req: Request) {
  const limited = await rateLimit(req, "auth-challenge", 20, 60);
  if (limited) return limited;
  try {
    return json({ challenge: await issueChallenge() });
  } catch (e) {
    return serverError(e);
  }
}
