"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, CircleAlert, CircleHelp, PauseCircle, PlayCircle, ShieldCheck, StopCircle } from "lucide-react";
import { RequireWallet } from "@/components/wallet/require-wallet";
import { useWallet } from "@/components/wallet/wallet-provider";
import type { WalletView } from "@/components/wallet/types";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/shared/notice";
import { AddressLink, TxLink } from "@/components/shared/explorer-link";
import { agentStatus } from "@/components/agent/status";
import { rememberPaused, sessionCall } from "@/components/agent/session-call";
import { fmtRate, fmtUnits } from "@/lib/utils";
import { OpenTabNotice } from "@/components/agent/open-tab-notice";
import type { RestrictionReport } from "@/lib/altana/restrictions";

export default function Automatic() {
  return <RequireWallet>{(v) => <Inner v={v} />}</RequireWallet>;
}

const when = (s: number) => new Date(s * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function Inner({ v }: { v: WalletView }) {
  const st = agentStatus(v.session);
  const s = v.session;
  const hasAccess = Boolean(s?.automation?.hasAccess);
  const canStart = !s || !s.automation || ["off", "expired", "stopped"].includes(s.automation.state);
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader eyebrow="Automatic conversion" title="Convert incoming USDT automatically">
        Let monera handle currency conversion for you. When you receive USDT, monera checks the available exchange rate and converts it into your preferred local stablecoin when your conditions are met. You stay in control of how much can be converted and when.
      </PageHeader>

      {/* 1. Status */}
      <Section n={1} title="Conversion status">
        <div className="flex items-start justify-between gap-4">
          <div>
            <Badge tone={st.tone} className="text-[11px]" data-testid="auto-status">{st.label}</Badge>
            <p className="mt-2 text-sm text-ink-muted">{st.detail}</p>
            {s?.automation?.state === "active" && <p className="mt-2 text-xs text-ink-muted">Automatic conversion runs while monera is open or when monera&apos;s scheduled check runs. Keep monera open for the fastest conversions.</p>}
          </div>
        </div>
        {canStart && (
          <Button asChild size="lg" className="mt-4 w-full sm:w-auto">
            <Link href="/automatic/limits">{st.key === "expired" || st.key === "stopped" ? "Turn it on again" : "Turn on automatic conversion"}</Link>
          </Button>
        )}
      </Section>

      {s && s.status !== "pending" ? <Configured v={v} hasAccess={hasAccess} /> : <HowItWorks />}
    </div>
  );
}

