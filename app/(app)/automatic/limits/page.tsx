"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { RequireWallet } from "@/components/wallet/require-wallet";
import { useWallet } from "@/components/wallet/wallet-provider";
import type { WalletView } from "@/components/wallet/types";
import { PageHeader, SectionTitle } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { useCorridors } from "@/components/landing/live-corridors";
import { fmtRate } from "@/lib/utils";
import { OpenTabNotice } from "@/components/agent/open-tab-notice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Notice } from "@/components/shared/notice";
import { savePrefs } from "@/components/conversion/currency-picker";
import { agentStatus } from "@/components/agent/status";
import type { PreparedSession } from "@/lib/altana/browser";
import { fmtAtomic, summarizeGrantQuote, type GrantQuoteLike } from "@/lib/altana/grant-fee";
import { USDT_FEE_TOKEN } from "@/lib/altana/fees";

const DURATIONS = [
  { h: 24, label: "1 day" },
  { h: 24 * 7, label: "7 days" },
  { h: 24 * 30, label: "30 days" },
];


export default function Limits() {
  return <RequireWallet>{(v) => <Inner v={v} />}</RequireWallet>;
}

function Inner({ v }: { v: WalletView }) {
  const st = agentStatus(v.session);
  if (st.key === "on" || st.key === "paused")
    return (
      <div className="mx-auto max-w-lg py-12 text-center">
        <h1 className="text-2xl font-semibold text-petrol">Automatic conversion is already on</h1>
        <p className="mt-2 text-sm text-ink-muted">To change your limits, stop it first and set it up again.</p>
        <Button asChild className="mt-6"><Link href="/automatic">Go to automatic conversion</Link></Button>
      </div>
    );
  return <Form v={v} />;
}

