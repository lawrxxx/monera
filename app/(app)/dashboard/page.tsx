"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, RefreshCw } from "lucide-react";
import { RequireWallet } from "@/components/wallet/require-wallet";
import { useWallet } from "@/components/wallet/wallet-provider";
import type { WalletView } from "@/components/wallet/types";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { CopyButton } from "@/components/shared/copy-button";
import { SectionTitle } from "@/components/shared/page-header";
import { Notice } from "@/components/shared/notice";
import { Timeline } from "@/components/activity/timeline";
import { useActivity } from "@/components/activity/use-activity";
import { fmtUnits, fmtRate } from "@/lib/utils";
import { agentStatus } from "@/components/agent/status";

export default function Dashboard() {
  return <RequireWallet>{(v) => <DashboardInner v={v} />}</RequireWallet>;
}

function DashboardInner({ v }: { v: WalletView }) {
  const { refresh } = useWallet();
  const { data, reload } = useActivity();
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const c = v.corridor;
  const st = agentStatus(v.session);
  const lastConv = data?.conversions.find((t) => t.status === "settled");

  // While the dashboard is open, let the agent check for new funds once a minute (it respects auto-convert).
  const ticking = useRef(false);
  useEffect(() => {
    if (st.key !== "active") return;
    const t = setInterval(async () => {
      if (ticking.current) return;
      ticking.current = true;
      await fetch("/api/agent/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ trigger: "auto" }) }).catch(() => undefined);
      ticking.current = false;
      await Promise.all([refresh(), reload()]);
    }, 60_000);
    return () => clearInterval(t);
  }, [st.key, refresh, reload]);

  return (
    <div className="space-y-12">
      {/* Money first */}
      <section className="grid gap-px overflow-hidden border rule bg-charcoal/10 md:grid-cols-[1.4fr_1fr]">
        <div className="bg-petrol p-6 text-ivory sm:p-8">
          <p className="text-xs uppercase tracking-[0.14em] text-ivory/55">Local balance</p>
          <p className="num mt-3 font-mono text-[40px] font-medium leading-none tracking-tight sm:text-[52px]">
            {c ? fmtUnits(v.balances.localAtomic, c.tokenDecimals) : "—"}
            <span className="ml-3 text-xl text-lime">{c?.tokenSymbol ?? ""}</span>
          </p>
          <p className="mt-3 text-sm text-ivory/60">{c ? `${c.currencyName} on Celo` : "Choose a currency in settings"}</p>
          <div className="mt-8 grid grid-cols-2 gap-6 border-t rule-dark pt-5 text-sm">
            <div>
              <p className="text-xs uppercase tracking-[0.14em] text-ivory/50">Awaiting conversion</p>
              <p className="num mt-1 font-mono text-lg">{fmtUnits(v.balances.usdtAtomic, 6)} USD₮</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-[0.14em] text-ivory/50">Gas (CELO)</p>
              <p className="num mt-1 font-mono text-lg">{fmtUnits(v.balances.celoWei, 18, 4)}</p>
            </div>
          </div>
        </div>
        <div className="flex flex-col justify-between bg-ivory p-6 sm:p-8">
          <div>
            <div className="flex items-center justify-between">
              <p className="text-xs uppercase tracking-[0.14em] text-ink-muted">Agent</p>
              <Badge tone={st.tone}>{st.label}</Badge>
            </div>
            <p className="mt-3 text-sm text-ink-muted">{st.detail}</p>
            {v.session?.authority && (
              <p className="mt-4 text-sm">
                <span className="num font-mono text-lg text-petrol">{fmtUnits(v.session.authority.remaining, 6)}</span>
                <span className="text-ink-muted"> of {fmtUnits(v.session.authority.limit, 6)} USD₮ left this {v.session.spendPeriod}</span>
              </p>
            )}
          </div>
          <div className="mt-6 flex flex-wrap gap-2">
            {st.key === "active" ? (
              <Button
                variant="dark"
                disabled={running}
                onClick={async () => {
                  setRunning(true);
                  setResult(null);
                  const r = await fetch("/api/agent/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ trigger: "manual" }) });
                  const j = await r.json().catch(() => ({}));
                  setResult(j.reason ?? j.error ?? null);
                  setRunning(false);
                  await Promise.all([refresh(), reload()]);
                }}
              >
                <RefreshCw className={running ? "animate-spin" : ""} /> {running ? "Agent working…" : "Check & convert now"}
              </Button>
            ) : (
              <Button asChild variant="dark">
                <Link href="/agent">Activate agent <ArrowRight /></Link>
              </Button>
            )}
            <Button asChild variant="outline">
              <Link href="/receive">Receive</Link>
            </Button>
          </div>
          {result && <p className="mt-3 text-sm text-ink-muted">{result}</p>}
        </div>
      </section>

      {BigInt(v.balances.celoWei ?? "0") === 0n && BigInt(v.balances.usdtAtomic ?? "0") === 0n && (
        <Notice tone="info" title="Fund your wallet to begin">
          Send USD₮ on Celo to your address. To activate the agent you also need a little CELO for the one-time on-chain registration of its key (the exact amount is shown before you sign).
        </Notice>
      )}

      <section className="grid gap-12 lg:grid-cols-[1fr_1.2fr]">
        <div className="space-y-10">
          <div>
            <SectionTitle>Receiving address</SectionTitle>
            <div className="border-y rule py-4">
              <p className="break-all font-mono text-[13px] text-charcoal">{v.wallet}</p>
              <div className="mt-3 flex items-center gap-2">
                <CopyButton value={v.wallet} />
                <span className="text-xs text-ink-muted">USD₮ on Celo only</span>
              </div>
            </div>
          </div>
          <div>
            <SectionTitle aside={<Link href="/settings" className="text-xs text-petrol underline-offset-4 hover:underline">Edit</Link>}>Conversion rules</SectionTitle>
            <dl className="divide-y rule border-y rule text-sm">
              <Row k="Preferred currency" v={c ? `${c.tokenSymbol} · ${c.country}` : "—"} />
              <Row k="Automatic conversion" v={v.prefs.autoConvert ? "On" : "Off"} />
              <Row k="Lowest rate accepted" v={v.prefs.rateFloor ? `${fmtRate(Number(v.prefs.rateFloor))} ${c?.tokenSymbol ?? ""}/USD₮` : "Any firm Textile rate"} />
              <Row k="Convert between" v={`${v.prefs.minConvertAmount} – ${v.prefs.maxConvertAmount} USD₮`} />
              <Row k="Partial conversions" v={v.prefs.allowPartial ? "Allowed" : "Not allowed"} />
            </dl>
          </div>
          {lastConv?.quote && c && (
            <div>
              <SectionTitle>Last conversion</SectionTitle>
              <dl className="divide-y rule border-y rule text-sm">
                <Row k="Sent" v={`${fmtUnits(lastConv.quote.takerPays, 6)} USD₮`} />
                <Row k="Received" v={`${fmtUnits(lastConv.receivedAtomic ?? lastConv.quote.buyAmount, c.tokenDecimals)} ${c.tokenSymbol}`} />
                <Row k="Rate" v={fmtRate(lastConv.quote.rate)} />
              </dl>
            </div>
          )}
        </div>
        <div>
          <SectionTitle aside={<Link href="/activity" className="text-xs text-petrol underline-offset-4 hover:underline">All activity</Link>}>Recent activity</SectionTitle>
          <Timeline events={(data?.events ?? []).slice(0, 8)} />
        </div>
      </section>
    </div>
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
