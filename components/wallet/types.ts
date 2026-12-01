import type { Address, Hex } from "viem";
import type { Corridor } from "@/types/corridor";
import type { ReceivingPreferences, WalletRecord } from "@/types/wallet";

export interface SessionView {
  id: string;
  keyNonce: string;
  createdAt: string;
  status: "pending" | "active" | "revoked" | "expired" | "failed";
  paused: boolean;
  expiry: number;
  spendCapAtomic: string;
  spendPeriod: string;
  x402BudgetAtomic: string;
  x402SpentAtomic: string;
  sessionAddress: Address;
  sessionPublicKey: Hex;
  keyHash: Hex | null;
  grantTxHash: Hex | null;
  revokeTxHash: Hex | null;
  onChainPresent: boolean | null;
  lastVerifiedAt: string | null;
  authority: { limit: string; spent: string; remaining: string; readable: boolean } | null;
  allowedTargets: { to: Address; signature?: string; label: string }[];
  automation: { state: "off" | "active" | "paused" | "expired" | "stopped" | "checking" | "attention"; canConvert: boolean; hasAccess: boolean; reason: string };
}

export interface WalletView {
  record: WalletRecord | null;
  wallet: Address;
  activation: { activated: boolean | null };
  prefs: ReceivingPreferences;
  prefsStored: boolean;
  corridor: Corridor | null;
  balances: { usdtAtomic: string | null; localAtomic: string | null; celoWei: string | null };
  session: SessionView | null;
  storage: { driver: "redis" | "file"; durable: boolean };
  services: { verification: boolean; textilePartnerKey: boolean; manualConversion: boolean; manualReason?: string | null };
}
