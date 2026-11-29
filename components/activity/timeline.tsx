import type { ActivityEvent } from "@/types/agent";
import { TxLink } from "@/components/shared/explorer-link";
import { Badge } from "@/components/ui/badge";
import { timeAgo } from "@/lib/utils";

const DOT: Partial<Record<ActivityEvent["kind"], string>> = {
  funds_received: "bg-ok",
  funds_sent: "bg-petrol",
  send_failed: "bg-danger",
  conversion_executed: "bg-lime border border-petrol",
  conversion_failed: "bg-danger",
  quote_rejected: "bg-warn",
  no_quote: "bg-warn",
  enforcement_rejected: "bg-petrol",
  session_revoked: "bg-danger",
  session_granted: "bg-petrol",
  x402_payment: "bg-teal",
  x402_refused: "bg-warn",
};

export function Timeline({ events, compact = false }: { events: ActivityEvent[]; compact?: boolean }) {
  if (!events.length) return <p className="border-y rule py-8 text-center text-sm text-ink-muted">No activity yet. Payments and conversions will appear here.</p>;
  return (
    <ol className="border-t rule">
      {events.map((e) => (
        <li key={e.id} className="grid grid-cols-[0.75rem_1fr] gap-4 border-b rule py-3.5">
          <span className={`mt-1.5 size-2.5 rounded-full ${DOT[e.kind] ?? "bg-charcoal/30"}`} aria-hidden />
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <p className="font-medium text-charcoal">
                {e.title} {e.simulated && <Badge tone="sim" className="ml-1">Simulated</Badge>}
              </p>
              <span className="text-xs text-ink-muted">{timeAgo(e.at)}</span>
            </div>
            {!compact && <p className="mt-0.5 text-sm text-ink-muted">{e.detail}</p>}
            {e.txHash && (
              <div className="mt-1">
                <TxLink hash={e.txHash} label="View on Celoscan" />
              </div>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
