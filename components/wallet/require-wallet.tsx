"use client";
import Link from "next/link";
import { KeyRound } from "lucide-react";
import { useWallet } from "./wallet-provider";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/shared/notice";
import type { WalletView } from "./types";

export function RequireWallet({ children }: { children: (v: WalletView) => React.ReactNode }) {
  const { status, view, signIn, recover, busy, error, stored } = useWallet();
  if (status === "loading") return <div className="py-16 text-center text-sm text-ink-muted" role="status">Loading your wallet…</div>;
  if (status === "ready" && view) return <>{children(view)}</>;
  if (status === "locked")
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <KeyRound className="mx-auto size-6 text-petrol" />
        <h1 className="mt-4 text-2xl font-semibold tracking-[-0.02em] text-petrol">Welcome back</h1>
        <p className="mt-2 text-sm text-ink-muted">Confirm it&apos;s you with Face ID, your fingerprint or your device PIN{stored ? ` to open wallet ${stored.address.slice(0, 6)}…${stored.address.slice(-4)}` : ""}. This doesn&apos;t move any money.</p>
        <div className="mt-6 flex justify-center gap-3">
          <Button onClick={signIn} disabled={busy}>{busy ? "Waiting for confirmation…" : "Continue"}</Button>
          <Button variant="outline" onClick={recover} disabled={busy}>Use a different wallet</Button>
        </div>
        {error && <Notice tone="danger" className="mt-6 text-left">{error}</Notice>}
      </div>
    );
  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <h1 className="text-2xl font-semibold tracking-[-0.02em] text-petrol">Open your wallet</h1>
      <p className="mt-2 text-sm text-ink-muted">This browser doesn&apos;t have your wallet saved. Confirm with your device login to open the wallet you already have. This never creates a new wallet.</p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Button onClick={recover} disabled={busy}>{busy ? "Waiting for confirmation…" : "Open my wallet"}</Button>
        <Button variant="outline" asChild><Link href="/start">New to monera?</Link></Button>
      </div>
      {error && <Notice tone="danger" className="mt-6 text-left">{error}</Notice>}
    </div>
  );
}
