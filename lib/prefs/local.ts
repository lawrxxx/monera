"use client";
/**
 * Browser copy of non-sensitive settings (localStorage).
 *
 * - Conversion preferences: the server copy is what automatic conversion
 *   reads, so it stays authoritative. This copy lets the app put them back if
 *   the server lost them (e.g. non-durable storage) and shows them instantly.
 * - UI settings (e.g. the activity filter): browser-only.
 *
 * Nothing secret goes here.
 */
import type { ReceivingPreferences } from "@/types/wallet";

const prefsKey = (wallet: string) => `monera:prefs:v1:${wallet.toLowerCase()}`;
const uiKey = (name: string) => `monera:ui:v1:${name}`;

export function loadLocalPrefs(wallet: string): ReceivingPreferences | null {
  try {
    const raw = localStorage.getItem(prefsKey(wallet));
    const p = raw ? (JSON.parse(raw) as ReceivingPreferences) : null;
    return p && p.wallet?.toLowerCase() === wallet.toLowerCase() && typeof p.corridorId === "string" ? p : null;
  } catch {
    return null;
  }
}

export function saveLocalPrefs(p: ReceivingPreferences) {
  try {
    localStorage.setItem(prefsKey(p.wallet), JSON.stringify(p));
  } catch {
    /* storage unavailable: the server copy still applies */
  }
}

export function loadUi<T>(name: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(uiKey(name));
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function saveUi(name: string, value: unknown) {
  try {
    localStorage.setItem(uiKey(name), JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

/** Fields the settings API accepts (it sets `wallet` and `updatedAt` itself). */
export function prefsBody(p: ReceivingPreferences) {
  const { corridorId, rateFloor, autoConvert, minConvertAmount, maxConvertAmount, allowPartial, notifyEmail, keepAmount } = p;
  return { corridorId, rateFloor, autoConvert, minConvertAmount, maxConvertAmount, allowPartial, notifyEmail, keepAmount: keepAmount ?? "0" };
}

/** Public parts of automatic conversion's permission, so the server can re-verify and restore it from Celo. */
export interface LocalSession {
  id: string;
  keyNonce: string;
  spendCapAtomic: string;
  spendPeriod: string;
  expiry: number;
  x402BudgetAtomic: string;
  x402SpentAtomic: string;
  grantTxHash?: string;
  createdAt: string;
  paused: boolean;
}
const sessionKey = (wallet: string) => `monera:session:v1:${wallet.toLowerCase()}`;

export function loadLocalSession(wallet: string): LocalSession | null {
  try {
    const raw = localStorage.getItem(sessionKey(wallet));
    return raw ? (JSON.parse(raw) as LocalSession) : null;
  } catch {
    return null;
  }
}
export function saveLocalSession(wallet: string, s: LocalSession | null) {
  try {
    if (s) localStorage.setItem(sessionKey(wallet), JSON.stringify(s));
    else localStorage.removeItem(sessionKey(wallet));
  } catch {
    /* ignore */
  }
}
