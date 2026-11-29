"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { RequireWallet } from "@/components/wallet/require-wallet";
import { useWallet } from "@/components/wallet/wallet-provider";
import type { WalletView } from "@/components/wallet/types";
import { PageHeader, SectionTitle } from "@/components/shared/page-header";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Notice } from "@/components/shared/notice";
import { TxLink } from "@/components/shared/explorer-link";
import { useActivity } from "@/components/activity/use-activity";
import { fmtRate, fmtUnits, timeAgo } from "@/lib/utils";
import { agentStatus } from "@/components/agent/status";

type PreviewRes = { status: "preview" | "no_quote"; buyAmount?: string; takerPays?: string; feeAmount?: string; reason?: string; availableSellAmount?: string; rate: number | null; tokenDecimals: number; at: string; error?: string };

export default function Convert() {
  return <RequireWallet>{(v) => <ConvertInner v={v} />}</RequireWallet>;
}

const TONE = { settled: "live", failed: "danger", rejected: "danger", waiting: "warn", quoted: "neutral", approving: "neutral", swapping: "neutral", evaluating: "neutral" } as const;

function ConvertInner({ v }: { v: WalletView }) {
  const { refresh } = useWallet();
  const { data, reload } = useActivity();
  const c = v.corridor;
  const [amount, setAmount] = useState(() => {
    const b = Number(v.balances.usdtAtomic ?? "0") / 1e6;
    return b >= 1 ? String(Math.floor(b * 100) / 100) : "10";
  });
  const [pvState, setPv] = useState<PreviewRes | null>(null);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [runMsg, setRunMsg] = useState<string | null>(null);
  const st = agentStatus(v.session);

  const valid = Boolean(c) && /^\d+(\.\d{1,6})?$/.test(amount) && Number(amount) >= 1;
  useEffect(() => {
    if (!c || !valid) return;
    const t = setTimeout(async () => {
      setLoading(true);
      const r = await fetch("/api/textile/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ corridorId: c.id, amount }) });
      const j = await r.json().catch(() => ({ error: "Preview failed" }));
      setPv(r.ok ? j : { ...j, status: "no_quote", rate: null, tokenDecimals: c.tokenDecimals, at: new Date().toISOString() });
      setLoading(false);
    }, 450);
    return () => clearTimeout(t);
  }, [amount, c, valid]);

  const floor = v.prefs.rateFloor ? Number(v.prefs.rateFloor) : null;
  const pv = valid ? pvState : null;
  const latest = data?.conversions[0];

  return (
    <>
      <PageHeader eyebrow="Convert" title={c ? `USD₮ → ${c.tokenSymbol}` : "Convert"}>
        Prices come from Textile FX. The figure below is an indicative preview; the agent requests a firm, signed quote at the moment it converts and checks it against your rules.
      </PageHeader>

      {!c ? (
        <Notice tone="warn">Choose a preferred currency in <Link className="underline" href="/settings">settings</Link> first.</Notice>
      ) : (
        <div className="grid gap-12 lg:grid-cols-[1.2fr_1fr]">
          <div>
            <div className="grid gap-px overflow-hidden border rule bg-charcoal/10 sm:grid-cols-2">
              <div className="bg-ivory p-5">
                <Label htmlFor="amt" className="text-xs uppercase tracking-[0.14em] text-ink-muted">You convert</Label>
                <div className="mt-2 flex items-center gap-2">
                  <Input id="amt" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.trim())} className="h-12 border-0 bg-transparent px-0 font-mono text-2xl focus:border-0" />
                  <span className="font-mono text-sm text-ink-muted">USD₮</span>
                </div>
                <p className="mt-1 text-xs text-ink-muted">Available: <span className="font-mono">{fmtUnits(v.balances.usdtAtomic, 6)}</span> USD₮</p>
              </div>
              <div className="bg-white p-5">
                <p className="text-xs uppercase tracking-[0.14em] text-ink-muted">You would get about</p>
                <p className="num mt-2 h-12 font-mono text-2xl leading-[3rem] text-petrol">
                  {loading ? "…" : pv?.status === "preview" && pv.buyAmount ? fmtUnits(pv.buyAmount, c.tokenDecimals) : "—"}
                  <span className="ml-2 text-sm text-ink-muted">{c.tokenSymbol}</span>
                </p>
                <p className="mt-1 text-xs text-ink-muted">{pv?.at ? `Textile preview · ${timeAgo(pv.at)}` : "Enter at least 1 USD₮"}</p>
              </div>
            </div>

            <dl className="mt-6 divide-y rule border-y rule text-sm">
              <div className="flex justify-between py-3"><dt className="text-ink-muted">Corridor</dt><dd>USD₮ → {c.tokenSymbol} · Celo · Textile reactor</dd></div>
              <div className="flex justify-between py-3"><dt className="text-ink-muted">Indicative rate</dt><dd className="font-mono">{pv?.rate ? `${fmtRate(pv.rate)} ${c.tokenSymbol}/USD₮` : "—"}</dd></div>
              <div className="flex justify-between py-3"><dt className="text-ink-muted">Textile fee (inside the amount)</dt><dd className="font-mono">{pv?.feeAmount ? `${fmtUnits(pv.feeAmount, 6, 4)} USD₮` : "—"}</dd></div>
              <div className="flex justify-between py-3"><dt className="text-ink-muted">Your rate floor</dt><dd className="font-mono">{floor ? `${fmtRate(floor)}` : "none"}{pv?.rate && floor ? (pv.rate >= floor ? <Badge tone="live" className="ml-2">meets</Badge> : <Badge tone="warn" className="ml-2">below</Badge>) : null}</dd></div>
            </dl>
            {pv?.status === "no_quote" && (
              <Notice tone="warn" className="mt-4" title="No price right now">
                {pv.error ?? (pv.reason === "no_makers_online" ? "No Textile market makers are online for this currency." : "Makers did not return a usable price for this size.")}
                {pv.availableSellAmount ? ` About ${fmtUnits(pv.availableSellAmount, 6)} USD₮ of depth is available.` : ""}
              </Notice>
            )}

            <div className="mt-6 flex flex-wrap items-center gap-3">
              {st.key === "active" ? (
                <Button
                  size="lg"
                  disabled={running}
                  onClick={async () => {
                    setRunning(true);
                    setRunMsg(null);
                    const r = await fetch("/api/agent/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ trigger: "manual" }) });
                    const j = await r.json().catch(() => ({}));
                    setRunMsg(j.reason ?? j.error ?? "Done");
                    setRunning(false);
                    await Promise.all([refresh(), reload()]);
                  }}
                >
                  {running ? "Agent is converting…" : "Convert now with the agent"}
                </Button>
              ) : (
                <Button asChild size="lg"><Link href="/agent">Activate the agent to convert</Link></Button>
              )}
              <span className="text-xs text-ink-muted">The agent converts your balance within your limits ({v.prefs.minConvertAmount}–{v.prefs.maxConvertAmount} USD₮ per conversion).</span>
            </div>
            {runMsg && <p className="mt-3 text-sm text-charcoal">{runMsg}</p>}
          </div>

          <div>
            <SectionTitle>Latest firm quote</SectionTitle>
            {latest ? (
              <dl className="divide-y rule border-y rule text-sm">
                <div className="flex justify-between py-2.5"><dt className="text-ink-muted">Status</dt><dd><Badge tone={TONE[latest.status]}>{latest.status}</Badge></dd></div>
                <div className="flex justify-between py-2.5"><dt className="text-ink-muted">RFQ</dt><dd className="font-mono text-xs">{latest.rfqId ?? "—"}</dd></div>
                <div className="flex justify-between py-2.5"><dt className="text-ink-muted">Pays</dt><dd className="font-mono">{latest.quote ? `${fmtUnits(latest.quote.takerPays, 6)} USD₮` : "—"}</dd></div>
                <div className="flex justify-between py-2.5"><dt className="text-ink-muted">Receives</dt><dd className="font-mono">{latest.quote ? `${fmtUnits(latest.receivedAtomic ?? latest.quote.buyAmount, c.tokenDecimals)} ${c.tokenSymbol}` : "—"}</dd></div>
                <div className="flex justify-between py-2.5"><dt className="text-ink-muted">Rate</dt><dd className="font-mono">{latest.quote ? fmtRate(latest.quote.rate) : "—"}</dd></div>
                <div className="flex justify-between py-2.5"><dt className="text-ink-muted">Quote expiry</dt><dd className="text-xs">{latest.quote ? new Date(latest.quote.expiresAt).toLocaleTimeString() : "—"}</dd></div>
                <div className="flex justify-between py-2.5"><dt className="text-ink-muted">Swap tx</dt><dd><TxLink hash={latest.swapTx} /></dd></div>
                {latest.error && <div className="py-2.5 text-xs text-ink-muted">{latest.error}</div>}
              </dl>
            ) : (
              <p className="border-y rule py-6 text-sm text-ink-muted">No conversions yet.</p>
            )}
          </div>
        </div>
      )}

      <section className="mt-14">
        <SectionTitle>Conversion history</SectionTitle>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b rule text-left text-xs uppercase tracking-[0.12em] text-ink-muted">
                <th className="py-2.5 font-medium">When</th><th className="py-2.5 font-medium">From</th><th className="py-2.5 font-medium">To</th><th className="py-2.5 font-medium">Rate</th><th className="py-2.5 font-medium">Status</th><th className="py-2.5 text-right font-medium">Transaction</th>
              </tr>
            </thead>
            <tbody>
              {(data?.conversions ?? []).map((t) => (
                <tr key={t.id} className="border-b rule">
                  <td className="py-3 text-ink-muted">{timeAgo(t.createdAt)}</td>
                  <td className="py-3 font-mono num">{fmtUnits(t.quote?.takerPays ?? t.sellAtomic, 6)} USD₮</td>
                  <td className="py-3 font-mono num">{t.quote && c ? `${fmtUnits(t.receivedAtomic ?? t.quote.buyAmount, c.tokenDecimals)} ${c.tokenSymbol}` : "—"}</td>
                  <td className="py-3 font-mono num">{t.quote ? fmtRate(t.quote.rate) : "—"}</td>
                  <td className="py-3"><Badge tone={TONE[t.status]}>{t.status}</Badge></td>
                  <td className="py-3 text-right"><TxLink hash={t.swapTx} /></td>
                </tr>
              ))}
              {!data?.conversions.length && <tr><td colSpan={6} className="py-6 text-center text-ink-muted">Nothing converted yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
