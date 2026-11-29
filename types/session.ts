import type { Address, Hex } from "viem";

export type SessionStatus = "pending" | "active" | "revoked" | "expired" | "failed";

export interface SerializedPermissions {
  calls: ({ to: Address; signature?: string } | { signature: string })[];
  spend: { token: Address; limit: string; period: "minute" | "hour" | "day" | "week" | "month" | "year" }[];
}

export interface AgentSessionRecord {
  id: string;
  wallet: Address;
  /** Derivation nonce: the session key is HKDF(AGENT_MASTER_SECRET, wallet, nonce). The key itself is never stored. */
  keyNonce: string;
  sessionAddress: Address;
  sessionPublicKey: Hex;
  keyHash?: Hex;
  keyId?: Hex;
  permissions: SerializedPermissions;
  expiry: number;
  /** USD₮ atomic. Separate, app-enforced budget for x402 payments. */
  x402BudgetAtomic: string;
  x402SpentAtomic: string;
  spendCapAtomic: string;
  spendPeriod: SerializedPermissions["spend"][number]["period"];
  status: SessionStatus;
  grantTxHash?: Hex;
  revokeTxHash?: Hex;
  createdAt: string;
  activatedAt?: string;
  revokedAt?: string;
  lastVerifiedAt?: string;
  paused: boolean;
}
