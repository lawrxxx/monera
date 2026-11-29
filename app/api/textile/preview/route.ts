import { rateLimit } from "@/lib/security/ratelimit";
import { z } from "zod";
import { getCorridor } from "@/lib/corridors/registry";
import { preview, TextileError } from "@/lib/textile/client";
import { effectiveRate, toAtomic } from "@/lib/textile/rate";
import { json, parseJson, serverError } from "@/lib/validation/http";

const body = z.object({ corridorId: z.string(), amount: z.string().regex(/^\d{1,7}(\.\d{1,6})?$/) });

/** Indicative price from Textile. Nothing is reserved or signed. */
export async function POST(req: Request) {
  const limited = await rateLimit(req, "preview", 40, 60);
  if (limited) return limited;
  const p = await parseJson(req, body);
  if ("response" in p) return p.response;
  const c = getCorridor(p.data.corridorId);
  if (!c) return json({ error: "This currency isn't supported." }, { status: 400 });
  try {
    const sell = toAtomic(p.data.amount, c.sourceDecimals);
    if (sell < 1_000_000n) return json({ error: "The smallest conversion is 1 USDT." }, { status: 400 });
    const q = await preview({ chainId: c.chainId, sellToken: c.sourceToken, buyToken: c.tokenAddress, sellAmount: sell });
    const rate = q.status === "preview" && q.takerPays && q.buyAmount ? effectiveRate({ takerPays: q.takerPays, buyAmount: q.buyAmount, sellDecimals: c.sourceDecimals, buyDecimals: c.tokenDecimals }) : null;
    return json({ corridorId: c.id, ...q, rate, tokenDecimals: c.tokenDecimals, source: "textile_preview", at: new Date().toISOString() });
  } catch (e) {
    if (e instanceof TextileError) {
      console.error("[monera] preview", e.message);
      return json(
        { error: e.transient ? "The exchange isn't responding right now. Your funds are safe. Try again in a moment." : "The exchange couldn't price this conversion right now. Your funds are safe. Try again later.", code: e.transient ? "exchange_unreachable" : "exchange_refused" },
        { status: e.transient ? 503 : 502 },
      );
    }
    return serverError(e, "We can't get an exchange rate right now. Try again later.");
  }
}
