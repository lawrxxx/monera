import type { Address } from "viem";

export type DecisionAction =
  | "convert"
  | "convert_partial"
  | "wait"
  | "retry_later"
  | "stop"
  | "skip";

export type ActivityKind =
  | "funds_received"
  | "funds_sent"
  | "send_failed"
  | "balance_updated"
  | "quote_requested"
  | "quote_accepted"
  | "quote_rejected"
  | "no_quote"
  | "order_split"
  | "x402_payment"
  | "x402_refused"
  | "approval_sent"
  | "conversion_executed"
  | "conversion_failed"
  | "session_granted"
  | "session_revoked"
  | "session_paused"
  | "session_resumed"
  | "agent_stopped"
  | "enforcement_rejected"
  | "decision";

export interface ActivityEvent {
  id: string;
  wallet: Address;
  kind: ActivityKind;
  title: string;
  detail: string;
  txHash?: string;
  simulated: boolean;
  at: string;
  data?: Record<string, string | number | boolean | null>;
}

export interface AuditEvent {
  id: string;
  wallet: Address;
  actor: "user" | "agent" | "system";
  action: string;
  detail: string;
  at: string;
}
