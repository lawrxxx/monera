import { issueChallenge } from "@/lib/security/auth";
import { json, serverError } from "@/lib/validation/http";

export async function POST() {
  try {
    return json({ challenge: await issueChallenge() });
  } catch (e) {
    return serverError(e);
  }
}
