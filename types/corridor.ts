import type { Address } from "viem";

export type CorridorDirection = "usdt_to_local" | "both";
export type CorridorVerification = "verified_official" | "unverified";
export type LiveStatus = "live" | "no_makers" | "thin" | "unknown" | "unavailable";

export interface Corridor {
  id: string;
  country: string;
  countryCode: string;
  currencyName: string;
  currencyCode: string;
  tokenSymbol: string;
  tokenAddress: Address;
  tokenDecimals: number;
  networkName: string;
  chainId: number;
  sourceToken: Address;
  sourceSymbol: string;
  sourceDecimals: number;
  direction: CorridorDirection;
  settlementContract: Address;
  verification: CorridorVerification;
  verificationSource: string;
  verifiedAt: string;
  enabled: boolean;
}

export interface CorridorAvailability {
  corridorId: string;
  status: LiveStatus;
  checkedAt: string;
  reason?: string;
  /** Indicative local units per 1 USD₮, from a Textile preview. Never fabricated: null when Textile returned nothing. */
  indicativeRate: number | null;
  availableSellAtomic: string | null;
  decimalsOnChain: number | null;
  decimalsMatch: boolean | null;
}
