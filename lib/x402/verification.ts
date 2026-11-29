import "server-only";
import { getAddress, isAddress, type Address } from "viem";
import { z } from "zod";
import { CORRIDORS } from "@/lib/corridors/registry";
import { TEXTILE_CELO, USDT_CELO } from "@/lib/config/chain";
import { erc20Decimals, hasCode } from "@/lib/blockchain/client";

/**
 * What monera's paid service actually checks. Every check is an on-chain read
 * or a comparison with Textile's published address book; nothing is inferred.
 */
export const verificationRequest = z.object({
  kind: z.literal("pre_trade"),
  wallet: z.string().refine(isAddress),
  sellToken: z.string().refine(isAddress),
  buyToken: z.string().refine(isAddress),
  reactor: z.string().refine(isAddress),
  spender: z.string().refine(isAddress).optional(),
});
export type VerificationRequest = z.infer<typeof verificationRequest>;

export interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

export async function runPreTradeVerification(r: VerificationRequest): Promise<{ verdict: "pass" | "fail"; checks: Check[] }> {
  const checks: Check[] = [];
  const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const corridor = CORRIDORS.find((c) => eq(c.tokenAddress, r.buyToken));
  checks.push({ name: "Destination token is a published Textile corridor", ok: Boolean(corridor), detail: corridor ? `${corridor.tokenSymbol} (${corridor.country})` : "token not in the Celo address book" });
  checks.push({ name: "Source token is Celo USD₮", ok: eq(r.sellToken, USDT_CELO), detail: getAddress(r.sellToken) });
  checks.push({ name: "Settlement contract is Textile's Celo LimitOrderReactor", ok: eq(r.reactor, TEXTILE_CELO.limitOrderReactor), detail: getAddress(r.reactor) });
  if (r.spender) {
    const ok = eq(r.spender, TEXTILE_CELO.limitOrderReactor) || eq(r.spender, TEXTILE_CELO.vaultOrderExecutor);
    checks.push({ name: "Approval spender is a Textile settlement contract", ok, detail: getAddress(r.spender) });
  }
  const [reactorCode, walletCode] = await Promise.all([hasCode(r.reactor as Address).catch(() => false), hasCode(r.wallet as Address).catch(() => false)]);
  checks.push({ name: "Reactor has deployed code", ok: reactorCode, detail: reactorCode ? "code present" : "no code at address" });
  checks.push({ name: "Taker is a deployed smart account", ok: walletCode, detail: walletCode ? "account code present (EIP-7702 delegation)" : "no code: wallet not yet active on Celo" });
  if (corridor) {
    const d = await erc20Decimals(corridor.tokenAddress).catch(() => null);
    checks.push({ name: "Destination decimals match the registry", ok: d === corridor.tokenDecimals, detail: d === null ? "unreadable" : `${d} on-chain, ${corridor.tokenDecimals} registered` });
  }
  return { verdict: checks.every((c) => c.ok) ? "pass" : "fail", checks };
}
