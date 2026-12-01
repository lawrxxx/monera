"use client";
import { ActivationNotice } from "@/components/wallet/activation-notice";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowDownToLine, ArrowRight, RefreshCw, Zap } from "lucide-react";
import { RequireWallet } from "@/components/wallet/require-wallet";
import { useWallet } from "@/components/wallet/wallet-provider";
import type { WalletView } from "@/components/wallet/types";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { CopyButton } from "@/components/shared/copy-button";
import { SectionTitle } from "@/components/shared/page-header";
import { Timeline } from "@/components/activity/timeline";
import { useActivity } from "@/components/activity/use-activity";
import { fmtUnits, fmtRate, shortAddress } from "@/lib/utils";
import { agentStatus } from "@/components/agent/status";
import { sessionCall } from "@/components/agent/session-call";

export default function Dashboard() {
  return <RequireWallet>{(v) => <DashboardInner v={v} />}</RequireWallet>;
}

function DashboardInner({ v }: { v: WalletView }) {
  const { refresh } = useWallet();
  const { data, reload } = useActivity();
  const c = v.corridor;
  const st = agentStatus(v.session);
  const usdt = BigInt(v.balances.usdtAtomic ?? "0");
  const local = BigInt(v.balances.localAtomic ?? "0");
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  // While this page is open and automatic conversion is on, check for new payments every minute.
  const ticking = useRef(false);
  useEffect(() => {
    if (st.key !== "on") return;
    const t = setInterval(async () => {
      if (ticking.current) return;
      ticking.current = true;
      await sessionCall(v.wallet, "/api/agent/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ trigger: "auto" }) }).catch(() => undefined);
      ticking.current = false;
      await Promise.all([refresh(), reload()]);
    }, 60_000);
    return () => clearInterval(t);
  }, [st.key, refresh, reload, v.wallet]);

  const next = (() => {
    if (st.key === "expired") return { text: "Automatic conversion has expired. Turn it on again to keep converting new payments.", cta: { href: "/automatic", label: "Turn it on again" } };
    if (usdt === 0n && local === 0n) return { text: "Share your receiving address with whoever is paying you. Your first payment will appear here.", cta: { href: "/receive", label: "Receive money" } };
    if (usdt > 0n && st.key !== "on") return { text: `You have ${fmtUnits(v.balances.usdtAtomic, 6)} USDT waiting. Convert it now, or let monera convert payments automatically.`, cta: { href: "/convert", label: "Convert now" } };
    if (st.key === "on") return { text: "You're all set. monera converts new payments into your currency when your rules are met.", cta: null };
    return { text: "Your money is in your preferred currency. New USDT payments will wait until you convert them or turn on automatic conversion.", cta: { href: "/automatic", label: "Turn on automatic conversion" } };
  })();

  return (
    <div className="space-y-10">
      {v.activation?.activated === false && <div className="[&>section]:mb-0"><ActivationNotice v={v} /></div>}
      <section aria-label="Your money" className="grid gap-px overflow-hidden border rule bg-charcoal/10 md:grid-cols-2">
        <div className="bg-petrol p-6 text-ivory sm:p-8">
          <p className="text-xs uppercase tracking-[0.14em] text-ivory/60">Your {c?.currencyName ?? "local currency"}</p>
          <p className="num mt-3 break-words font-mono text-[38px] font-medium leading-none tracking-tight sm:text-[48px]">
            {c ? fmtUnits(v.balances.localAtomic, c.tokenDecimals) : "—"}
            <span className="ml-2 text-lg text-lime">{c?.tokenSymbol ?? ""}</span>
          </p>
          <p className="mt-3 text-sm text-ivory/60">Converted money, held in your wallet</p>
        </div>
        <div className="bg-white p-6 sm:p-8">
          <p className="text-xs uppercase tracking-[0.14em] text-ink-muted">Waiting to be converted</p>
          <p className="num mt-3 font-mono text-[38px] font-medium leading-none tracking-tight text-charcoal sm:text-[48px]">
            {fmtUnits(v.balances.usdtAtomic, 6)}
            <span className="ml-2 text-lg text-ink-muted">USDT</span>
          </p>
          <p className="mt-3 text-sm text-ink-muted">US dollar stablecoin you&apos;ve received</p>
        </div>
      </section>

      <section aria-label="Automatic conversion and next step" className="grid gap-8 md:grid-cols-[1fr_1.2fr]">
        <div className="border-y rule py-5">
          <div className="flex items-center justify-between gap-3">
            <p className="font-medium text-charcoal">Automatic conversion</p>
            <Badge tone={st.tone}>{st.label}</Badge>
          </div>
          <p className="mt-2 text-sm text-ink-muted">{st.detail}</p>
          {v.session?.authority && st.key === "on" && (
            <p className="mt-3 text-sm text-charcoal">
              Can still convert <span className="num font-mono">{fmtUnits(v.session.authority.remaining, 6)}</span> of {fmtUnits(v.session.authority.limit, 6)} USDT this {v.session.spendPeriod}.
            </p>
          )}
          <Link href="/automatic" className="mt-3 inline-block text-sm text-petrol underline underline-offset-4">
            {st.key === "on" || st.key === "paused" ? "Manage" : "Turn on automatic conversion"}
          </Link>
        </div>
        <div className="border-y rule py-5">
          <p className="font-medium text-charcoal">What to do next</p>
          <p className="mt-2 text-sm text-ink-muted">{next.text}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            {next.cta && (
              <Button asChild variant="dark">
                <Link href={next.cta.href}>{next.cta.label} <ArrowRight /></Link>
              </Button>
            )}
            {st.key === "on" && usdt >= 1_000_000n && (
              <Button
                variant="dark"
                disabled={running}
                onClick={async () => {
                  setRunning(true);
                  setResult(null);
                  const r = await sessionCall(v.wallet, "/api/agent/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ trigger: "manual" }) });
                  const j = await r.json().catch(() => ({}));
                  setResult(j.reason ?? j.error ?? "Something went wrong. Please try again.");
                  setRunning(false);
                  await Promise.all([refresh(), reload()]);
                }}
              >
                <RefreshCw className={running ? "animate-spin" : ""} /> {running ? "Converting… this can take a minute" : "Convert now"}
              </Button>
            )}
          </div>
          {result && <p className="mt-3 text-sm text-charcoal" role="status">{result}</p>}
        </div>
      </section>

      <section aria-label="Quick actions" className="grid grid-cols-3 gap-px overflow-hidden border rule bg-charcoal/10 text-sm">
        <QuickAction href="/receive" icon={<ArrowDownToLine className="size-4" />} label="Receive money" />
        <QuickAction href="/convert" icon={<RefreshCw className="size-4" />} label="Convert now" />
        <QuickAction href="/automatic" icon={<Zap className="size-4" />} label="Automatic" />
      </section>

      <section className="grid gap-10 lg:grid-cols-[1fr_1.3fr]">
        <div className="space-y-10">
          <div>
            <SectionTitle aside={<Link href="/receive" className="text-xs text-petrol underline-offset-4 hover:underline">Show QR code</Link>}>Your receiving address</SectionTitle>
            <div className="border-y rule py-4">
              <p className="font-mono text-[13px] text-charcoal sm:hidden">{shortAddress(v.wallet, 10, 8)}</p>
              <p className="hidden break-all font-mono text-[13px] text-charcoal sm:block">{v.wallet}</p>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <CopyButton value={v.wallet} label="Copy address" />
                <span className="text-xs text-ink-muted">Celo network · USDT only</span>
              </div>
            </div>
          </div>
          <div>
            <SectionTitle aside={<Link href="/settings" className="text-xs text-petrol underline-offset-4 hover:underline">Change</Link>}>Your preferences</SectionTitle>
            <dl className="divide-y rule border-y rule text-sm">
              <Row k="Preferred currency" v={c ? `${c.tokenSymbol} (${c.country})` : "Not chosen"} />
              <Row k="Minimum exchange rate" v={v.prefs.rateFloor ? `${fmtRate(Number(v.prefs.rateFloor))} ${c?.tokenSymbol ?? ""} per USDT` : "Any confirmed rate"} />
              <Row k="Amount per conversion" v={`${v.prefs.minConvertAmount} to ${v.prefs.maxConvertAmount} USDT`} />
            </dl>
          </div>
        </div>
        <div>
          <SectionTitle aside={<Link href="/activity" className="text-xs text-petrol underline-offset-4 hover:underline">See all</Link>}>Recent activity</SectionTitle>
          {data ? <Timeline events={data.events.slice(0, 6)} compact /> : <p className="py-6 text-sm text-ink-muted" role="status">Loading activity…</p>}
        </div>
      </section>
    </div>
  );
}

function QuickAction({ href, icon, label }: { href: string; icon: React.ReactNode; label: string }) {
  return (
    <Link href={href} className="flex flex-col items-center gap-2 bg-ivory px-2 py-4 text-center text-charcoal hover:bg-white sm:flex-row sm:justify-center">
      <span className="text-petrol">{icon}</span>
      {label}
    </Link>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-2.5">
      <dt className="text-ink-muted">{k}</dt>
      <dd className="text-right text-charcoal">{v}</dd>
    </div>
  );
}
