import { z } from "zod";
import { getCorridor } from "@/lib/corridors/registry";
import { preview, TextileError } from "@/lib/textile/client";
import { effectiveRate, toAtomic } from "@/lib/textile/rate";
import { json, parseJson, serverError } from "@/lib/validation/http";

const body = z.object({ corridorId: z.string(), amount: z.string().regex(/^\d{1,7}(\.\d{1,6})?$/) });

/** Indicative price from Textile. Nothing is reserved or signed. */
export async function POST(req: Request) {
  const p = await parseJson(req, body);
  if ("response" in p) return p.response;
  const c = getCorridor(p.data.corridorId);
  if (!c) return json({ error: "Unsupported corridor." }, { status: 400 });
  try {
    const sell = toAtomic(p.data.amount, c.sourceDecimals);
    if (sell < 1_000_000n) return json({ error: "Textile's minimum is 1 USD₮." }, { status: 400 });
    const q = await preview({ chainId: c.chainId, sellToken: c.sourceToken, buyToken: c.tokenAddress, sellAmount: sell });
    const rate = q.status === "preview" && q.takerPays && q.buyAmount ? effectiveRate({ takerPays: q.takerPays, buyAmount: q.buyAmount, sellDecimals: c.sourceDecimals, buyDecimals: c.tokenDecimals }) : null;
    return json({ corridorId: c.id, ...q, rate, tokenDecimals: c.tokenDecimals, source: "textile_preview", at: new Date().toISOString() });
  } catch (e) {
    if (e instanceof TextileError) return json({ error: `Textile: ${e.code}${e.reason ? ` (${e.reason})` : ""}` }, { status: e.transient ? 503 : 400 });
    return serverError(e, "Could not get a preview from Textile.");
  }
}
