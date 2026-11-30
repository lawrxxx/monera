"use client";
import { useEffect, useRef } from "react";
import { MonitorSmartphone } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Shown when someone turns on (or resumes) automatic conversion while this
 * site has no permanent server storage: monera can only convert while it's
 * open. Nothing is turned on until they choose Continue.
 */
export function OpenTabNotice({ open, onContinue, onCancel }: { open: boolean; onContinue: () => void; onCancel: () => void }) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    cancelRef.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open, onCancel]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-charcoal/40 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:items-center" role="dialog" aria-modal="true" aria-labelledby="otn-title" onClick={onCancel}>
      <div className="w-full max-w-md border rule bg-ivory p-5 shadow-lg sm:p-6" onClick={(e) => e.stopPropagation()}>
        <MonitorSmartphone className="size-6 text-petrol" />
        <p id="otn-title" className="mt-3 text-lg font-semibold text-petrol">Keep monera open to convert</p>
        <p className="mt-2 text-sm text-charcoal">Right now, automatic conversion only works while monera is open on your phone or computer.</p>
        <ul className="mt-3 space-y-1.5 text-sm text-ink-muted">
          <li>• If you close the browser or leave monera, automatic conversion stops until you open it again.</li>
          <li>• Your wallet and your money stay safe on the Celo network either way. You keep receiving payments.</li>
          <li>• You can stop automatic conversion at any time.</li>
        </ul>
        <div className="mt-5 flex flex-col gap-2 sm:flex-row-reverse">
          <Button size="lg" className="sm:flex-1" onClick={onContinue}>I understand, continue</Button>
          <Button ref={cancelRef} size="lg" variant="outline" className="sm:flex-1" onClick={onCancel}>Cancel</Button>
        </div>
      </div>
    </div>
  );
}
