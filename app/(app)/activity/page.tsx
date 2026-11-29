"use client";
import { useEffect, useState } from "react";
import { loadUi, saveUi } from "@/lib/prefs/local";
import { RequireWallet } from "@/components/wallet/require-wallet";
import { PageHeader, SectionTitle } from "@/components/shared/page-header";
import { Timeline } from "@/components/activity/timeline";
import { useActivity } from "@/components/activity/use-activity";
import { TxLink } from "@/components/shared/explorer-link";
import { Badge } from "@/components/ui/badge";
import { TX_KIND_LABEL, TX_STATUS_LABEL } from "@/components/activity/labels";
import { fmtUnits, timeAgo } from "@/lib/utils";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "payments", label: "Payments", kinds: ["funds_received", "funds_sent", "send_failed"] },
  { id: "conversions", label: "Conversions", kinds: ["conversion_executed", "conversion_failed", "quote_requested", "quote_accepted", "quote_rejected", "no_quote", "order_split", "approval_sent"] },
  { id: "settings", label: "Access changes", kinds: ["session_granted", "session_revoked", "session_paused", "session_resumed", "enforcement_rejected", "agent_stopped"] },
  { id: "checks", label: "Safety checks", kinds: ["x402_payment", "x402_refused"] },
] as const;

export default function Activity() {
  const { data } = useActivity(10_000);
  type FilterId = (typeof FILTERS)[number]["id"];
  const [f, setFState] = useState<FilterId>("all");
  // The chosen filter is a browser-only setting.
  useEffect(() => {
    const t = setTimeout(() => {
      const saved = loadUi<string>("activity-filter", "all");
      if (FILTERS.some((x) => x.id === saved)) setFState(saved as FilterId);
    }, 0);
    return () => clearTimeout(t);
  }, []);
  const setF = (id: FilterId) => {
    setFState(id);
    saveUi("activity-filter", id);
  };
  const filter = FILTERS.find((x) => x.id === f)!;
  const events = (data?.events ?? []).filter((e) => !("kinds" in filter) || (filter.kinds as readonly string[]).includes(e.kind));
  const pending = (data?.transactions ?? []).filter((t) => t.status === "pending");
  return (
    <RequireWallet>
      {() => (
        <>
          <PageHeader eyebrow="Activity" title="Your activity">Every payment, conversion and change to automatic conversion, with a link to the Celo network where one exists.</PageHeader>
          {pending.length > 0 && <p className="mb-6 border-l-2 border-warn bg-white/60 py-2 pl-3 text-sm text-charcoal">{pending.length} transaction{pending.length > 1 ? "s are" : " is"} waiting for confirmation.</p>}
          <div className="grid gap-10 lg:grid-cols-[1.5fr_1fr]">
            <div className="min-w-0">
              <div className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1" role="tablist" aria-label="Filter activity">
                {FILTERS.map((x) => (
                  <button key={x.id} role="tab" aria-selected={f === x.id} onClick={() => setF(x.id)} className={`shrink-0 rounded-sm px-3 py-1.5 text-sm ${f === x.id ? "bg-petrol text-ivory" : "border rule text-ink-muted hover:bg-charcoal/5"}`}>{x.label}</button>
                ))}
              </div>
              {!data ? <p className="py-6 text-sm text-ink-muted" role="status">Loading activity…</p> : <Timeline events={events} />}
            </div>
            <div className="min-w-0 space-y-10">
              <div>
                <SectionTitle>Transactions on Celo</SectionTitle>
                <ul className="divide-y rule border-y rule text-sm">
                  {(data?.transactions ?? []).slice(0, 25).map((t) => (
                    <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                      <span>
                        <span className="text-charcoal">{TX_KIND_LABEL[t.kind]}</span>
                        {t.amountAtomic && (t.kind === "incoming" || t.kind === "swap") && <span className="ml-2 font-mono text-xs text-ink-muted">{fmtUnits(t.amountAtomic, 6)} USDT</span>}
                      </span>
                      <span className="flex items-center gap-2">
                        <Badge tone={TX_STATUS_LABEL[t.status].tone}>{TX_STATUS_LABEL[t.status].label}</Badge>
                        <TxLink hash={t.hash} />
                      </span>
                    </li>
                  ))}
                  {data && !data.transactions.length && <li className="py-4 text-ink-muted">No payments received yet. Share your address to get started.</li>}
                </ul>
              </div>
              <div>
                <SectionTitle>Verification service payments</SectionTitle>
                <ul className="divide-y rule border-y rule text-sm">
                  {(data?.x402 ?? []).map((p) => (
                    <li key={p.id} className="py-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-mono">{fmtUnits(p.amountAtomic, 6, 4)} USDT</span>
                        <span className="flex items-center gap-2"><Badge tone={p.settlement === "confirmed" ? "live" : p.settlement === "refused" || p.settlement === "failed" ? "danger" : "warn"}>{p.settlement === "confirmed" ? "Paid" : p.settlement === "refused" ? "Not paid" : p.settlement === "failed" ? "Failed" : "Pending"}</Badge><TxLink hash={p.settlementTx} /></span>
                      </div>
                      <p className="mt-0.5 text-xs text-ink-muted">{p.reason ?? "Safety check before converting"} · {timeAgo(p.at)}</p>
                    </li>
                  ))}
                  {data && !data.x402.length && <li className="py-4 text-ink-muted">No verification payments yet.</li>}
                </ul>
              </div>
            </div>
          </div>
        </>
      )}
    </RequireWallet>
  );
}
