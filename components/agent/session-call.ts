"use client";
import { loadLocalSession, saveLocalSession } from "@/lib/prefs/local";

/**
 * Call an automatic-conversion endpoint. If the server answers that it has
 * no record of the permission (its storage isn't durable), put the record
 * back from this browser's public copy first — the server re-verifies it on
 * Celo before accepting it — then try once more. This keeps the page, pause
 * and the safety check on the same status instead of contradicting each other.
 */
export async function sessionCall(wallet: string, url: string, init: RequestInit): Promise<Response> {
  const first = await fetch(url, init);
  if (first.status !== 404 && first.status !== 409) return first;
  const j = (await first.clone().json().catch(() => ({}))) as { code?: string };
  if (j.code !== "session_missing") return first;
  const local = loadLocalSession(wallet);
  if (!local) return first;
  const r = await fetch("/api/session/restore", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(local) }).catch(() => null);
  if (!r?.ok) return first;
  return fetch(url, init);
}

/** Keep the browser copy's pause flag in step right away, so a restore can never undo a pause. */
export function rememberPaused(wallet: string, paused: boolean) {
  const local = loadLocalSession(wallet);
  if (local) saveLocalSession(wallet, { ...local, paused });
}