function Form({ v }: { v: WalletView }) {
  const { stored, refresh } = useWallet();
  const router = useRouter();
  const sym = v.corridor?.tokenSymbol ?? "local";
  const [cap, setCap] = useState("50");
  const [period, setPeriod] = useState<"day" | "week">("day");
  const [hours, setHours] = useState(24 * 7);
  const [floor, setFloor] = useState(v.prefs.rateFloor);
  const [min, setMin] = useState(v.prefs.minConvertAmount);
  const [max, setMax] = useState(v.prefs.maxConvertAmount);
  const [partial, setPartial] = useState(v.prefs.allowPartial);
  const [keep, setKeep] = useState(v.prefs.keepAmount && v.prefs.keepAmount !== "0" ? v.prefs.keepAmount : "1");
  const [stage, setStage] = useState<"form" | "review" | "signing" | "verifying">("form");
  const [prep, setPrep] = useState<PreparedSession | null>(null);
  const [cost, setCost] = useState<GrantQuoteLike | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [askOpenTab, setAskOpenTab] = useState(false);
  const duration = DURATIONS.find((d) => d.h === hours)?.label ?? "";
  const { data: live } = useCorridors();
  const estimate = live?.availability.find((a) => a.corridorId === v.prefs.corridorId)?.indicativeRate ?? null;
  const approx = (usdt: string) => (estimate && Number(usdt) > 0 ? `≈ ${fmtRate(Number(usdt) * estimate)} ${sym} at today's estimated rate` : null);
  const currency = v.corridor ? `${sym} (${v.corridor.currencyName})` : sym;

  async function review() {
    setErr(null);
    const problem = checkInputs({ floor, min, max, cap, keep });
    if (problem) return setErr(problem);
    try {
      await savePrefs({ corridorId: v.prefs.corridorId, rateFloor: floor.trim(), autoConvert: true, minConvertAmount: min, maxConvertAmount: max, allowPartial: partial, keepAmount: keep, notifyEmail: v.prefs.notifyEmail });
    } catch (e) {
      return setErr(e instanceof Error ? e.message : String(e));
    }
    const r = await fetch("/api/session/prepare", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ spendCap: cap, period, durationHours: hours, x402Budget: "0" }) });
    const j = await r.json();
    if (!r.ok) return setErr(j.issues ? "Please check the amounts you entered." : j.error);
    setPrep(j);
    setStage("review");
    window.scrollTo({ top: 0, behavior: "smooth" });
    if (!stored) return;
    try {
      const b = await import("@/lib/altana/browser");
      const q = await b.quoteGrant(stored, j);
      setCost(JSON.parse(JSON.stringify(q, (_k, val) => (typeof val === "bigint" ? val.toString() : val))));
    } catch {
      setCost(null);
      setErr("We couldn't get the setup fee right now. Please try again in a moment.");
    }
  }

  async function approve() {
    if (!prep || !stored) return setErr("This device doesn't have your wallet's passkey. Open your wallet on this device first.");
    setErr(null);
    setStage("signing");
    try {
      const b = await import("@/lib/altana/browser");
      const res = await b.grantSession(stored, prep);
      if (res.status !== "granted") throw new Error("The approval didn't complete on the network. Nothing was changed.");
      setStage("verifying");
      for (let i = 0; i < 8; i++) {
        const r = await fetch("/api/session/activate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: prep.sessionId, transactionHash: res.transactionHash }) });
        if (r.ok) {
          await refresh();
          router.push("/automatic");
          return;
        }
        const j = await r.json().catch(() => ({}));
        if (r.status === 404) {
          // The server lost the pending record (non-durable storage). Restore it from this page's copy; the server re-verifies it on Celo.
          const p2 = prep as typeof prep & { keyNonce: string; spendCapAtomic: string; spendPeriod: string; x402BudgetAtomic: string; createdAt: string };
          const rr = await fetch("/api/session/restore", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: p2.sessionId, keyNonce: p2.keyNonce, spendCapAtomic: p2.spendCapAtomic, spendPeriod: p2.spendPeriod, expiry: p2.expiry, x402BudgetAtomic: p2.x402BudgetAtomic, x402SpentAtomic: "0", grantTxHash: res.transactionHash, createdAt: p2.createdAt, paused: false }) });
          if (rr.ok) {
            await refresh();
            router.push("/automatic");
            return;
          }
          if (rr.status !== 409 && rr.status !== 503) throw new Error(((await rr.json().catch(() => ({}))) as { error?: string }).error ?? "We couldn't confirm the approval.");
        } else if (r.status !== 409 && r.status !== 503) throw new Error(j.error ?? "We couldn't confirm the approval.");
        await new Promise((ok) => setTimeout(ok, 3000));
      }
      throw new Error("Your approval was sent but isn't confirmed on the network yet. Refresh this page in a minute.");
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setErr(/NotAllowedError|cancel/i.test(m) ? "You cancelled. Nothing was changed." : m);
      setStage("review");
    }
  }

  const fee = cost ? summarizeGrantQuote(cost, USDT_FEE_TOKEN) : null;

  if (stage !== "form" && prep) {
    const expires = new Date(prep.expiry * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    return (
      <div className="mx-auto max-w-2xl">
        <OpenTabNotice open={askOpenTab} onCancel={() => setAskOpenTab(false)} onContinue={() => { setAskOpenTab(false); void approve(); }} />
        <PageHeader eyebrow="Review" title="Check before you turn it on">This is exactly what you&apos;re allowing. Nothing changes until you confirm with Face ID, your fingerprint or your device PIN.</PageHeader>

        <dl className="divide-y rule border-y rule text-[15px]">
          <Row k="You receive" v="USDT on the Celo network" />
          <Row k="monera converts it into" v={currency} />
          <Row k="The lowest exchange rate you'll accept" v={floor ? `${fmtRate(Number(floor))} ${sym} per 1 USDT` : "Any confirmed rate"} note={floor ? "If the confirmed rate is lower, monera waits." : undefined} />
          <Row k="Always keep in your wallet" v={`${keep} USDT`} note="Plus a little for network fees." />
          <Row k="Only converts when you have at least" v={`${min} USDT`} />
          <Row k="The most it converts at once" v={`${max} USDT`} />
          <Row k="Partial conversions" v={partial ? "Allowed" : "Not allowed"} note={partial ? "If only part can be exchanged, that part is converted now and the rest later." : "monera waits until the full amount can be exchanged."} />
          <Row k="Automatic conversion expires" v={expires} note={`After ${duration}. You can stop it sooner.`} />
          <Row k="The most your wallet lets monera convert" v={`${cap} USDT per ${period}`} note="Your wallet itself refuses anything above this. Network fees count toward it." badge />
        </dl>

        <div className="mt-8 grid gap-8 sm:grid-cols-2">
          <div>
            <SectionTitle>monera can&apos;t</SectionTitle>
            <ul className="space-y-2 text-sm text-ink-muted">
              <li>Send your money to anyone.</li>
              <li>Go above the limits above or change them.</li>
              <li>Use your passkey or open your wallet.</li>
            </ul>
          </div>
          <div>
            <SectionTitle>You stay in control</SectionTitle>
            <ControlList />
          </div>
        </div>

        <section aria-labelledby="fees" className="mt-8 border-y rule py-4 text-sm">
          <h2 id="fees" className="text-xs uppercase tracking-[0.14em] text-ink-muted">Fees to turn this on</h2>
          <dl className="mt-2 divide-y rule">
            <div className="flex justify-between gap-4 py-2"><dt className="text-ink-muted">One-time wallet registration<span className="block text-xs">Altana&apos;s registration, paid once per wallet, only in CELO.</span></dt><dd className="font-mono" data-testid="registration-fee">{fee ? (fee.registrationWei > 0n ? `${fmtAtomic(fee.registrationWei, 18, 2)} CELO` : "None — already registered") : err ? "Unavailable" : "Checking…"}</dd></div>
            <div className="flex justify-between gap-4 py-2"><dt className="text-ink-muted">Network fee for this approval</dt><dd className="font-mono" data-testid="network-fee">{fee ? (fee.networkFeeUsdtAtomic !== null ? `${fmtAtomic(fee.networkFeeUsdtAtomic, 6)} USDT` : "Not quoted") : err ? "Unavailable" : "Checking…"}</dd></div>
            {fee?.needs.map((n) => (
              <div key={n.symbol} className="flex justify-between gap-4 py-2"><dt className="text-ink-muted">Your {n.symbol}</dt><dd className={`font-mono ${n.sufficient ? "" : "text-danger"}`}>{fmtAtomic(n.balance, n.decimals, 2)} {n.symbol}{n.sufficient ? "" : ` (needs ${fmtAtomic(n.needed, n.decimals, 2)})`}</dd></div>
            ))}
          </dl>
          <p className="mt-2 text-xs text-ink-muted">Separate from conversion fees: each conversion&apos;s exchange fee is included in its confirmed rate, and its network fee (a few cents) is paid in USDT. We don&apos;t show a USDT value for CELO because monera has no reliable CELO price source.</p>
        </section>
        {fee && !fee.ok && <Notice tone="warn" title="Add funds first" className="mt-4">{fee.needs.filter((n) => !n.sufficient).map((n) => `${n.symbol}: you need ${fmtAtomic(n.needed, n.decimals, 2)}, you have ${fmtAtomic(n.balance, n.decimals, 2)}.`).join(" ")} Send it on the Celo network to your wallet address, then review again.</Notice>}

        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <Button size="lg" className="w-full sm:w-auto" onClick={() => (v.storage.durable ? approve() : setAskOpenTab(true))} disabled={stage === "signing" || stage === "verifying" || !fee || !fee.ok}>
            {stage === "signing" ? "Confirm on your device…" : stage === "verifying" ? "Confirming on Celo…" : "Confirm and turn on"}
          </Button>
          <Button size="lg" variant="outline" className="w-full sm:w-auto" disabled={stage === "signing" || stage === "verifying"} onClick={() => { setStage("form"); setPrep(null); setCost(null); }}>Change settings</Button>
        </div>
        {err && <Notice tone="danger" className="mt-4">{err}</Notice>}

        <details className="mt-8 text-xs text-ink-muted">
          <summary className="cursor-pointer">Technical details</summary>
          <div className="mt-2 space-y-1 break-all font-mono">
            <p>session key: {prep.sessionAddress}</p>
            <p>expiry (unix): {prep.expiry}</p>
            {prep.permissions.calls.map((c, i) => <p key={i}>call: {"to" in c ? c.to : "*"} {"signature" in c && c.signature ? c.signature : "(any function)"}</p>)}
            {prep.permissions.spend.map((s, i) => <p key={i}>spend limit: {s.limit} atomic {s.token} per {s.period}</p>)}
          </div>
        </details>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader eyebrow="Automatic conversion" title="Choose your conversion limits">Set the conditions monera must meet before it converts. You&apos;ll see a summary to check before anything is turned on.</PageHeader>

      <div className="mb-10 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 border-b rule pb-5">
        <p className="text-[15px] text-charcoal">You receive <strong>USDT</strong>. monera converts it into <strong>{currency}</strong>.</p>
        <Link href="/settings" className="text-sm text-teal-700 underline underline-offset-4">Change currency</Link>
        <p className="w-full text-sm text-ink-muted">{estimate ? <>Today&apos;s estimated rate: 1 USDT ≈ <span className="font-medium text-charcoal">{fmtRate(estimate)}</span> {sym}. The exact rate is confirmed at the moment of each conversion.</> : "Checking today's estimated rate…"}</p>
      </div>

      <section aria-labelledby="when" className="space-y-8">
        <h2 id="when" className="text-lg font-semibold text-petrol">When monera converts</h2>
        <Field id="floor" label="The lowest exchange rate you'll accept" help="If the confirmed rate is lower than this, monera waits and checks again later. Leave it empty to accept any confirmed rate." unit={`${sym} per 1 USDT`}>
          <Input id="floor" inputMode="decimal" placeholder="No minimum" value={floor} onChange={(e) => setFloor(e.target.value.trim())} />
        </Field>
        <Field id="keep" label="Always keep this much USDT in your wallet" help="monera never converts this part, and also leaves a little for network fees. Use 0 to convert everything." unit="USDT">
          <Input id="keep" inputMode="decimal" value={keep} onChange={(e) => setKeep(e.target.value.trim())} />
        </Field>
        <Field id="min" label="Only convert when you have at least this amount" help="Smaller balances wait until more USDT arrives. The exchange can't convert less than 1 USDT." unit="USDT" extra={approx(min)}>
          <Input id="min" inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value.trim())} />
        </Field>
        <Field id="max" label="The most monera can convert at once" help="If you have more than this, monera converts it in several steps." unit="USDT" extra={approx(max)}>
          <Input id="max" inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value.trim())} />
        </Field>
        <div className="flex items-start justify-between gap-6">
          <div>
            <p className="text-sm font-medium text-charcoal" id="partial-label">Convert whatever amount is available, even if the full amount cannot be exchanged</p>
            <p className="mt-1 text-sm text-ink-muted">{partial ? "On: if the exchange can only take part of your balance, monera converts that part now and tries the rest later." : "Off: monera waits until the full amount can be exchanged at once."}</p>
          </div>
          <Switch checked={partial} onChange={setPartial} label="Convert whatever amount is available, even if the full amount cannot be exchanged" />
        </div>
      </section>

      <section aria-labelledby="wallet-limits" className="mt-12 space-y-8 border-t rule pt-10">
        <div className="flex flex-wrap items-center gap-3">
          <h2 id="wallet-limits" className="text-lg font-semibold text-petrol">Limits your wallet enforces</h2>
          <Badge tone="petrol">Your wallet</Badge>
        </div>
        <p className="-mt-5 text-sm text-ink-muted">These are written into your wallet on the Celo network. Your wallet refuses anything outside them, even if monera asked.</p>
        <Field id="cap" label={`The most monera can convert in total, per ${period}`} help={`Across all conversions, monera can't convert more than ${cap || "this"} USDT per ${period}. Small network fees count toward it. The limit resets at the start of each ${period} (UTC).`} unit="USDT" extra={approx(cap)}>
          <Input id="cap" inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value.trim())} />
        </Field>
        <div className="-mt-4 flex gap-2" role="group" aria-label="Limit period">
          {(["day", "week"] as const).map((p) => <Button key={p} size="sm" type="button" variant={period === p ? "dark" : "outline"} aria-pressed={period === p} onClick={() => setPeriod(p)}>Per {p}</Button>)}
        </div>
        <div>
          <p className="text-sm font-medium text-charcoal">How long automatic conversion stays on</p>
          <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Duration">
            {DURATIONS.map((d) => <Button key={d.h} size="sm" type="button" variant={hours === d.h ? "dark" : "outline"} aria-pressed={hours === d.h} onClick={() => setHours(d.h)}>{d.label}</Button>)}
          </div>
          <p className="mt-2 text-sm text-ink-muted">After {duration}, monera can no longer convert until you turn it on again. You can stop it sooner.</p>
        </div>
      </section>


      <section aria-labelledby="control" className="mt-12 border-t rule pt-10">
        <h2 id="control" className="text-lg font-semibold text-petrol">You stay in control</h2>
        <div className="mt-3"><ControlList /></div>
      </section>

      <div className="mt-10">
        <Button size="lg" className="w-full sm:w-auto" onClick={review}>Review before turning on</Button>
        {err && <Notice tone="danger" className="mt-4">{err}</Notice>}
      </div>
    </div>
  );
}

