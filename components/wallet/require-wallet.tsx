"use client";
import Link from "next/link";
import { KeyRound } from "lucide-react";
import { useWallet } from "./wallet-provider";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/shared/notice";
import type { WalletView } from "./types";

export function RequireWallet({ children }: { children: (v: WalletView) => React.ReactNode }) {
  const { status, view, signIn, recover, busy, error, stored } = useWallet();
  if (status === "loading") return <div className="h-40 animate-pulse rounded-md bg-charcoal/[0.04]" aria-label="Loading" />;
  if (status === "ready" && view) return <>{children(view)}</>;
  if (status === "locked")
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <KeyRound className="mx-auto size-6 text-petrol" />
        <h1 className="mt-4 text-2xl font-semibold tracking-[-0.02em] text-petrol">Unlock your wallet</h1>
        <p className="mt-2 text-sm text-ink-muted">Confirm with your passkey so monera knows this is your wallet{stored ? ` (${stored.address.slice(0, 6)}…${stored.address.slice(-4)})` : ""}. Nothing is signed on-chain.</p>
        <div className="mt-6 flex justify-center gap-3">
          <Button onClick={signIn} disabled={busy}>{busy ? "Waiting for passkey…" : "Unlock with passkey"}</Button>
          <Button variant="outline" onClick={recover} disabled={busy}>Use another passkey</Button>
        </div>
        {error && <Notice tone="danger" className="mt-6 text-left">{error}</Notice>}
      </div>
    );
  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <h1 className="text-2xl font-semibold tracking-[-0.02em] text-petrol">No wallet on this device yet</h1>
      <p className="mt-2 text-sm text-ink-muted">Create a monera wallet, or connect the one you already have with its passkey.</p>
      <div className="mt-6">
        <Button asChild><Link href="/start">Get started</Link></Button>
      </div>
    </div>
  );
}
