import type { SessionView } from "@/components/wallet/types";

export function agentStatus(s: SessionView | null): { key: "none" | "active" | "paused" | "revoked" | "expired" | "pending"; label: string; tone: "live" | "warn" | "danger" | "neutral"; detail: string } {
  if (!s) return { key: "none", label: "Not active", tone: "neutral", detail: "The agent has no permissions. Your funds stay in USD₮ until you convert or activate it." };
  const now = Math.floor(Date.now() / 1000);
  if (s.status === "revoked") return { key: "revoked", label: "Revoked", tone: "danger", detail: "Its permission was revoked on-chain. It can no longer act." };
  if (s.status === "expired" || (s.status === "active" && s.expiry <= now)) return { key: "expired", label: "Expired", tone: "warn", detail: "Its permission expired. Grant a new one to continue." };
  if (s.status !== "active") return { key: "pending", label: "Not active", tone: "neutral", detail: "A permission was prepared but not confirmed on-chain." };
  if (s.paused) return { key: "paused", label: "Paused", tone: "warn", detail: "You paused it. The on-chain permission still exists until you revoke it." };
  const hrs = Math.round((s.expiry - now) / 3600);
  return { key: "active", label: "Active", tone: "live", detail: `Converts new USD₮ within your limits. Permission ends in ${hrs >= 48 ? `${Math.round(hrs / 24)} days` : `${hrs} hours`}.` };
}
