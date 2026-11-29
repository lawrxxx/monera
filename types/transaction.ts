import type { Address, Hex } from "viem";

export type TxKind = "incoming" | "incoming_local" | "approval" | "approval_reset" | "swap" | "x402_payment" | "session_grant" | "session_revoke" | "enforcement_test" | "outgoing";
export type TxStatus = "pending" | "confirmed" | "failed" | "rejected";

export interface TransactionRecord {
  id: string;
  wallet: Address;
  kind: TxKind;
  status: TxStatus;
  hash?: Hex;
  callsId?: Hex;
  token?: Address;
  amountAtomic?: string;
  counterparty?: Address;
  note?: string;
  simulated: boolean;
  createdAt: string;
  updatedAt: string;
}

export type ConversionStatus =
  | "evaluating"
  | "waiting"
  | "quoted"
  | "approving"
  | "swapping"
  | "pending_confirmation"
  | "settled"
  | "failed"
  | "rejected";

export interface ConversionTask {
  id: string;
  wallet: Address;
  corridorId: string;
  sellToken: Address;
  buyToken: Address;
  sellAtomic: string;
  status: ConversionStatus;
  rfqId?: string;
  /** Stored server-side only; authorises cancel/submit/status for this RFQ. */
  claimToken?: string;
  quote?: {
    sellAmount: string;
    buyAmount: string;
    feeAmount: string;
    takerPays: string;
    expiresAt: string;
    orderDeadline: string;
    reactor: Address;
    spender?: Address;
    rate: number;
  };
  approvalTx?: Hex;
  swapTx?: Hex;
  receivedAtomic?: string;
  attempts: number;
  error?: string;
  simulated: boolean;
  createdAt: string;
  updatedAt: string;
}
