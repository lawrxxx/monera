import type { SessionView } from "@/components/wallet/types";

export type AutoKey = "off" | "on" | "paused" | "expired" | "attention" | "stopped";

/**
 * Plain-English status of automatic conversion. Shows the server's single
 * `automation` state (the same gate the conversion engine uses), so the page,
 * the safety check and the engine always agree.
 */
export function agentStatus(s: SessionView | null): { key: AutoKey; label: string; tone: "live" | "warn" | "danger" | "neutral"; detail: string } {
  const a = s?.automation;
  if (!s || !a || s.status === "pending") return { key: "off", label: "Off", tone: "neutral", detail: "Your money stays in USDT until you convert it or turn on automatic conversion." };
  switch (a.state) {
    case "active": {
      const hrs = Math.max(1, Math.round((s.expiry - Date.now() / 1000) / 3600));
      return { key: "on", label: "On", tone: "live", detail: `${a.reason} Ends in ${hrs >= 48 ? `${Math.round(hrs / 24)} days` : `${hrs} hours`}.` };
    }
    case "paused": return { key: "paused", label: "Paused", tone: "warn", detail: "Nothing will be converted until you resume. Your settings and monera's limited access are kept." };
    case "expired": return { key: "expired", label: "Expired", tone: "warn", detail: "monera's access has ended. Turn it on again to continue." };
    case "stopped": return { key: "stopped", label: "Stopped", tone: "neutral", detail: "monera's access to your wallet was removed. Turn it on again any time." };
    case "checking": return { key: "attention", label: "Checking", tone: "warn", detail: "We couldn't confirm your wallet's rules with the Celo network just now. monera won't convert until it can." };
    default: return { key: a.state === "off" ? "off" : "attention", label: a.state === "off" ? "Off" : "Needs attention", tone: a.state === "off" ? "neutral" : "danger", detail: a.reason };
  }
}
