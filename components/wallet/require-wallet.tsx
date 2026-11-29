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
      <h1 className="text-2xl font-semibold tracking-[-0.02em] text-petrol">No wallet on this device yet</h1>
      <p className="mt-2 text-sm text-ink-muted">Create a wallet to start receiving money, or open the one you already have.</p>
      <div className="mt-6">
        <Button asChild><Link href="/start">Get started</Link></Button>
      </div>
    </div>
  );
}
