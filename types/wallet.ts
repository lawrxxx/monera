import type { Address, Hex } from "viem";

/** Public half of the user's passkey wallet. No private key ever reaches the server. */
export interface WalletRecord {
  address: Address;
  /** P-256 public key of the passkey (the wallet's admin key). */
  passkeyPublicKey: Hex;
  credentialId: string;
  rpId: string;
  createdAt: string;
}

export interface ReceivingPreferences {
  wallet: Address;
  corridorId: string;
  /** Minimum acceptable local units per 1 USD₮ (decimal string). Empty means "no floor". */
  rateFloor: string;
  autoConvert: boolean;
  /** USD₮, decimal string. */
  minConvertAmount: string;
  maxConvertAmount: string;
  allowPartial: boolean;
  /** USD₮ that automatic conversion always leaves in the wallet (fees included). Absent = 0. */
  keepAmount?: string;
  notifyEmail: boolean;
  updatedAt: string;
}