/** Plain checks before calling the server, so mistakes are explained in words. The server still enforces its own rules. */
function checkInputs(i: { floor: string; min: string; max: string; cap: string; keep: string }): string | null {
  const num = (x: string) => (/^\d+(\.\d+)?$/.test(x) ? Number(x) : NaN);
  if (i.floor && !(num(i.floor) > 0)) return "The lowest exchange rate must be a number, like 1400, or left empty.";
  if (!(num(i.min) >= 1)) return "The minimum amount must be at least 1 USDT.";
  if (!(num(i.max) > 0)) return "Enter the most monera can convert at once, in USDT.";
  if (num(i.min) > num(i.max)) return "The minimum amount can't be more than the most monera converts at once.";
  if (!(num(i.cap) >= 1)) return "Your wallet's total limit must be at least 1 USDT.";
  if (num(i.min) > num(i.cap)) return "Your wallet's total limit is below your minimum amount, so monera could never convert. Raise the total limit or lower the minimum.";
  if (!(num(i.keep) >= 0)) return "The amount to keep must be a number of USDT, or 0.";
  return null;
}

function ControlList() {
  return (
    <ul className="space-y-2 text-sm text-ink-muted">
      <li>You can change these settings or stop automatic conversion at any time.</li>
      <li>monera only converts when every condition you set is met.</li>
      <li>You keep receiving payments whether automatic conversion is on or off.</li>
      <li>Stopping it doesn&apos;t reverse conversions that have already happened.</li>
    </ul>
  );
}

function Field({ id, label, help, unit, extra, children }: { id: string; label: string; help: string; unit: string; extra?: string | null; children: React.ReactNode }) {
  return (
    <div>
      <Label htmlFor={id} className="text-sm font-medium text-charcoal">{label}</Label>
      <div className="mt-2 flex items-center gap-3">
        <div className="w-full max-w-[14rem]">{children}</div>
        <span className="text-sm text-ink-muted">{unit}</span>
      </div>
      {extra && <p className="mt-1.5 text-xs text-teal-700">{extra}</p>}
      <p className="mt-1.5 text-sm text-ink-muted">{help}</p>
    </div>
  );
}

function Row({ k, v, note, badge }: { k: string; v: string; note?: string; badge?: boolean }) {
  return (
    <div className="grid gap-1 py-3.5 sm:grid-cols-[1fr_auto] sm:gap-6">
      <dt className="text-ink-muted">{k}{badge && <Badge tone="petrol" className="ml-2 align-middle text-[10px]">Your wallet</Badge>}</dt>
      <dd className="sm:text-right">
        <span className="font-medium text-charcoal">{v}</span>
        {note && <p className="mt-0.5 text-xs text-ink-muted">{note}</p>}
      </dd>
    </div>
  );
}
