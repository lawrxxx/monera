import { rememberPrefs } from "@/lib/store/state-cookie";
import { rateLimit } from "@/lib/security/ratelimit";
import { requireWallet } from "@/lib/security/auth";
import { audit, preferences } from "@/lib/store/repo";
import { prefsSchema as body } from "@/lib/validation/prefs";
import { json, parseJson, serverError } from "@/lib/validation/http";

export async function GET() {
  const a = await requireWallet();
  if ("response" in a) return a.response;
  return json(await preferences.get(a.wallet));
}

export async function PUT(req: Request) {
  const limited = await rateLimit(req, "settings", 20, 60);
  if (limited) return limited;
  const a = await requireWallet();
  if ("response" in a) return a.response;
  const p = await parseJson(req, body);
  if ("response" in p) return p.response;
  try {
    await preferences.put({ wallet: a.wallet, ...p.data, updatedAt: new Date().toISOString() });
    await rememberPrefs(a.wallet, await preferences.get(a.wallet));
    await audit.log({ wallet: a.wallet, actor: "user", action: "preferences_updated", detail: JSON.stringify(p.data) });
    return json(await preferences.get(a.wallet));
  } catch (e) {
    return serverError(e);
  }
}
