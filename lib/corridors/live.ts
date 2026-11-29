import "server-only";
import type { Corridor, CorridorAvailability } from "@/types/corridor";
import { CORRIDORS } from "./registry";
import { preview } from "@/lib/textile/client";
import { effectiveRate } from "@/lib/textile/rate";
import { erc20Decimals } from "@/lib/blockchain/client";
import { kv } from "@/lib/store/kv";

/** Probe size for indicative pricing: 10 USD₮ (Textile's firm minimum is $1 notional). */
const PROBE_ATOMIC = 10_000_000n;

/**
 * Live check of one corridor: Textile preview (indicative, nothing reserved)
 * plus on-chain decimals() compared against the registry. A corridor is shown
 * as available only when both succeed.
 */
export async function checkCorridor(c: Corridor): Promise<CorridorAvailability> {
  const checkedAt = new Date().toISOString();
  let decimalsOnChain: number | null = null;
  try {
    decimalsOnChain = await erc20Decimals(c.tokenAddress);
  } catch {
    /* RPC unreachable: leave null, status says why below */
  }
  const decimalsMatch = decimalsOnChain === null ? null : decimalsOnChain === c.tokenDecimals;
  try {
    const p = await preview({ chainId: c.chainId, sellToken: c.sourceToken, buyToken: c.tokenAddress, sellAmount: PROBE_ATOMIC });
    if (decimalsMatch === false) {
      return { corridorId: c.id, status: "unavailable", checkedAt, reason: `decimals mismatch: registry ${c.tokenDecimals}, chain ${decimalsOnChain}`, indicativeRate: null, availableSellAtomic: null, decimalsOnChain, decimalsMatch };
    }
    if (p.status === "no_quote") {
      const thin = p.reason === "no_valid_quote" && p.availableSellAmount !== undefined;
      return { corridorId: c.id, status: p.reason === "no_makers_online" ? "no_makers" : thin ? "thin" : "no_makers", checkedAt, reason: p.reason, indicativeRate: null, availableSellAtomic: p.availableSellAmount ?? null, decimalsOnChain, decimalsMatch };
    }
    const rate = p.takerPays && p.buyAmount ? effectiveRate({ takerPays: p.takerPays, buyAmount: p.buyAmount, sellDecimals: c.sourceDecimals, buyDecimals: c.tokenDecimals }) : null;
    return { corridorId: c.id, status: "live", checkedAt, indicativeRate: rate, availableSellAtomic: p.availableSellAmount ?? null, decimalsOnChain, decimalsMatch };
  } catch (e) {
    return { corridorId: c.id, status: "unknown", checkedAt, reason: e instanceof Error ? e.message.slice(0, 160) : "preview failed", indicativeRate: null, availableSellAtomic: null, decimalsOnChain, decimalsMatch };
  }
}

export async function corridorAvailability(opts: { fresh?: boolean } = {}): Promise<CorridorAvailability[]> {
  const cacheKey = "corridor-availability:v1";
  if (!opts.fresh) {
    const cached = await kv().get<CorridorAvailability[]>(cacheKey);
    if (cached) return cached;
  }
  const out = await Promise.all(CORRIDORS.filter((c) => c.enabled).map(checkCorridor));
  await kv().set(cacheKey, out, { ttlSeconds: 60 });
  return out;
}
