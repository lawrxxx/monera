import type { SessionView } from "@/components/wallet/types";

export type AutoKey = "off" | "on" | "paused" | "expired" | "attention";

/** Plain-English status of automatic conversion, from the session as verified on Celo. */
export function agentStatus(s: SessionView | null): { key: AutoKey; label: string; tone: "live" | "warn" | "danger" | "neutral"; detail: string } {
  const off = { key: "off" as const, label: "Turned off", tone: "neutral" as const, detail: "Your money stays in USDT until you choose to convert or turn on automatic conversion." };
  if (!s || s.status === "revoked" || s.status === "pending") return off;
  const now = Math.floor(Date.now() / 1000);
  if (s.status === "expired" || (s.status === "active" && s.expiry <= now)) return { key: "expired", label: "Expired", tone: "warn", detail: "Automatic conversion has expired. Turn it on again to continue." };
  if (s.status === "failed") return { key: "attention", label: "Needs attention", tone: "danger", detail: "Your wallet's limits don't match what you reviewed. Stop automatic conversion and set it up again." };
  if (s.status === "active" && s.onChainPresent === null) return { key: "attention", label: "Checking", tone: "warn", detail: "We couldn't confirm your settings with the Celo network just now. monera waits until it can." };
  if (s.paused) return { key: "paused", label: "Paused", tone: "warn", detail: "You paused automatic conversion. Nothing will be converted until you resume it." };
  const hrs = Math.max(1, Math.round((s.expiry - now) / 3600));
  return { key: "on", label: "Turned on", tone: "live", detail: `monera converts new USDT when your rules are met. It stays on for ${hrs >= 48 ? `${Math.round(hrs / 24)} more days` : `${hrs} more hours`}.` };
}
