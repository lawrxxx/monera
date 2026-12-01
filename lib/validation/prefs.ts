import { z } from "zod";
import { getCorridor } from "@/lib/corridors/registry";

const decimal = z.string().regex(/^\d{1,9}(\.\d{1,6})?$/, "a positive amount");
/** The conversion settings a user may save. Shared by the settings API and the agent run (which may carry the browser's copy). */
export const prefsSchema = z.object({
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

