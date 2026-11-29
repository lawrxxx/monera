import type { Address } from "viem";
import { CORRIDORS } from "@/lib/corridors/registry";
import { CELO_CHAIN_ID, CELO_NETWORK_NAME, TEXTILE_CELO, USDT_CELO, USDT_DECIMALS } from "@/lib/config/chain";

/**
 * Stablecoins monera lets you send: USD₮ and the local stablecoins in the
 * corridor registry. Every address is from an official source and its symbol
 * and decimals were read on-chain (see the registry). Celo only.
 */
export interface SendableToken {
  address: Address;
  symbol: string;
  name: string;
  decimals: number;
  chainId: number;
  network: string;
}

export const SEND_NETWORK = { chainId: CELO_CHAIN_ID, name: CELO_NETWORK_NAME } as const;

export const SENDABLE_TOKENS: SendableToken[] = [
  { address: USDT_CELO, symbol: "USDT", name: "Tether US dollar", decimals: USDT_DECIMALS, chainId: CELO_CHAIN_ID, network: CELO_NETWORK_NAME },
  ...CORRIDORS.filter((c) => c.enabled && c.verification === "verified_official" && c.chainId === CELO_CHAIN_ID).map((c) => ({
    address: c.tokenAddress,
    symbol: c.tokenSymbol,
    name: `${c.currencyName} stablecoin`,
    decimals: c.tokenDecimals,
    chainId: c.chainId,
    network: c.networkName,
  })),
];

export function sendableToken(address: string): SendableToken | undefined {
  return SENDABLE_TOKENS.find((t) => t.address.toLowerCase() === address.toLowerCase());
}

/** Contracts that are not anyone's wallet. Money sent to them is usually lost. */
export const NOT_A_WALLET: Address[] = [
  ...SENDABLE_TOKENS.map((t) => t.address),
  TEXTILE_CELO.limitOrderReactor,
  TEXTILE_CELO.vaultOrderExecutor,
  TEXTILE_CELO.sellFirstFeeController,
  TEXTILE_CELO.permit2,
];