function Section({ n, title, aside, children }: { n: number; title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-labelledby={`sec-${n}`} className="border-b rule py-6">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 id={`sec-${n}`} className="flex items-baseline gap-2 text-base font-semibold text-petrol"><span className="num font-mono text-xs text-teal-700">0{n}</span>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Row({ k, v, note }: { k: string; v: React.ReactNode; note?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5">
      <dt className="text-sm text-ink-muted">{k}</dt>
      <dd className="text-right text-sm">
        <div className="font-medium text-charcoal">{v}</div>
        {note && <div className="mt-0.5 text-xs text-ink-muted">{note}</div>}
      </dd>
    </div>
  );
}

function HowItWorks() {
  return (
    <>
      <Section n={2} title="How it works">
        <ol className="space-y-3 text-sm">
          {[
            ["Set your rule and limits", "The lowest rate you'll accept, how much to keep, and the most to convert at once."],
            ["Confirm once with your passkey", "This gives monera limited access to your wallet, not your key. Your wallet enforces the spending cap, the allowed contracts and the end date."],
            ["monera converts when your conditions are met", "When USDT arrives, monera gets a confirmed exchange rate and converts only if every condition is met. Otherwise it waits."],
          ].map(([t, d]) => (
            <li key={t}><p className="font-medium text-charcoal">{t}</p><p className="text-ink-muted">{d}</p></li>
          ))}
        </ol>
      </Section>
      <Section n={3} title="You stay in control">
        <ul className="space-y-1.5 text-sm text-ink-muted">
          <li>You can pause, or stop automatic conversion at any time.</li>
          <li>monera only converts when your conditions are met.</li>
          <li>You keep receiving payments whether automatic conversion is on or off.</li>
          <li>Stopping it doesn&apos;t reverse conversions that have already happened.</li>
        </ul>
      </Section>
      <Section n={4} title="Fees">
        <dl className="divide-y rule">
          <Row k="Conversion fee" v="Included in the rate" note="Textile's fee is shown with each confirmed rate, in USDT." />
          <Row k="Network fee" v="A few cents, in USDT" note="Paid from your USDT for each transaction." />
          <Row k="One-time wallet registration" v="Paid in CELO, once" note="Only if your wallet has never been registered with Altana. The exact amount is shown before you approve." />
        </dl>
      </Section>
    </>
  );
}

function Configured({ v, hasAccess }: { v: WalletView; hasAccess: boolean }) {
  const s = v.session!;
  const c = v.corridor;
  const sym = c?.tokenSymbol ?? "local";
  const keep = v.prefs.keepAmount ?? "0";
  return (
    <>
      {/* 2. Rule */}
      <Section n={2} title="Your conversion rule">
        <p className="text-[15px] text-charcoal">
          Convert <strong>USDT</strong> into <strong>{c ? `${sym}` : "your currency"}</strong>{c && <span className="text-ink-muted"> ({c.currencyName})</span>}
          {v.prefs.rateFloor ? <> when the rate is at least <strong className="num">{fmtRate(Number(v.prefs.rateFloor))} {sym}</strong> per 1 USDT.</> : <> at any confirmed rate.</>}
        </p>
        <p className="mt-1 text-xs text-ink-muted">If the confirmed rate is lower, monera waits and checks again later. Textile&apos;s fee is already inside the rate.</p>
      </Section>

      {/* 3. Limits */}
      <Section n={3} title="Your limits">
        <dl className="divide-y rule">
          <Row k="Always keep in your wallet" v={`${keep} USDT`} note="Plus a little for network fees." />
          <Row k="Most per conversion" v={`${v.prefs.maxConvertAmount} USDT`} note="Larger balances are converted in steps." />
          <Row k="Only convert from" v={`${v.prefs.minConvertAmount} USDT`} />
          <Row k="Partial conversions" v={v.prefs.allowPartial ? "Allowed" : "Not allowed"} note={v.prefs.allowPartial ? "If only part can be exchanged, that part is converted now." : "monera waits until the full amount can be exchanged."} />
          <Row k={`Wallet spending cap (per ${s.spendPeriod})`} v={`${fmtUnits(s.spendCapAtomic, 6)} USDT`} note={s.authority?.readable && hasAccess ? `${fmtUnits(s.authority.remaining, 6)} USDT left this ${s.spendPeriod}. Includes network fees.` : "Includes network fees."} />
        </dl>
        <p className="mt-3 text-xs text-ink-muted">monera checks the rate, the kept balance and the per-conversion amount on its server right before every step. Your wallet itself enforces the spending cap, the allowed contracts and the end date.</p>
        <Link href="/settings" className="mt-2 inline-block text-sm text-teal-700 underline underline-offset-4">Change rule or limits</Link>
      </Section>

      {/* 4. Wallet protection */}
      <Protection v={v} />

      {/* 5. Expiry and controls */}
      <Controls v={v} hasAccess={hasAccess} />

      <TechDetails v={v} />
    </>
  );
}

function Protection({ v }: { v: WalletView }) {
  const s = v.session!;
  const [rep, setRep] = useState<RestrictionReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (log: boolean) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await sessionCall(v.wallet, `/api/agent/enforcement-test${log ? "?log=1" : ""}`, { method: "POST" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) setErr(j.error ?? "The check couldn't run.");
      else setRep(j as RestrictionReport);
    } catch {
      setErr("The check couldn't run.");
    } finally {
      setBusy(false);
    }
  }, [v.wallet]);
  useEffect(() => {
    if (!s.keyHash) return;
    const t = setTimeout(() => void run(false), 0);
    return () => clearTimeout(t);
  }, [s.keyHash, s.status, run]);

  const verdict = rep?.verdict;
  const badge = !rep ? <Badge tone="neutral">{busy ? "Checking" : "Not checked"}</Badge> : verdict === "verified" ? <Badge tone="live">Verified on Celo</Badge> : verdict === "revoked" ? <Badge tone="neutral">Access removed</Badge> : verdict === "unreadable" ? <Badge tone="warn">Can&apos;t check now</Badge> : <Badge tone="danger">Check this</Badge>;
  return (
    <Section n={4} title="Wallet protection" aside={badge}>
      <p className="text-sm text-ink-muted">Read directly from your wallet&apos;s contract on Celo. Nothing is signed or sent, and no fee is paid.</p>
      {rep && rep.keyPresent && (
        <dl className="mt-3 divide-y rule">
          <Row k="monera's access key" v="Limited session key" note="Not an admin key. It can't change your wallet or use your passkey." />
          <Row k="Spending cap in your wallet" v={rep.spendLimitAtomic ? `${fmtUnits(rep.spendLimitAtomic, 6)} USDT per ${s.spendPeriod}` : "Couldn't read"} />
          <Row k="Ends on" v={rep.expiry ? when(rep.expiry) : "No end date found"} />
          <Row k="Allowed contracts" v={`${rep.allowed.length}`} note={<span className="flex flex-col items-end gap-0.5">{rep.allowed.map((a) => <span key={a.to + a.selector}><span className={a.requestedByMonera ? "" : "font-medium text-danger"}>{friendly(a.label)}{a.selector === "any" ? "" : " (approve only)"}</span> <AddressLink address={a.to} /></span>)}</span>} />
          <Row k="Removing access" v="Available any time" note="Only your passkey can remove it." />
        </dl>
      )}
      {rep && (
        <ul className="mt-3 space-y-2" aria-label="Safety check results">
          {rep.checks.map((c) => (
            <li key={c.id} className="flex gap-2 text-sm">
              {c.result === "pass" ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" aria-label="Passed" /> : c.result === "fail" ? <CircleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-label="Failed" /> : <CircleHelp className="mt-0.5 size-4 shrink-0 text-warn" aria-label="Not checked" />}
              <span><span className="text-charcoal">{c.label}</span><span className="block text-xs text-ink-muted">{c.detail}</span></span>
            </li>
          ))}
        </ul>
      )}
      {rep?.verdict === "warning" && <Notice tone="danger" className="mt-3" title="Your wallet's rules differ from what monera expects">If you didn&apos;t expect this, stop automatic conversion below. That removes monera&apos;s key and everything it allows.</Notice>}
      {err && <p className="mt-3 text-sm text-danger" role="alert">{err}</p>}
      {s.keyHash && (
        <Button variant="outline" size="lg" className="mt-4 w-full sm:w-auto" disabled={busy} onClick={() => void run(true)}>
          <ShieldCheck /> {busy ? "Checking your wallet…" : "Run safety check"}
        </Button>
      )}
      {rep && <p className="mt-2 text-xs text-ink-muted" role="status">Checked {new Date(rep.checkedAt).toLocaleTimeString()}.</p>}
    </Section>
  );
}

function Controls({ v, hasAccess }: { v: WalletView; hasAccess: boolean }) {
  const s = v.session!;
  const { stored, refresh } = useWallet();
  const [busy, setBusy] = useState<null | "stop" | "pause">(null);
  const [confirmStop, setConfirmStop] = useState(false);
  const [askResume, setAskResume] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "danger" | "info"; text: string; hash?: string } | null>(null);
  const state = s.automation?.state;

  async function setPaused(paused: boolean) {
    setBusy("pause");
    setMsg(null);
    const r = await sessionCall(v.wallet, "/api/session/pause", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ paused }) });
    const j = await r.json().catch(() => ({}));
    if (r.ok) rememberPaused(v.wallet, paused);
    setBusy(null);
    setMsg(r.ok ? { tone: "ok", text: paused ? "Paused. Nothing new will be converted until you resume." : "Resumed. monera may convert again within your limits." } : { tone: "danger", text: j.error ?? "Something went wrong." });
    await refresh();
  }

  async function stop() {
    setConfirmStop(false);
    if (!stored) return setMsg({ tone: "danger", text: "This device doesn't have your wallet's passkey. Open your wallet on this device first." });
    setBusy("stop");
    setMsg(null);
    try {
      const b = await import("@/lib/altana/browser");
      const res = await b.revokeSession(stored, s.sessionPublicKey);
      for (let i = 0; i < 8; i++) {
        const r = await fetch("/api/session/revoked", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: s.id, transactionHash: res.transactionHash }) });
        if (r.ok) {
          setMsg({ tone: "ok", text: "Stopped. monera no longer has access to your wallet.", hash: res.transactionHash });
          await refresh();
          return;
        }
        if (r.status !== 409 && r.status !== 503) throw new Error((await r.json()).error);
        await new Promise((ok) => setTimeout(ok, 3000));
      }
      setMsg({ tone: "info", text: "Your stop request was sent. We're still waiting to see it confirmed on the network.", hash: res.transactionHash });
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setMsg({ tone: "danger", text: /NotAllowedError|cancel/i.test(m) ? "You cancelled. Nothing changed." : `We couldn't stop automatic conversion: ${m}` });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Section n={5} title="Expiry and controls">
      <dl className="divide-y rule">
        <Row k={state === "expired" ? "Ended" : "Ends"} v={when(s.expiry)} note={state === "active" || state === "paused" ? "After this, monera can't convert until you turn it on again." : undefined} />
        {s.grantTxHash && <Row k="Turned on" v={<TxLink hash={s.grantTxHash} label="View on Celoscan" />} />}
        {s.revokeTxHash && <Row k="Stopped" v={<TxLink hash={s.revokeTxHash} label="View on Celoscan" />} />}
      </dl>

      {(state === "active" || state === "paused") && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="border rule p-4">
            <p className="flex items-center gap-2 font-medium text-charcoal">{s.paused ? <PlayCircle className="size-4 text-petrol" /> : <PauseCircle className="size-4 text-petrol" />}{s.paused ? "Resume" : "Pause"}</p>
            <p className="mt-1 text-xs text-ink-muted">{s.paused ? "monera may convert again within your limits." : "Stops new conversions for now. Your settings and monera's limited access stay as they are."}</p>
            <Button variant="outline" size="lg" className="mt-3 w-full" disabled={busy !== null} onClick={() => (s.paused ? (v.storage.durable ? void setPaused(false) : setAskResume(true)) : void setPaused(true))}>
              {busy === "pause" ? "Saving…" : s.paused ? "Resume conversions" : "Pause conversions"}
            </Button>
          </div>
          <div className="border-2 border-danger/60 p-4">
            <p className="flex items-center gap-2 font-medium text-danger"><StopCircle className="size-4" />Stop</p>
            <p className="mt-1 text-xs text-ink-muted">Removes monera&apos;s access from your wallet. You confirm with your passkey; a small network fee in USDT applies.</p>
            <Button variant="danger" size="lg" className="mt-3 w-full" disabled={busy !== null} onClick={() => setConfirmStop(true)}>
              {busy === "stop" ? "Confirm on your device…" : "Stop and remove access"}
            </Button>
          </div>
        </div>
      )}
      {!hasAccess && state !== "active" && state !== "paused" && <p className="mt-3 text-sm text-ink-muted">monera can&apos;t start new conversions.</p>}
      <p className="mt-3 text-xs text-ink-muted">A conversion that was already sent may still complete after you pause or stop. Completed conversions can&apos;t be reversed. Your money and receiving address don&apos;t change.</p>

      {confirmStop && (
        <div role="alertdialog" aria-labelledby="stop-title" className="mt-4 border-2 border-danger/60 bg-white p-4">
          <p id="stop-title" className="font-semibold text-danger">Stop automatic conversion?</p>
          <ul className="mt-2 space-y-1 text-sm text-ink-muted">
            <li>Your wallet removes monera&apos;s key. monera can&apos;t convert until you set it up again.</li>
            <li>A conversion already sent may still complete.</li>
            <li>To stop briefly instead, use Pause.</li>
          </ul>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <Button variant="danger" size="lg" onClick={() => void stop()}>Yes, stop and remove access</Button>
            <Button variant="outline" size="lg" onClick={() => setConfirmStop(false)}>Keep it on</Button>
          </div>
        </div>
      )}
      <OpenTabNotice open={askResume} onCancel={() => setAskResume(false)} onContinue={() => { setAskResume(false); void setPaused(false); }} />
      {msg && <Notice tone={msg.tone === "ok" ? "ok" : msg.tone === "danger" ? "danger" : "info"} className="mt-3">{msg.text} {msg.hash && <TxLink hash={msg.hash} />}</Notice>}
    </Section>
  );
}

