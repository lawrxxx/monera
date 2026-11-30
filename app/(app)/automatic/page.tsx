"use client";
import Link from "next/link";
import { useState } from "react";
import { ShieldCheck, StopCircle } from "lucide-react";
import { RequireWallet } from "@/components/wallet/require-wallet";
import { useWallet } from "@/components/wallet/wallet-provider";
import type { WalletView } from "@/components/wallet/types";
import { PageHeader, SectionTitle } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/shared/notice";
import { AddressLink, TxLink } from "@/components/shared/explorer-link";
import { agentStatus } from "@/components/agent/status";
import { fmtRate, fmtUnits } from "@/lib/utils";
import { OpenTabNotice } from "@/components/agent/open-tab-notice";

export default function Automatic() {
  return <RequireWallet>{(v) => <Inner v={v} />}</RequireWallet>;
}

function Inner({ v }: { v: WalletView }) {
  const st = agentStatus(v.session);
  const live = st.key === "on" || st.key === "paused" || (st.key === "attention" && v.session?.status === "active");
  return (
    <>
      <PageHeader eyebrow="Automatic conversion" title="Let monera convert your payments automatically">
        Let monera handle currency conversion for you. When you receive USDT, monera checks the available exchange rate and converts it into your preferred local stablecoin when your conditions are met. You stay in control of how much can be converted and when.
      </PageHeader>

      <div className="mb-10 flex flex-col gap-4 border-y rule py-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-3">
            <p className="text-lg font-semibold text-charcoal">Automatic conversion</p>
            <Badge tone={st.tone}>{st.label}</Badge>
          </div>
          <p className="mt-1 text-sm text-ink-muted">{st.detail}</p>
        </div>
        {!live && (
          <Button asChild size="lg">
            <Link href="/automatic/limits">{st.key === "expired" ? "Turn it on again" : "Turn on automatic conversion"}</Link>
          </Button>
        )}
      </div>

      {live ? <OnView v={v} /> : <OffView v={v} />}
    </>
  );
}

function OffView({ v }: { v: WalletView }) {
  const s = v.session;
  return (
    <div className="grid gap-10 lg:grid-cols-2">
      <div>
        <SectionTitle>How it works</SectionTitle>
        <ol className="divide-y rule border-y rule text-sm">
          {[
            ["Set your conditions", "The lowest exchange rate you'll accept, how much to convert at once, and the most monera can convert in total."],
            ["Check and confirm once", "You review a summary, then confirm with Face ID, your fingerprint or your device PIN. This gives monera limited access to your wallet, not your key."],
            ["monera converts when your conditions are met", "When USDT arrives, monera gets a confirmed exchange rate and converts only if every condition is met. Otherwise it waits."],
          ].map(([t, d], i) => (
            <li key={t} className="grid grid-cols-[2rem_1fr] gap-3 py-3.5">
              <span className="num font-mono text-xs text-teal-700">0{i + 1}</span>
              <span><span className="font-medium text-charcoal">{t}</span><br /><span className="text-ink-muted">{d}</span></span>
            </li>
          ))}
        </ol>
        <div className="mt-8"><SectionTitle>You stay in control</SectionTitle></div>
        <ul className="space-y-2 text-sm text-ink-muted">
          <li>You can change your settings or stop automatic conversion at any time.</li>
          <li>monera only converts when your conditions are met.</li>
          <li>You keep receiving payments whether automatic conversion is on or off.</li>
          <li>Stopping it doesn&apos;t reverse conversions that have already happened.</li>
        </ul>
      </div>
      <div className="space-y-6">
        <Notice tone="info" title="What you need">
          A one-time setup fee paid in CELO, the Celo network&apos;s own currency, to record monera&apos;s limited access on the network. The exact amount is shown before you approve. For a wallet&apos;s first setup it has recently been around 19 CELO.
        </Notice>
        {s && (s.status === "revoked" || s.status === "expired") && (
          <div className="border-y rule py-4 text-sm">
            <p className="font-medium">Last time</p>
            <p className="mt-1 text-ink-muted">Automatic conversion was {s.status === "revoked" ? "stopped" : "on until it expired"}.{s.revokeTxHash && <> Stop confirmed: <TxLink hash={s.revokeTxHash} /></>}</p>
            {s.status === "revoked" && <SafetyTest label="Check that monera can no longer act" />}
          </div>
        )}
      </div>
    </div>
  );
}

