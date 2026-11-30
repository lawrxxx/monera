"use client";
import { useEffect, useState } from "react";
import { Fingerprint } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PendingPasskey } from "@/lib/altana/browser";

/**
 * Shown only when a wallet action is ready to be signed but the browser
 * needs a fresh tap to open Face ID / the passkey prompt.
 */
export function PasskeyGate() {
  const [pending, setPending] = useState<PendingPasskey | null>(null);
  useEffect(() => {
    let off: (() => void) | undefined;
    void import("@/lib/altana/browser").then((b) => {
      off = b.onPasskeyGate(setPending);
    });
    return () => off?.();
  }, []);
  if (!pending) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-charcoal/40 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:items-center" role="dialog" aria-modal="true" aria-labelledby="pk-title">
      <div className="w-full max-w-sm border rule bg-ivory p-5 shadow-lg">
        <Fingerprint className="size-6 text-petrol" />
        <p id="pk-title" className="mt-3 text-lg font-semibold text-petrol">Ready to approve</p>
        <p className="mt-1 text-sm text-ink-muted">Your transaction is prepared. Confirm with Face ID, your fingerprint or your device PIN to approve it.</p>
        <div className="mt-5 flex flex-col gap-2">
          <Button size="lg" autoFocus onClick={() => pending.run()}>Confirm with your device</Button>
          <Button size="lg" variant="outline" onClick={() => pending.cancel()}>Cancel</Button>
        </div>
      </div>
    </div>
  );
}
