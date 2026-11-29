import "server-only";
import { createX402Merchant, USDT_CELO as USDT_CELO_TOKEN } from "@altananetwork/x402-server";
import { privateKeyToAccount, nonceManager } from "viem/accounts";
import { celo } from "viem/chains";
import { isAddress, type Address, type Hex } from "viem";
import { CELO_RPC_URL } from "@/lib/config/chain";
import { appUrl, X402_PRICE_ATOMIC } from "@/lib/config/app";

export const SERVICE_PATH = "/api/services/verify";

export function merchantConfigured(): { ok: boolean; missing: string[] } {
  const missing: string[] = [];
  if (!process.env.MERCHANT_SETTLER_KEY) missing.push("MERCHANT_SETTLER_KEY");
  if (!process.env.MERCHANT_PAY_TO || !isAddress(process.env.MERCHANT_PAY_TO)) missing.push("MERCHANT_PAY_TO");
  return { ok: missing.length === 0, missing };
}

let merchant: ReturnType<typeof createX402Merchant> | null = null;

/**
 * monera's x402 seller. Built on @altananetwork/x402-server, settling on Celo
 * from the merchant's own settler key (gas only; funds move payer -> payTo
 * and the recipient is bound into the payer's signature).
 *  - permit2-exact on USD₮: how an Altana session key pays (ERC-1271, Permit2 as checker)
 *  - eip3009 on USD₮: for EOA buyers
 */
export function x402Merchant() {
  const cfg = merchantConfigured();
  if (!cfg.ok) throw new Error(`x402 service not configured: missing ${cfg.missing.join(", ")}`);
  if (merchant) return merchant;
  const settler = privateKeyToAccount(process.env.MERCHANT_SETTLER_KEY as Hex, { nonceManager });
  merchant = createX402Merchant({
    chainId: 42220,
    payTo: process.env.MERCHANT_PAY_TO as Address,
    price: X402_PRICE_ATOMIC,
    minPrice: X402_PRICE_ATOMIC,
    maxPrice: X402_PRICE_ATOMIC,
    rails: [
      { rail: "permit2-exact", token: USDT_CELO_TOKEN, spender: settler.address },
      { rail: "eip3009", token: USDT_CELO_TOKEN },
    ],
    resource: { url: `${appUrl()}${SERVICE_PATH}`, description: "monera pre-trade verification: on-chain checks of a Textile settlement before conversion", mimeType: "application/json" },
    description: "monera pre-trade verification",
    facilitator: settler,
    rpcUrl: CELO_RPC_URL,
    chain: celo,
  });
  return merchant;
}
