"use client";
import { useState } from "react";
import Link from "next/link";
import { RequireWallet } from "@/components/wallet/require-wallet";
import { useWallet } from "@/components/wallet/wallet-provider";
import type { WalletView } from "@/components/wallet/types";
import { PageHeader, SectionTitle } from "@/components/shared/page-header";
import { AgentIdentity } from "@/components/wallet/agent-identity";
import { CurrencyPicker, savePrefs } from "@/components/conversion/currency-picker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Notice } from "@/components/shared/notice";
import { CopyButton } from "@/components/shared/copy-button";
import { AddressLink } from "@/components/shared/explorer-link";

export default function Settings() {
  return <RequireWallet>{(v) => <SettingsInner v={v} />}</RequireWallet>;
}

function SettingsInner({ v }: { v: WalletView }) {
  const { refresh, signOut } = useWallet();
  const [p, setP] = useState(v.prefs);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const sym = v.corridor?.tokenSymbol ?? "local";
  return (
    <>
      <PageHeader eyebrow="Settings" title="Settings" />
      <div className="grid grid-cols-1 gap-12 lg:grid-cols-2 [&>section]:min-w-0">
        <section>
          <SectionTitle>Preferred currency</SectionTitle>
          <CurrencyPicker current={v.prefs.corridorId} prefs={p} onSaved={async () => { await refresh(); setMsg({ ok: true, text: "Preferred currency saved." }); }} />
        </section>

        <section>
          <SectionTitle>When monera converts for you</SectionTitle>
          <div className="space-y-6 border-t rule pt-5">
            <Toggle label="Convert money I receive automatically" help="When this is off, the USDT you receive stays as it is until you convert it yourself." checked={p.autoConvert} onChange={(x) => setP({ ...p, autoConvert: x })} />
            <div>
              <Label htmlFor="floor">Lowest rate I accept ({sym} for 1 USDT)</Label>
              <Input id="floor" className="mt-1.5" inputMode="decimal" placeholder="No minimum" value={p.rateFloor} onChange={(e) => setP({ ...p, rateFloor: e.target.value.trim() })} />
              <p className="mt-1.5 text-xs text-ink-muted">If the rate is lower, monera waits and tries again later.</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="min">Only convert once I have at least (USDT)</Label>
                <Input id="min" className="mt-1.5" inputMode="decimal" value={p.minConvertAmount} onChange={(e) => setP({ ...p, minConvertAmount: e.target.value.trim() })} />
              </div>
              <div>
                <Label htmlFor="max">Convert at most this much at a time (USDT)</Label>
                <Input id="max" className="mt-1.5" inputMode="decimal" value={p.maxConvertAmount} onChange={(e) => setP({ ...p, maxConvertAmount: e.target.value.trim() })} />
              </div>
            </div>
            <div>
              <Label htmlFor="keep">Always leave this much in my wallet (USDT)</Label>
              <Input id="keep" className="mt-1.5" inputMode="decimal" value={p.keepAmount ?? "0"} onChange={(e) => setP({ ...p, keepAmount: e.target.value.trim() })} />
              <p className="mt-1.5 text-xs text-ink-muted">monera never touches this amount. It also leaves a few cents for fees.</p>
            </div>
            <Toggle label="Convert part of it if needed" help="If only some of your money can be exchanged right now, monera converts that part now and the rest later." checked={p.allowPartial} onChange={(x) => setP({ ...p, allowPartial: x })} />
            <Button disabled={saving} onClick={async () => {
              setSaving(true); setMsg(null);
              try { await savePrefs({ corridorId: p.corridorId, rateFloor: p.rateFloor, autoConvert: p.autoConvert, minConvertAmount: p.minConvertAmount, maxConvertAmount: p.maxConvertAmount, allowPartial: p.allowPartial, keepAmount: p.keepAmount, notifyEmail: p.notifyEmail }); await refresh(); setMsg({ ok: true, text: "Preferences saved." }); }
              catch (e) { setMsg({ ok: false, text: friendly(e instanceof Error ? e.message : String(e)) }); }
              finally { setSaving(false); }
            }}>{saving ? "Saving…" : "Save preferences"}</Button>
            {msg && <Notice tone={msg.ok ? "ok" : "danger"}>{msg.text}</Notice>}
            <p className="text-xs text-ink-muted">Your total limit per day and the end date are set when you <Link href="/automatic" className="text-petrol underline underline-offset-4">turn it on</Link>.</p>
          </div>
        </section>

        <section>
          <SectionTitle>Notifications</SectionTitle>
          <div className="border-t rule pt-5">
            <div className="flex items-start justify-between gap-6">
              <div>
                <p className="text-sm font-medium">Email notifications <Badge className="ml-1">Not available yet</Badge></p>
                <p className="mt-0.5 text-xs text-ink-muted">Email isn&apos;t connected yet, so no emails are sent. Check Activity for updates.</p>
              </div>
              <Switch checked={false} onChange={() => undefined} label="Email notifications" disabled />
            </div>
          </div>
        </section>

        <section>
          <SectionTitle>Wallet details</SectionTitle>
          <dl className="divide-y rule border-y rule text-sm">
            <div className="py-3"><dt className="text-ink-muted">Wallet address</dt><dd className="mt-1 break-all font-mono text-[13px]">{v.wallet}</dd><div className="mt-2 flex items-center gap-3"><CopyButton value={v.wallet} label="Copy" /><AddressLink address={v.wallet} label="View on Celoscan" /></div></div>
            <div className="flex justify-between py-3"><dt className="text-ink-muted">Network</dt><dd>Celo</dd></div>
            <div className="flex justify-between py-3"><dt className="text-ink-muted">Created</dt><dd>{v.record ? new Date(v.record.createdAt).toLocaleDateString() : "—"}</dd></div>
          </dl>
        </section>

        <section>
          <SectionTitle>Agent identity</SectionTitle>
          <AgentIdentity wallet={v.wallet} />
        </section>

        <section>
          <SectionTitle>Security</SectionTitle>
          <ul className="space-y-3 border-t rule pt-5 text-sm text-ink-muted">
            <li><span className="font-medium text-charcoal">Your passkey is your key.</span> It lives on your device (Face ID, fingerprint or PIN) and syncs with your phone or computer&apos;s password manager. monera never sees it, and there&apos;s no seed phrase to lose.</li>
            <li><span className="font-medium text-charcoal">You own your wallet.</span> monera can only act within the limits you approve, and you can stop it at any time.</li>
            <li><span className="font-medium text-charcoal">New device?</span> Choose &quot;Open an existing wallet&quot; and use the same passkey.</li>
          </ul>
          <Button variant="outline" className="mt-5" onClick={signOut}>Sign out</Button>
        </section>

        <section className="lg:col-span-2">
          <details className="border-t rule pt-5 text-sm text-ink-muted">
            <summary className="cursor-pointer font-medium text-charcoal">Advanced technical information</summary>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <p>Wallet: Altana smart agentic wallet (EIP-7702) on Celo, chain 42220. Admin key: WebAuthn P-256 passkey.</p>
              <p>Exchange: Textile FX RFQ v2, settled by Textile&apos;s LimitOrderReactor on Celo.</p>
              <p>Automatic conversion: an Altana session key with on-chain spend limit, contract allowlist and expiry.</p>
              <p>Storage: {v.storage.durable ? "durable" : "not durable (no Redis connected)"} · Textile access: {v.services.textilePartnerKey ? "partner key" : "keyless"}.</p>
            </div>
          </details>
        </section>
      </div>
    </>
  );
}

function friendly(m: string) {
  if (m.includes("minimum must not exceed maximum")) return "The minimum per conversion can't be more than the maximum.";
  if (m.includes("1 USD")) return "The minimum per conversion must be at least 1 USDT.";
  if (m.includes("a positive amount")) return "Please enter amounts as numbers, for example 10 or 25.5.";
  return m;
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
