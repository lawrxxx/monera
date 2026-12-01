import { rateLimit } from "@/lib/security/ratelimit";
import { z } from "zod";
import { requireWallet } from "@/lib/security/auth";
import { audit, preferences } from "@/lib/store/repo";
import { getCorridor } from "@/lib/corridors/registry";
import { json, parseJson, serverError } from "@/lib/validation/http";

const decimal = z.string().regex(/^\d{1,9}(\.\d{1,6})?$/, "a positive amount");
const body = z.object({
  corridorId: z.string().refine((id) => Boolean(getCorridor(id)), "unknown corridor"),
  rateFloor: z.union([z.literal(""), z.string().regex(/^\d{1,12}(\.\d{1,8})?$/)]),
  autoConvert: z.boolean(),
  minConvertAmount: decimal,
  maxConvertAmount: decimal,
  allowPartial: z.boolean(),
  keepAmount: decimal.optional(),
  notifyEmail: z.boolean(),
}).refine((b) => Number(b.minConvertAmount) <= Number(b.maxConvertAmount), { message: "minimum must not exceed maximum", path: ["minConvertAmount"] })
  .refine((b) => Number(b.minConvertAmount) >= 1, { message: "Textile's minimum is 1 USD₮", path: ["minConvertAmount"] });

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
    await audit.log({ wallet: a.wallet, actor: "user", action: "preferences_updated", detail: JSON.stringify(p.data) });
    return json(await preferences.get(a.wallet));
  } catch (e) {
    return serverError(e);
  }
}
