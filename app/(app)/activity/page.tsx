"use client";
import { useState } from "react";
import { RequireWallet } from "@/components/wallet/require-wallet";
import { PageHeader, SectionTitle } from "@/components/shared/page-header";
import { Timeline } from "@/components/activity/timeline";
import { useActivity } from "@/components/activity/use-activity";
import { TxLink } from "@/components/shared/explorer-link";
import { Badge } from "@/components/ui/badge";
import { fmtUnits, timeAgo } from "@/lib/utils";

const FILTERS = [
  { id: "all", label: "Everything" },
  { id: "money", label: "Money in & out", kinds: ["funds_received", "conversion_executed", "conversion_failed", "approval_sent"] },
  { id: "quotes", label: "Quotes", kinds: ["quote_requested", "quote_accepted", "quote_rejected", "no_quote", "order_split"] },
  { id: "control", label: "Permissions", kinds: ["session_granted", "session_revoked", "session_paused", "session_resumed", "enforcement_rejected", "agent_stopped"] },
  { id: "x402", label: "Paid services", kinds: ["x402_payment", "x402_refused"] },
  { id: "decisions", label: "Decisions", kinds: ["decision"] },
] as const;

export default function Activity() {
  const { data } = useActivity(10_000);
  const [f, setF] = useState<(typeof FILTERS)[number]["id"]>("all");
  const filter = FILTERS.find((x) => x.id === f)!;
  const events = (data?.events ?? []).filter((e) => !("kinds" in filter) || (filter.kinds as readonly string[]).includes(e.kind));
  return (
    <RequireWallet>
      {() => (
        <>
          <PageHeader eyebrow="Activity" title="Everything the agent did, and why">
            Each entry is written when it happens. Entries with a transaction link point to Celoscan; nothing is shown as complete until the chain confirms it.
          </PageHeader>
          <div className="grid gap-12 lg:grid-cols-[1.5fr_1fr]">
            <div>
              <div className="mb-4 flex flex-wrap gap-2" role="tablist">
                {FILTERS.map((x) => (
                  <button key={x.id} role="tab" aria-selected={f === x.id} onClick={() => setF(x.id)} className={`rounded-sm px-3 py-1.5 text-sm ${f === x.id ? "bg-petrol text-ivory" : "text-ink-muted hover:bg-charcoal/5"}`}>{x.label}</button>
                ))}
              </div>
              <Timeline events={events} />
            </div>
            <div className="space-y-10">
              <div>
                <SectionTitle>Transactions</SectionTitle>
                <ul className="divide-y rule border-y rule text-sm">
                  {(data?.transactions ?? []).slice(0, 20).map((t) => (
                    <li key={t.id} className="flex items-center justify-between gap-3 py-2.5">
                      <span>
                        <span className="text-charcoal">{t.kind.replace(/_/g, " ")}</span>
                        {t.amountAtomic && t.kind !== "approval" && <span className="ml-2 font-mono text-xs text-ink-muted">{fmtUnits(t.amountAtomic, 6)} USD₮</span>}
                      </span>
                      <span className="flex items-center gap-2">
                        <Badge tone={t.status === "confirmed" ? "live" : t.status === "pending" ? "warn" : "danger"}>{t.status}</Badge>
                        <TxLink hash={t.hash} />
                      </span>
                    </li>
                  ))}
                  {!data?.transactions.length && <li className="py-4 text-ink-muted">No transactions yet.</li>}
                </ul>
              </div>
              <div>
                <SectionTitle>x402 payments</SectionTitle>
                <ul className="divide-y rule border-y rule text-sm">
                  {(data?.x402 ?? []).map((p) => (
                    <li key={p.id} className="py-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-mono">{fmtUnits(p.amountAtomic, 6, 4)} USD₮</span>
                        <span className="flex items-center gap-2"><Badge tone={p.settlement === "confirmed" ? "live" : p.settlement === "refused" || p.settlement === "failed" ? "danger" : "warn"}>{p.settlement}</Badge><TxLink hash={p.settlementTx} /></span>
                      </div>
                      <p className="mt-0.5 text-xs text-ink-muted">{p.reason ?? "pre-trade verification"} · {timeAgo(p.at)}</p>
                    </li>
                  ))}
                  {!data?.x402.length && <li className="py-4 text-ink-muted">No paid service calls yet.</li>}
                </ul>
              </div>
            </div>
          </div>
        </>
      )}
    </RequireWallet>
  );
}
