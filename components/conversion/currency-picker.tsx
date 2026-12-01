"use client";
import { useState } from "react";
import { Check } from "lucide-react";
import { useCorridors } from "@/components/landing/live-corridors";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/shared/notice";
import { cn, fmtRate } from "@/lib/utils";
import type { ReceivingPreferences } from "@/types/wallet";
import { saveLocalPrefs } from "@/lib/prefs/local";

export async function savePrefs(p: Omit<ReceivingPreferences, "wallet" | "updatedAt">) {
  const r = await fetch("/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(p) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.issues?.join("; ") ?? j.error ?? "Could not save");
  saveLocalPrefs(j as ReceivingPreferences);
  return j as ReceivingPreferences;
}

export function CurrencyPicker({ current, prefs, onSaved }: { current: string; prefs: ReceivingPreferences; onSaved?: () => void }) {
  const { data, error } = useCorridors();
  const [sel, setSel] = useState(current);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const usable = (id: string) => {
    const s = data?.availability.find((a) => a.corridorId === id)?.status;
    return s === "live" || s === "thin";
  };
  return (
    <div>
      {error && <Notice tone="warn">We couldn&apos;t check exchange availability right now. You can still choose; monera only converts when an exchange rate is available.</Notice>}
      <ul role="radiogroup" aria-label="Preferred currency" className="divide-y rule border-y rule">
        {(data?.corridors ?? []).map((c) => {
          const a = data?.availability.find((x) => x.corridorId === c.id);
          const on = sel === c.id;
          return (
            <li key={c.id}>
              <button role="radio" aria-checked={on} onClick={() => setSel(c.id)} className={cn("grid w-full grid-cols-[1.25rem_1fr_auto] items-center gap-4 px-2 py-3.5 text-left transition-colors hover:bg-white/70", on && "bg-white")}>
                <span className={cn("flex size-5 items-center justify-center rounded-full border", on ? "border-petrol bg-petrol text-lime" : "border-charcoal/25")}>{on && <Check className="size-3" />}</span>
                <span>
                  <span className="font-medium text-charcoal">{c.country}</span>
                  <span className="ml-2 text-sm text-ink-muted">{c.currencyName}</span>
                  <span className="ml-2 font-mono text-xs text-petrol">{c.tokenSymbol}</span>
                </span>
                <span className="flex items-center gap-3">
                  {a?.indicativeRate ? <span className="num hidden font-mono text-xs text-ink-muted sm:inline">≈ {fmtRate(a.indicativeRate)}</span> : null}
                  <Badge tone={usable(c.id) ? "live" : "neutral"}>{usable(c.id) ? "Available" : a ? "Not available now" : "…"}</Badge>
                </span>
              </button>
            </li>
          );
        })}
        {!data && !error && <li className="py-6 text-sm text-ink-muted">Loading currencies…</li>}
      </ul>
      <div className="mt-6 flex items-center gap-3">
        <Button
          disabled={saving || !sel}
          onClick={async () => {
            setSaving(true);
            setErr(null);
            try {
              await savePrefs({ corridorId: sel, rateFloor: prefs.rateFloor, autoConvert: prefs.autoConvert, minConvertAmount: prefs.minConvertAmount, maxConvertAmount: prefs.maxConvertAmount, allowPartial: prefs.allowPartial, keepAmount: prefs.keepAmount, notifyEmail: prefs.notifyEmail });
              onSaved?.();
            } catch (e) {
              setErr(e instanceof Error ? e.message : String(e));
            } finally {
              setSaving(false);
            }
          }}
        >
          {saving ? "Saving…" : "Use this currency"}
        </Button>
        {err && <span className="text-sm text-danger">{err}</span>}
      </div>
    </div>
  );
}
