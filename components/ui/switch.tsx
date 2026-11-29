"use client";
import { cn } from "@/lib/utils";

export function Switch({ checked, onChange, label, id, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; id?: string; disabled?: boolean }) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn("relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors disabled:opacity-50", checked ? "border-petrol bg-petrol" : "border-charcoal/25 bg-ivory-200")}
    >
      <span className={cn("inline-block size-4 rounded-full transition-transform", checked ? "translate-x-6 bg-lime" : "translate-x-1 bg-white")} />
    </button>
  );
}