function friendly(label: string) {
  if (label.startsWith("USD₮")) return "USDT";
  if (label.includes("Reactor")) return "Textile exchange";
  if (label.includes("Vault")) return "Textile exchange (pool)";
  return label;
}

function TechDetails({ v }: { v: WalletView }) {
  const s = v.session!;
  return (
    <details className="py-6 text-sm text-ink-muted">
      <summary className="cursor-pointer font-medium text-charcoal">Technical details</summary>
      <div className="mt-3 space-y-2">
        <p>Your wallet is an Altana smart wallet on Celo, secured by your passkey. monera holds a separate session key whose spending cap, allowed contracts and expiry are enforced by your wallet&apos;s contract. The safety check reads them with the contract&apos;s own <span className="font-mono">canExecute</span>, <span className="font-mono">canExecutePackedInfos</span>, <span className="font-mono">spendInfos</span> and <span className="font-mono">getKeys</span>.</p>
        <p>Rates and settlement come from Textile FX (RFQ). The minimum rate, kept balance and per-conversion maximum are enforced by monera&apos;s server before each signature, and re-checked right before the conversion is sent.</p>
        <div className="break-all font-mono text-xs">
          <p>session key address: {s.sessionAddress}</p>
          <p>account key hash: {s.keyHash}</p>
          <p>status: {s.automation?.state} · on-chain present: {String(s.onChainPresent)}</p>
        </div>
      </div>
    </details>
  );
}
