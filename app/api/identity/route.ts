import { z } from "zod";
import { CELO, erc8004AgentCount, erc8004Registry, getErc8004Agent, agentPageUrl } from "@altananetwork/sdk";
import { requireWallet } from "@/lib/security/auth";
import { rateLimit } from "@/lib/security/ratelimit";
import { CELO_CHAIN_ID } from "@/lib/config/chain";
import { json, serverError } from "@/lib/validation/http";

export const dynamic = "force-dynamic";

/**
 * ERC-8004 identity of the signed-in wallet (monera's agent wallet), read from
 * Celo's Identity Registry. ?agentId=N also checks that agent N is owned by
 * this wallet. Read-only.
 */
export async function GET(req: Request) {
  const limited = await rateLimit(req, "identity", 30, 60);
  if (limited) return limited;
  const a = await requireWallet();
  if ("response" in a) return a.response;
  try {
    const registry = erc8004Registry(CELO_CHAIN_ID);
    const count = await erc8004AgentCount(CELO, a.wallet);
    const idParam = new URL(req.url).searchParams.get("agentId");
    let agent: { agentId: string; owner: string; ownedByWallet: boolean; agentUri: string; page: string | null } | null = null;
    if (idParam && z.string().regex(/^\d{1,30}$/).safeParse(idParam).success) {
      const r = await getErc8004Agent(CELO, BigInt(idParam)).catch(() => null);
      if (r) agent = { agentId: idParam, owner: r.owner, ownedByWallet: r.owner.toLowerCase() === a.wallet.toLowerCase(), agentUri: r.agentUri.length > 300 ? `${r.agentUri.slice(0, 300)}…` : r.agentUri, page: agentPageUrl(CELO_CHAIN_ID, idParam) ?? null };
    }
    return json({ wallet: a.wallet, chainId: CELO_CHAIN_ID, registry, count: count.toString(), agent });
  } catch (e) {
    return serverError(e, "Couldn't read the identity registry.");
  }
}