function OnView({ v }: { v: WalletView }) {
  const s = v.session!;
  const { stored, refresh } = useWallet();
  const [busy, setBusy] = useState<null | "stop" | "pause">(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "danger" | "info"; text: string; hash?: string } | null>(null);
  const x402Left = BigInt(s.x402BudgetAtomic) - BigInt(s.x402SpentAtomic);
  const [askResume, setAskResume] = useState(false);

  async function togglePause() {
    setBusy("pause");
    const r = await fetch("/api/session/pause", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ paused: !s.paused }) });
    const j = await r.json().catch(() => ({}));
    setBusy(null);
    if (!r.ok) setMsg({ tone: "danger", text: j.error ?? "Something went wrong." });
    await refresh();
  }
  const c = v.corridor;

  async function stop() {
    if (!stored) return setMsg({ tone: "danger", text: "This device doesn't have your wallet's passkey. Open your wallet on this device first." });
    setBusy("stop");
    setMsg(null);
    try {
      const b = await import("@/lib/altana/browser");
      const res = await b.revokeSession(stored, s.sessionPublicKey);
      for (let i = 0; i < 8; i++) {
        const r = await fetch("/api/session/revoked", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: s.id, transactionHash: res.transactionHash }) });
        if (r.ok) {
          setMsg({ tone: "ok", text: "Automatic conversion stopped. monera no longer has access to your wallet.", hash: res.transactionHash });
          await refresh();
          return;
        }
        if (r.status !== 409 && r.status !== 503) throw new Error((await r.json()).error);
        await new Promise((ok) => setTimeout(ok, 3000));
      }
      setMsg({ tone: "info", text: "Your stop request was sent. We're still waiting to see it confirmed on the network.", hash: res.transactionHash });
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setMsg({ tone: "danger", text: /NotAllowedError|cancel/i.test(m) ? "You cancelled. Automatic conversion is still on." : `We couldn't stop automatic conversion: ${m}` });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-10 lg:grid-cols-[1.3fr_1fr]">
      <div>
        <SectionTitle aside={s.lastVerifiedAt ? <span className="text-xs text-ink-muted">Checked on Celo {new Date(s.lastVerifiedAt).toLocaleTimeString()}</span> : null}>What you&apos;re allowing</SectionTitle>
        <dl className="divide-y rule border-y rule text-sm">
          <Item k="The most monera can convert in total" v={`${fmtUnits(s.spendCapAtomic, 6)} USDT per ${s.spendPeriod}`} note="Includes small network fees." enforced="wallet" />
          <Item k="Left this period" v={s.authority?.readable ? `${fmtUnits(s.authority.remaining, 6)} USDT` : "Can't check right now"} note="Read from your wallet on the Celo network." />
          <Item k="Converts into" v={c ? `${c.tokenSymbol} (${c.currencyName})` : "—"} />
          <Item k="The lowest exchange rate you'll accept" v={v.prefs.rateFloor ? `${fmtRate(Number(v.prefs.rateFloor))} ${c?.tokenSymbol ?? ""} per 1 USDT` : "Any confirmed rate"} note="If the rate is lower, monera waits." enforced="monera" />
          <Item k="Only converts when you have at least" v={`${v.prefs.minConvertAmount} USDT`} enforced="monera" />
          <Item k="The most it converts at once" v={`${v.prefs.maxConvertAmount} USDT`} note="Larger balances are converted in steps." enforced="monera" />
          <Item k="Partial conversions" v={v.prefs.allowPartial ? "Allowed" : "Not allowed"} enforced="monera" />
          <Item k="Tokens it can use" v="USDT only, and only to allow an exchange" note="It can't send your USDT or any other token to anyone." enforced="wallet" />
          <Item k="Approved services and contracts" v={<span className="flex flex-col items-end gap-1">{s.allowedTargets.map((t) => <span key={t.to} className="text-right"><span className="text-ink-muted">{friendlyTarget(t.label)}</span> <AddressLink address={t.to} /></span>)}</span>} note="Anything else is refused by your wallet." enforced="wallet" />
          {v.services.verification && <Item k="Extra transaction checks" v={`${fmtUnits(x402Left > 0n ? x402Left.toString() : "0", 6)} of ${fmtUnits(s.x402BudgetAtomic, 6)} USDT left`} note="Small paid checks before converting." enforced="monera" />}
          <Item k="Expires" v={new Date(s.expiry * 1000).toLocaleString()} enforced="wallet" />
          <Item k="Set up on" v={<TxLink hash={s.grantTxHash} label="View on Celoscan" />} />
        </dl>
        <p className="mt-3 text-xs text-ink-muted"><Badge tone="petrol">Your wallet</Badge> limits are enforced by your wallet on the Celo network. monera can&apos;t go past them. <Badge tone="neutral">monera</Badge> rules are checked by monera before every conversion.</p>
        <TechDetails v={v} />
      </div>

      <div className="space-y-8">
        <div className="border-2 border-danger/70 p-5">
          <p className="flex items-center gap-2 font-semibold text-danger"><StopCircle className="size-4" /> Stop automatic conversion</p>
          <p className="mt-2 text-sm text-ink-muted">This removes monera&apos;s access to your wallet. You confirm it once with your passkey. Your money and your receiving address don&apos;t change. A conversion that was already sent may still complete; completed conversions can&apos;t be reversed.</p>
          <Button variant="danger" className="mt-4 w-full" size="lg" onClick={stop} disabled={busy !== null}>
            {busy === "stop" ? "Confirm on your device…" : "Stop automatic conversion"}
          </Button>
        </div>

        <div className="border-y rule py-5">
          <p className="font-medium">{s.paused ? "Paused" : "Pause for now"}</p>
          <p className="mt-1 text-sm text-ink-muted">Pausing stops monera from converting but keeps your settings. To remove access completely, use Stop.</p>
          <Button variant="outline" className="mt-3" disabled={busy !== null} onClick={() => (s.paused && !v.storage.durable ? setAskResume(true) : void togglePause())}>
            {s.paused ? "Resume" : "Pause"}
          </Button>
          <OpenTabNotice open={askResume} onCancel={() => setAskResume(false)} onContinue={() => { setAskResume(false); void togglePause(); }} />
        </div>

        <div className="border-b rule pb-5">
          <p className="flex items-center gap-2 font-medium"><ShieldCheck className="size-4 text-petrol" /> Check your limits are working</p>
          <p className="mt-1 text-sm text-ink-muted">monera tries something it isn&apos;t allowed to do, with its own checks turned off. Your wallet should refuse it. Nothing can move.</p>
          <SafetyTest label="Run safety test" />
        </div>
        {msg && <Notice tone={msg.tone === "ok" ? "ok" : msg.tone === "danger" ? "danger" : "info"}>{msg.text} {msg.hash && <TxLink hash={msg.hash} />}</Notice>}
      </div>
    </div>
  );
}

