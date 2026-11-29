"use client";
import { useState } from "react";
import { RequireWallet } from "@/components/wallet/require-wallet";
import { useWallet } from "@/components/wallet/wallet-provider";
import type { WalletView } from "@/components/wallet/types";
import { PageHeader, SectionTitle } from "@/components/shared/page-header";
import { CurrencyPicker, savePrefs } from "@/components/conversion/currency-picker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/shared/notice";
import Link from "next/link";

export default function Settings() {
  return <RequireWallet>{(v) => <SettingsInner v={v} />}</RequireWallet>;
}

function SettingsInner({ v }: { v: WalletView }) {
  const { refresh } = useWallet();
  const [p, setP] = useState(v.prefs);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const sym = v.corridor?.tokenSymbol ?? "local";
  return (
    <>
      <PageHeader eyebrow="Settings" title="Receiving & conversion">These rules guide every decision the agent makes. They never widen its on-chain permission.</PageHeader>
      <div className="grid gap-14 lg:grid-cols-2">
        <section>
          <SectionTitle>Preferred currency</SectionTitle>
          <CurrencyPicker current={v.prefs.corridorId} prefs={p} onSaved={async () => { await refresh(); setMsg({ ok: true, text: "Currency saved." }); }} />
        </section>
        <section>
          <SectionTitle>Conversion rules</SectionTitle>
          <div className="space-y-6 border-t rule pt-5">
            <Toggle label="Convert automatically" help="When on, the agent converts new USD₮ as it arrives. When off, it waits for you to press convert." checked={p.autoConvert} onChange={(x) => setP({ ...p, autoConvert: x })} />
            <div>
              <Label htmlFor="floor">Lowest rate you accept ({sym} per 1 USD₮)</Label>
              <Input id="floor" className="mt-1.5" inputMode="decimal" placeholder="No floor" value={p.rateFloor} onChange={(e) => setP({ ...p, rateFloor: e.target.value.trim() })} />
              <p className="mt-1.5 text-xs text-ink-muted">If Textile&apos;s firm quote is below this, the agent waits instead of converting. Leave empty to accept any firm quote.</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="min">Minimum per conversion (USD₮)</Label>
                <Input id="min" className="mt-1.5" inputMode="decimal" value={p.minConvertAmount} onChange={(e) => setP({ ...p, minConvertAmount: e.target.value.trim() })} />
              </div>
              <div>
                <Label htmlFor="max">Maximum per conversion (USD₮)</Label>
                <Input id="max" className="mt-1.5" inputMode="decimal" value={p.maxConvertAmount} onChange={(e) => setP({ ...p, maxConvertAmount: e.target.value.trim() })} />
              </div>
            </div>
            <Toggle label="Allow partial conversions" help="If Textile has less liquidity than your balance, convert what is available now and the rest later." checked={p.allowPartial} onChange={(x) => setP({ ...p, allowPartial: x })} />
            <Toggle label="Email notifications" help="Saved as a preference. Email delivery is not connected yet, so nothing is sent." checked={p.notifyEmail} onChange={(x) => setP({ ...p, notifyEmail: x })} />
            <div className="flex items-center gap-3">
              <Button disabled={saving} onClick={async () => {
                setSaving(true); setMsg(null);
                try { await savePrefs({ corridorId: p.corridorId, rateFloor: p.rateFloor, autoConvert: p.autoConvert, minConvertAmount: p.minConvertAmount, maxConvertAmount: p.maxConvertAmount, allowPartial: p.allowPartial, notifyEmail: p.notifyEmail }); await refresh(); setMsg({ ok: true, text: "Saved." }); }
                catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
                finally { setSaving(false); }
              }}>{saving ? "Saving…" : "Save rules"}</Button>
            </div>
            {msg && <Notice tone={msg.ok ? "ok" : "danger"}>{msg.text}</Notice>}
          </div>
          <SectionTitle><span className="mt-10 block">Session preferences</span></SectionTitle>
          <p className="border-t rule pt-4 text-sm text-ink-muted">Spending cap, duration and paid-services budget are set when you grant the agent its permission, and can only change with a new grant. <Link href="/agent" className="text-petrol underline underline-offset-4">Manage the agent</Link>.</p>
        </section>
      </div>
    </>
  );
}

function Toggle({ label, help, checked, onChange }: { label: string; help: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-6">
      <div>
        <p className="text-sm font-medium">{label}</p>
        <p className="mt-0.5 text-xs text-ink-muted">{help}</p>
      </div>
      <Switch checked={checked} onChange={onChange} label={label} />
    </div>
  );
}
