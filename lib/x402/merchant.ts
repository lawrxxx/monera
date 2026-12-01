import "server-only";
import { createX402Merchant, CELO_FACILITATOR_URL, USDT_CELO as USDT_CELO_TOKEN } from "@altananetwork/x402-server";
import { generatePrivateKey, privateKeyToAccount, nonceManager } from "viem/accounts";
import { celo } from "viem/chains";
import { isAddress, type Address, type Hex } from "viem";
import { CELO_RPC_URL } from "@/lib/config/chain";
import { appUrl, X402_PRICE_ATOMIC } from "@/lib/config/app";

export const SERVICE_PATH = "/api/services/verify";

/**
 * The API key for Celo's hosted x402 facilitator (https://x402.celo.org),
 * read from whichever of these names is set in the deployment.
 */
const FACILITATOR_KEY_VARS = ["X402_FACILITATOR_API_KEY", "CELO_X402_API_KEY", "X402_API_KEY", "CELO_FACILITATOR_API_KEY"] as const;
export function facilitatorApiKey(): string | undefined {
  for (const v of FACILITATOR_KEY_VARS) if (process.env[v]) return process.env[v];
  return undefined;
}

/** Where payments go. Every monera user pays this one address; the buyer refuses any other. */
export function merchantPayTo(): Address | null {
  const v = process.env.MERCHANT_PAY_TO;
  return v && isAddress(v) ? (v as Address) : null;
}

export function merchantConfigured(): { ok: boolean; missing: string[] } {
  const missing: string[] = [];
  if (!facilitatorApiKey()) missing.push("X402_FACILITATOR_API_KEY");
  if (!merchantPayTo()) missing.push("MERCHANT_PAY_TO");
  return { ok: missing.length === 0, missing };
}

let merchant: ReturnType<typeof createX402Merchant> | null = null;

/**
 * monera's x402 seller, one for all users. Built on @altananetwork/x402-server:
 * payments are verified here (ERC-1271-aware, so an Altana smart wallet's
 * session key passes) and settled by Celo's hosted facilitator, which
 * broadcasts and pays the gas. Funds move straight from the payer to
 * MERCHANT_PAY_TO; nothing is held by monera or the facilitator.
 *
 * Only one rail is offered: EIP-3009 on USD₮, the rail Celo's facilitator
 * settles for USD₮. No Permit2 rail, so no payment ever needs a Permit2
 * allowance.
 *
 * The library requires a local settler account as a fallback for rails not
 * sent to the facilitator. There are none, so an unfunded throwaway key is
 * used unless MERCHANT_SETTLER_KEY is set; it never holds funds or sends.
 */
export function x402Merchant() {
  const cfg = merchantConfigured();
  if (!cfg.ok) throw new Error(`x402 service not configured: missing ${cfg.missing.join(", ")}`);
  if (merchant) return merchant;
  const settler = privateKeyToAccount((process.env.MERCHANT_SETTLER_KEY as Hex | undefined) ?? generatePrivateKey(), { nonceManager });
  merchant = createX402Merchant({
    chainId: 42220,
    payTo: merchantPayTo()!,
    price: X402_PRICE_ATOMIC,
    minPrice: X402_PRICE_ATOMIC,
    maxPrice: X402_PRICE_ATOMIC,
    rails: [{ rail: "eip3009", token: USDT_CELO_TOKEN }],
    facilitatorService: { url: CELO_FACILITATOR_URL, apiKey: facilitatorApiKey(), rails: ["eip3009"] },
    resource: { url: `${appUrl()}${SERVICE_PATH}`, description: "monera pre-trade verification: on-chain checks of a Textile settlement before conversion", mimeType: "application/json" },
    description: "monera pre-trade verification",
    facilitator: settler,
    rpcUrl: CELO_RPC_URL,
    chain: celo,
  });
  return merchant;
}
