import "server-only";
import { kv } from "@/lib/store/kv";

/**
 * Fixed-window rate limit per client IP (and per wallet when known). Fails
 * open only on storage errors, so an outage of the limiter never locks users
 * out of reading their own money; state-changing routes stay protected by
 * wallet auth and the per-wallet lock either way.
 */
export async function rateLimit(req: Request, bucket: string, limit: number, windowSeconds: number, wallet?: string): Promise<Response | null> {
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
  const id = wallet ? `w:${wallet.toLowerCase()}` : `ip:${ip}`;
  const window = Math.floor(Date.now() / 1000 / windowSeconds);
  try {
    const n = await kv().incr(`rl:${bucket}:${id}:${window}`, windowSeconds + 5);
    if (n > limit) {
      return Response.json({ error: "Too many requests. Please wait a moment and try again." }, { status: 429, headers: { "retry-after": String(windowSeconds) } });
    }
  } catch {
    /* limiter unavailable: fail open */
  }
  return null;
}
