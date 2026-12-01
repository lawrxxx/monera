import { checkSession, type SessionView } from "./decide";

export type AutomationState = "off" | "active" | "paused" | "expired" | "stopped" | "checking" | "attention";

/**
 * The one source of truth for automatic conversion's status. The server
 * computes it from the stored record reconciled with Celo, using the same
 * gate the conversion engine uses (checkSession), so the page, the safety
 * check and the engine can never disagree. `canConvert` is what the engine
 * would do now; `hasAccess` is whether monera's key is on the wallet.
 */
export function automationState(s: SessionView, nowS: number): { state: AutomationState; canConvert: boolean; hasAccess: boolean; reason: string } {
  const gate = checkSession(s, nowS);
  const hasAccess = s.status === "active" && s.onChainPresent !== false && nowS < s.expiry;
  if (!gate) return { state: "active", canConvert: true, hasAccess: true, reason: "monera converts new USDT when your rule and limits are met." };
  switch (gate.code) {
    case "session_paused": return { state: "paused", canConvert: false, hasAccess, reason: gate.reason };
    case "session_expired": return { state: "expired", canConvert: false, hasAccess: false, reason: gate.reason };
    case "session_revoked": return { state: "stopped", canConvert: false, hasAccess: false, reason: gate.reason };
    case "session_unverifiable": return { state: "checking", canConvert: false, hasAccess, reason: gate.reason };
    default: return s.status === "failed" ? { state: "attention", canConvert: false, hasAccess: false, reason: "Your wallet's limits don't match what you reviewed. Stop automatic conversion and set it up again." } : { state: "off", canConvert: false, hasAccess: false, reason: gate.reason };
  }
}
