import type { ConversionStatus, TxKind, TxStatus } from "@/types/transaction";

type Tone = "live" | "warn" | "danger" | "neutral";

export const CONVERSION_LABEL: Record<ConversionStatus, { label: string; tone: Tone }> = {
  evaluating: { label: "Checking", tone: "neutral" },
  waiting: { label: "Waiting for conversion", tone: "warn" },
  quoted: { label: "Rate confirmed", tone: "neutral" },
  approving: { label: "In progress", tone: "neutral" },
  swapping: { label: "In progress", tone: "neutral" },
  pending_confirmation: { label: "Waiting for confirmation", tone: "warn" },
  settled: { label: "Conversion completed", tone: "live" },
  failed: { label: "Conversion failed", tone: "danger" },
  rejected: { label: "Not converted", tone: "danger" },
};

export const TX_KIND_LABEL: Record<TxKind, string> = {
  incoming: "Payment received",
  incoming_local: "Local currency received",
  approval: "Allowed exchange to use USDT",
  approval_reset: "Reset USDT permission",
  swap: "Conversion",
  x402_payment: "Safety check payment",
  session_grant: "Automatic conversion turned on",
  session_revoke: "Automatic conversion stopped",
  enforcement_test: "Safety test",
  outgoing: "Money sent",
};

export const TX_STATUS_LABEL: Record<TxStatus, { label: string; tone: Tone }> = {
  pending: { label: "Pending", tone: "warn" },
  confirmed: { label: "Confirmed", tone: "live" },
  failed: { label: "Failed", tone: "danger" },
  rejected: { label: "Refused", tone: "neutral" },
};
