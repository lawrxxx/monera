import { z } from "zod";
import { rateLimit } from "@/lib/security/ratelimit";
import { requireWallet } from "@/lib/security/auth";
import { getCorridor } from "@/lib/corridors/registry";
import { prepareManual } from "@/lib/conversion/manual";
import { toAtomic } from "@/lib/textile/rate";
import { withWalletLock } from "@/lib/store/repo";
import { json, parseJson, serverError } from "@/lib/validation/http";

export const maxDuration = 90;
const hex = (n?: number) => z.string().regex(n ? new RegExp(`^0x[0-9a-fA-F]{${n}}$`) : /^0x[0-9a-fA-F]+$/);
const body = z.object({
  corridorId: z.string(),
  amount: z.string().regex(/^\d{1,7}(\.\d{1,6})?$/),
  /** Textile TakerControl proof signed by the user's passkey (wallet ERC-1271 signature). Textile verifies it. */
  takerProof: z.object({ nonce: hex(64), issuedAt: z.number().int().positive(), signature: hex().refine((s) => s.length <= 4000) }).optional(),
});

export async function POST(req: Request) {
  const limited = await rateLimit(req, "convert-prepare", 10, 60);
  if (limited) return limited;
  const a = await requireWallet();
  if ("response" in a) return a.response;
  const p = await parseJson(req, body);
  if ("response" in p) return p.response;
  const c = getCorridor(p.data.corridorId);
  if (!c) return json({ error: "This currency isn't supported." }, { status: 400 });
  try {
    const out = await withWalletLock(a.wallet, 90, () => prepareManual(a.wallet, c, toAtomic(p.data.amount, 6), p.data.takerProof as never));
    if (out === "locked") return json({ error: "monera is already working on a conversion for this wallet. Please wait a moment." }, { status: 409 });
    if (!out.ok) return json({ error: out.error, code: out.code, challenge: out.challenge }, { status: out.status });
    return json(out);
  } catch (e) {
    return serverError(e, "We couldn't prepare the conversion. Nothing was sent.");
  }
}
