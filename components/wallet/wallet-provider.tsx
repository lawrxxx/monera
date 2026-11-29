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
  create: () => Promise<void>;
  recover: () => Promise<void>;
  signIn: () => Promise<void>;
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
    setView((await res.json()) as WalletView);
    setStatus("ready");
  }, []);

  useEffect(() => {
    (async () => {
      const { loadStoredWallet } = await import("@/lib/altana/browser");
      const s = loadStoredWallet();
      setStored(s);
      const res = await fetch("/api/wallet", { cache: "no-store" });
      if (res.ok) {
        setView((await res.json()) as WalletView);
        setStatus("ready");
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
      setError(/NotAllowedError|cancel|abort/i.test(msg) ? "Confirmation was cancelled. Nothing was changed." : msg);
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
      create: () =>
        run(async () => {
          const b = await import("@/lib/altana/browser");
          const w = await b.createPasskeyWallet();
          setStored(w);
          await b.signIn(w);
          await refresh();
        }),
      recover: () =>
        run(async () => {
          const b = await import("@/lib/altana/browser");
          const w = await b.recoverPasskeyWallet();
          setStored(w);
          await b.signIn(w);
          await refresh();
        }),
      signIn: () =>
        run(async () => {
          if (!stored) throw new Error("No wallet on this device. Open an existing wallet instead.");
          const b = await import("@/lib/altana/browser");
          await b.signIn(stored);
          await refresh();
        }),
      signOut: () =>
        run(async () => {
          await fetch("/api/auth/logout", { method: "POST" });
          setView(null);
          setStatus(stored ? "locked" : "none");
        }),
    }),
    [status, stored, view, error, busy, refresh, run],
  );
  return <WalletCtx.Provider value={value}>{children}</WalletCtx.Provider>;
}

export function useWallet(): Ctx {
  const c = useContext(WalletCtx);
  if (!c) throw new Error("useWallet outside WalletProvider");
  return c;
}

export type { Address };
