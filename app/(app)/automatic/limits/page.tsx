"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { RequireWallet } from "@/components/wallet/require-wallet";
import { useWallet } from "@/components/wallet/wallet-provider";
import type { WalletView } from "@/components/wallet/types";
import { PageHeader, SectionTitle } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Notice } from "@/components/shared/notice";
import { savePrefs } from "@/components/conversion/currency-picker";
import { agentStatus } from "@/components/agent/status";
import type { PreparedSession } from "@/lib/altana/browser";

const DURATIONS = [
  { h: 24, label: "1 day" },
  { h: 24 * 7, label: "7 days" },
  { h: 24 * 30, label: "30 days" },
];

interface QuoteLine { feeToken?: string; token?: string; symbol?: string; decimals?: number; needed?: string; balance?: string; sufficient?: boolean; reason?: string }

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
  const [budget, setBudget] = useState(v.services.verification ? "0.10" : "0");
  const [stage, setStage] = useState<"form" | "review" | "signing" | "verifying">("form");
  const [prep, setPrep] = useState<PreparedSession | null>(null);
  const [cost, setCost] = useState<{ lines: QuoteLine[]; balances: QuoteLine[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const duration = DURATIONS.find((d) => d.h === hours)?.label ?? "";

  async function review() {
    setErr(null);
    try {
      await savePrefs({ corridorId: v.prefs.corridorId, rateFloor: floor.trim(), autoConvert: true, minConvertAmount: min, maxConvertAmount: max, allowPartial: partial, notifyEmail: v.prefs.notifyEmail });
    } catch (e) {
      return setErr(e instanceof Error ? e.message : String(e));
    }
    const r = await fetch("/api/session/prepare", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ spendCap: cap, period, durationHours: hours, x402Budget: budget || "0" }) });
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

  const fee = (() => {
    const l = cost?.lines[0];
    const reason = cost?.lines.find((x) => x.reason)?.reason;
    const bal = cost?.balances[0];
    const fmt = (a?: string, d?: number) => (a && d !== undefined ? (Number(a) / 10 ** d).toLocaleString("en-US", { maximumFractionDigits: 4 }) : "—");
    const total = reason?.match(/needs about ([\d.]+) (\w+)/);
    return { amount: total ? `${Number(total[1]).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${total[2]}` : l ? `${fmt(l.needed, bal?.decimals)} ${bal?.symbol ?? ""}` : "—", balance: bal ? `${fmt(bal.balance, bal.decimals)} ${bal.symbol}` : "—", ok: cost ? cost.balances.every((b) => b.sufficient) : false };
  })();

  if (stage !== "form" && prep)
    return (
      <>
        <PageHeader eyebrow="Review" title="Check before you approve">Here&apos;s exactly what you&apos;re allowing. You confirm once with Face ID, your fingerprint or your device PIN.</PageHeader>
        <div className="grid gap-10 lg:grid-cols-[1.2fr_1fr]">
          <ul className="divide-y rule border-y rule text-[15px]">
            <li className="py-4">monera can convert up to <strong>{cap} USDT per {period}</strong>.</li>
            <li className="py-4">It converts into <strong>{sym}</strong>, only through the Textile exchange.</li>
            <li className="py-4">{floor ? <>If the exchange rate falls below <strong>{floor} {sym} per USDT</strong>, monera waits.</> : "It accepts any confirmed exchange rate."}</li>
            <li className="py-4">Each conversion is between <strong>{min} and {max} USDT</strong>{partial ? "; it may convert part of your balance if that's all that can be exchanged." : "."}</li>
            <li className="py-4">It can spend up to <strong>{budget || "0"} USDT</strong> in total on verification services.</li>
            <li className="py-4">Automatic conversion stays on for <strong>{duration}</strong>.</li>
            <li className="py-4">It <strong>can&apos;t</strong> send your money to anyone, change these limits or touch your passkey.</li>
            <li className="py-4">You can stop automatic conversion whenever you want. Your wallet keeps receiving payments either way.</li>
          </ul>
          <div className="space-y-5">
            <div className="border-y rule py-4 text-sm">
              <p className="text-xs uppercase tracking-[0.14em] text-ink-muted">One-time setup fee</p>
              <div className="mt-2 flex justify-between"><span className="text-ink-muted">Fee</span><span className="font-mono">{cost ? fee.amount : err ? "Unavailable" : "Checking…"}</span></div>
              <div className="mt-1 flex justify-between"><span className="text-ink-muted">You have</span><span className={`font-mono ${cost && !fee.ok ? "text-danger" : ""}`}>{fee.balance}</span></div>
              <p className="mt-2 text-xs text-ink-muted">Paid in CELO, the Celo network&apos;s own currency, to record monera&apos;s limited access on the network.</p>
            </div>
            {cost && !fee.ok && <Notice tone="warn" title="Add CELO first">Send CELO on the Celo network to your wallet address, then come back and review again.</Notice>}
            <div className="flex flex-wrap gap-3">
              <Button size="lg" onClick={approve} disabled={stage === "signing" || stage === "verifying" || !cost || !fee.ok}>
                {stage === "signing" ? "Approve on your device…" : stage === "verifying" ? "Confirming on Celo…" : "Approve"}
              </Button>
              <Button size="lg" variant="outline" disabled={stage === "signing" || stage === "verifying"} onClick={() => { setStage("form"); setPrep(null); setCost(null); }}>Change limits</Button>
            </div>
            {err && <Notice tone="danger">{err}</Notice>}
            <details className="text-xs text-ink-muted">
              <summary className="cursor-pointer">Technical details</summary>
              <div className="mt-2 space-y-1 break-all font-mono">
                <p>session key: {prep.sessionAddress}</p>
                <p>expiry (unix): {prep.expiry}</p>
                {prep.permissions.calls.map((c, i) => <p key={i}>call: {"to" in c ? c.to : "*"} {"signature" in c && c.signature ? c.signature : "(any function)"}</p>)}
                {prep.permissions.spend.map((s, i) => <p key={i}>spend limit: {s.limit} atomic {s.token} per {s.period}</p>)}
              </div>
            </details>
          </div>
        </div>
      </>
    );

  return (
    <>
      <PageHeader eyebrow="Automatic conversion" title="Choose your conversion limits">You decide how much monera can convert, at what rate, and for how long.</PageHeader>
      <div className="grid gap-10 lg:grid-cols-2">
        <section className="space-y-6">
          <SectionTitle>How much</SectionTitle>
          <Field id="cap" label="Maximum amount monera can convert" help={`monera can convert up to ${cap || "…"} USDT per ${period}. Network fees come out of this amount too.`}>
            <div className="flex gap-2">
              <Input id="cap" inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value.trim())} />
              <span className="self-center text-sm text-ink-muted">USDT</span>
            </div>
          </Field>
          <Field label="How often that limit applies" help="The limit resets at the start of each day or week (UTC).">
            <div className="flex gap-2">
              {(["day", "week"] as const).map((p) => <Button key={p} size="sm" type="button" variant={period === p ? "dark" : "outline"} onClick={() => setPeriod(p)}>Per {p}</Button>)}
            </div>
          </Field>
          <Field label="How long automatic conversion stays on" help={`Automatic conversion stays on for ${duration}. You can stop it sooner.`}>
            <div className="flex gap-2">
              {DURATIONS.map((d) => <Button key={d.h} size="sm" type="button" variant={hours === d.h ? "dark" : "outline"} onClick={() => setHours(d.h)}>{d.label}</Button>)}
            </div>
          </Field>
          <Field id="budget" label="Budget for verification services" help={v.services.verification ? "Before converting, monera can pay a small fee (0.01 USDT) for a safety check. This is the most it can spend on these in total." : "Paid safety checks aren't available on this site yet, so this can stay at 0."}>
            <div className="flex gap-2">
              <Input id="budget" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value.trim())} />
              <span className="self-center text-sm text-ink-muted">USDT</span>
            </div>
          </Field>
        </section>
        <section className="space-y-6">
          <SectionTitle>When to convert</SectionTitle>
          <Field id="floor" label={`Minimum exchange rate (${sym} per USDT)`} help="If the exchange rate falls below your minimum, monera waits. Leave empty to accept any confirmed rate.">
            <Input id="floor" inputMode="decimal" placeholder="No minimum" value={floor} onChange={(e) => setFloor(e.target.value.trim())} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="min" label="Minimum per conversion" help="monera waits until you have at least this much.">
              <Input id="min" inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value.trim())} />
            </Field>
            <Field id="max" label="Maximum per conversion" help="Larger balances are converted in steps.">
              <Input id="max" inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value.trim())} />
            </Field>
          </div>
          <div className="flex items-start justify-between gap-6">
            <div>
              <p className="text-sm font-medium">Allow partial conversions</p>
              <p className="mt-0.5 text-xs text-ink-muted">If only part of your balance can be exchanged right now, convert that part and the rest later.</p>
            </div>
            <Switch checked={partial} onChange={setPartial} label="Allow partial conversions" />
          </div>
          <div className="pt-2">
            <Button size="lg" className="w-full sm:w-auto" onClick={review}>Review</Button>
            {err && <Notice tone="danger" className="mt-4">{err}</Notice>}
          </div>
        </section>
      </div>
    </>
  );
}

function Field({ id, label, help, children }: { id?: string; label: string; help: string; children: React.ReactNode }) {
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <div className="mt-1.5">{children}</div>
      <p className="mt-1.5 text-xs text-ink-muted">{help}</p>
    </div>
  );
}
