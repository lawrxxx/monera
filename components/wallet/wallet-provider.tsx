"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Address } from "viem";
import type { StoredWallet } from "@/lib/altana/browser";
import type { WalletView } from "./types";

type Status = "loading" | "none" | "locked" | "ready";

interface Ctx {
  status: Status;
  stored: StoredWallet | null;
  view: WalletView | null;
  error: string | null;
  refresh: () => Promise<void>;
  /** Creates a NEW wallet. Pass confirmedAdditional when this device already has one. */
  create: (opts?: { confirmedAdditional?: boolean }) => Promise<void>;
  known: StoredWallet[];
  recover: () => Promise<void>;
  signIn: () => Promise<void>;
  /** Sign in to a specific wallet this device already knows. */
  signInAs: (w: StoredWallet) => Promise<void>;
  signOut: () => Promise<void>;
  busy: boolean;
}

const WalletCtx = createContext<Ctx | null>(null);

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [stored, setStored] = useState<StoredWallet | null>(null);
  const [view, setView] = useState<WalletView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [known, setKnown] = useState<StoredWallet[]>([]);

  const refresh = useCallback(async () => {
    const res = await fetch("/api/wallet", { cache: "no-store" });
    if (res.status === 401) {
      setView(null);
      setStatus((s) => (s === "none" ? "none" : "locked"));
      return;
    }
    if (!res.ok) {
      setError("We couldn't load your wallet right now. Please refresh the page.");
      return;
    }
    const v = (await res.json()) as WalletView;
    setView(v);
    setStatus("ready");
    if (await restoreLocal(v, setStored, setKnown)) {
      const again = await fetch("/api/wallet", { cache: "no-store" });
      if (again.ok) setView((await again.json()) as WalletView);
    }
  }, []);

  useEffect(() => {
    (async () => {
      const { loadStoredWallet, knownWallets } = await import("@/lib/altana/browser");
      const s = loadStoredWallet();
      setStored(s);
      setKnown(knownWallets());
      const res = await fetch("/api/wallet", { cache: "no-store" });
      if (res.ok) {
        const v = (await res.json()) as WalletView;
        setView(v);
        setStatus("ready");
        if (await restoreLocal(v, setStored, setKnown)) {
          const again = await fetch("/api/wallet", { cache: "no-store" });
          if (again.ok) setView((await again.json()) as WalletView);
        }
      } else setStatus(s ? "locked" : "none");
    })().catch(() => setStatus("none"));
  }, []);

  const run = useCallback(async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(/NotAllowedError|cancel|abort|Failed to request credential/i.test(msg) ? "Confirmation was cancelled. Nothing was changed." : msg);
    } finally {
      setBusy(false);
    }
  }, []);

  const value = useMemo<Ctx>(
    () => ({
      status,
      stored,
      view,
      error,
      busy,
      refresh,
      known,
      create: (opts) =>
        run(async () => {
          const b = await import("@/lib/altana/browser");
          const w = await b.createPasskeyWallet(opts);
          setStored(w);
          setKnown(b.knownWallets());
          await b.signIn(w);
          await refresh();
        }),
      recover: () =>
        run(async () => {
          const b = await import("@/lib/altana/browser");
          const w = await b.recoverPasskeyWallet(); // also signs in: one passkey confirmation
          setStored(w);
          setKnown(b.knownWallets());
          await refresh();
        }),
      signIn: () =>
        run(async () => {
          const b = await import("@/lib/altana/browser");
          if (!stored) {
            // Nothing saved in this browser: find the wallet from the passkey. Never creates one.
            const w = await b.recoverPasskeyWallet();
            setStored(w);
          } else await b.signIn(stored);
          setKnown(b.knownWallets());
          await refresh();
        }),
      signInAs: (w) =>
        run(async () => {
          const b = await import("@/lib/altana/browser");
          await b.signIn(w);
          setStored(w);
          setKnown(b.knownWallets());
          await refresh();
        }),
      signOut: () =>
        run(async () => {
          await fetch("/api/auth/logout", { method: "POST" });
          setView(null);
          setStatus(stored ? "locked" : "none");
        }),
    }),
    [status, stored, view, error, busy, refresh, run, known],
  );
  return <WalletCtx.Provider value={value}>{children}</WalletCtx.Provider>;
}

/**
 * The server says which wallet this browser is signed in to. If this
 * browser's saved copy is missing or points at another wallet (storage
 * cleared, or a different wallet opened elsewhere), re-save it from the
 * server's verified association record so signing keeps working.
 */
async function restoreLocal(v: WalletView, setStored: (w: StoredWallet | null) => void, setKnown: (w: StoredWallet[]) => void): Promise<boolean> {
  const lp = await import("@/lib/prefs/local");
  let prefsRestored = false;
  if (v.prefsStored) lp.saveLocalPrefs(v.prefs);
  else {
    // The server has no saved preferences for this wallet (first visit, or its storage was reset). Put back this browser's copy.
    const local = lp.loadLocalPrefs(v.wallet);
    if (local) {
      const r = await fetch("/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(lp.prefsBody(local)) }).catch(() => null);
      prefsRestored = Boolean(r?.ok);
    }
  }
  // Automatic conversion's permission: keep a browser copy while it's on; offer it back if the server lost its record.
  const s = v.session;
  if (s && s.status === "active") {
    lp.saveLocalSession(v.wallet, { id: s.id, keyNonce: s.keyNonce, spendCapAtomic: s.spendCapAtomic, spendPeriod: s.spendPeriod, expiry: s.expiry, x402BudgetAtomic: s.x402BudgetAtomic, x402SpentAtomic: s.x402SpentAtomic, grantTxHash: s.grantTxHash ?? undefined, createdAt: s.createdAt, paused: s.paused });
  } else if (s && (s.status === "revoked" || s.status === "expired")) {
    lp.saveLocalSession(v.wallet, null);
  } else if (!s) {
    const local = lp.loadLocalSession(v.wallet);
    if (local && local.expiry > Date.now() / 1000) {
      const r = await fetch("/api/session/restore", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(local) }).catch(() => null);
      if (r?.ok) prefsRestored = true;
      else if (r && r.status === 409) lp.saveLocalSession(v.wallet, null); // the chain says it's gone or different
    }
  }
  const rec = (v as { record?: { address: Address; passkeyPublicKey: `0x${string}`; credentialId: string; rpId: string } | null }).record;
  if (!rec) return prefsRestored;
  const b = await import("@/lib/altana/browser");
  const cur = b.loadStoredWallet();
  if (cur && cur.address.toLowerCase() === rec.address.toLowerCase()) return prefsRestored;
  const w = b.restoreFromRecord(rec);
  if (w) {
    setStored(w);
    setKnown(b.knownWallets());
  }
  return prefsRestored;
}

export function useWallet(): Ctx {
  const c = useContext(WalletCtx);
  if (!c) throw new Error("useWallet outside WalletProvider");
  return c;
}

export type { Address };