function SafetyTest({ label }: { label: string }) {
  const { refresh } = useWallet();
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ rejected?: boolean; detail?: string; hash?: string; error?: string } | null>(null);
  return (
    <div className="mt-3">
      <Button variant="outline" size="sm" disabled={busy} onClick={async () => { setBusy(true); const r = await fetch("/api/agent/enforcement-test", { method: "POST" }); setRes(await r.json().catch(() => ({ error: "Test failed to run." }))); setBusy(false); await refresh(); }}>
        {busy ? "Testing…" : label}
      </Button>
      {res && (
        <p className="mt-2 text-sm text-ink-muted" role="status">
          {res.error ? res.error : res.rejected ? "Passed: your wallet refused it." : "Warning: it was not refused. Stop automatic conversion and contact support."} {res.hash && <TxLink hash={res.hash} />}
          {res.detail && <span className="mt-1 block text-xs">{res.detail}</span>}
        </p>
      )}
    </div>
  );
}

function friendlyTarget(label: string) {
  if (label.startsWith("USD₮")) return "USDT (allow exchange only)";
  if (label.includes("Reactor")) return "Textile exchange";
  if (label.includes("Vault")) return "Textile exchange (partner pool)";
  return label;
}

function Item({ k, v, note, enforced }: { k: string; v: React.ReactNode; note?: string; enforced?: "wallet" | "monera" }) {
  return (
    <div className="grid gap-1 py-3 sm:grid-cols-[13rem_1fr]">
      <dt className="text-ink-muted">
        {k}
        {enforced && <Badge tone={enforced === "wallet" ? "petrol" : "neutral"} className="ml-2 align-middle text-[10px]">{enforced === "wallet" ? "Your wallet" : "monera"}</Badge>}
      </dt>
      <dd className="sm:text-right">
        <div className="text-charcoal">{v}</div>
        {note && <p className="mt-0.5 text-xs text-ink-muted">{note}</p>}
      </dd>
    </div>
  );
}

function TechDetails({ v }: { v: WalletView }) {
  const s = v.session!;
  return (
    <details className="mt-6 border-t rule pt-4 text-sm text-ink-muted">
      <summary className="cursor-pointer font-medium text-charcoal">Technical details</summary>
      <div className="mt-3 space-y-2">
        <p>Your wallet is an Altana smart wallet on Celo, secured by your passkey. monera has a separate session key with an on-chain spending limit, an allowlist of contracts and an expiry, enforced by your wallet&apos;s contract.</p>
        <p>Exchange rates and settlement come from Textile FX (RFQ). The minimum rate and per-conversion amounts are checked by monera before signing; they are not on-chain rules.</p>
        <p>Paid safety checks use x402. Their budget is checked by monera and the Altana SDK before signing; your wallet contract does not see or limit them.</p>
        <div className="break-all font-mono text-xs">
          <p>session key address: {s.sessionAddress}</p>
          <p>account key hash: {s.keyHash}</p>
          <p>on-chain present: {String(s.onChainPresent)}</p>
        </div>
      </div>
    </details>
  );
}
