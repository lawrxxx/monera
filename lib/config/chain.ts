import type { Address } from "viem";

/**
 * Network constants. Every address here is from an official source, recorded
 * in docs/INTEGRATION_STATUS.md:
 *  - Textile address book: https://fx-docs.textilecredit.com/protocol/address-book.html
 *  - textile-protocol/textile-contracts-v3 addresses/addresses.celo.json
 *  - @altananetwork/sdk CELO config + @altananetwork/x402-server USDT_CELO
 */
export const CELO_CHAIN_ID = 42220 as const;
export const CELO_NETWORK_NAME = "Celo";
export const CELO_EXPLORER = "https://celoscan.io";

/** Tether USD₮ on Celo — the 6-decimal contract with EIP-3009 (pays x402, accepted by the Altana relay for fees, Textile's quote asset). */
export const USDT_CELO: Address = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e";
export const USDT_DECIMALS = 6;

export const TEXTILE_CELO = {
  limitOrderReactor: "0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3" as Address,
  sellFirstFeeController: "0x356f4FBe18893997D2F893AE8860eD6060b4521d" as Address,
  vaultOrderExecutor: "0x01b006d5c687bde182aa36F542f1f014144742e2" as Address,
  permit2: "0x000000000022D473030F116dDEE9F6B43aC78BA3" as Address,
  feeBps: 2,
} as const;

export const TEXTILE_API_URL = process.env.TEXTILE_API_URL ?? "https://api.textilecredit.com/v2";
export const TEXTILE_RATES_URL = "https://api.textilecredit.com";

export const CELO_RPC_URL = process.env.CELO_RPC_URL ?? "https://forno.celo.org";

export function txUrl(hash: string): string {
  return `${CELO_EXPLORER}/tx/${hash}`;
}
export function addressUrl(address: string): string {
  return `${CELO_EXPLORER}/address/${address}`;
}
