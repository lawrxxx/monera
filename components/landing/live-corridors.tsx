"use client";
import { useEffect, useState } from "react";
import type { Corridor, CorridorAvailability } from "@/types/corridor";
import { Badge } from "@/components/ui/badge";
import { fmtRate } from "@/lib/utils";

const statusTone = { live: "live", thin: "warn", no_makers: "neutral", unknown: "neutral", unavailable: "danger" } as const;
const statusLabel = { live: "Live", thin: "Thin liquidity", no_makers: "No makers online", unknown: "Unchecked", unavailable: "Unavailable" } as const;

export function useCorridors() {
  const [data, setData] = useState<{ corridors: Corridor[]; availability: CorridorAvailability[] } | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    fetch("/api/corridors")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(setData)
      .catch(() => setError(true));
  }, []);
  return { data, error };
}

export function LiveCorridorTable({ dark = false }: { dark?: boolean }) {
  const { data, error } = useCorridors();
  const rows = data?.corridors ?? [];
  const at = data?.availability[0]?.checkedAt;
  return (
    <div>
      <div className={`overflow-x-auto ${dark ? "" : ""}`}>
        <table className="w-full min-w-[560px] text-left text-sm">
          <thead>
            <tr className={`border-b text-xs uppercase tracking-[0.12em] ${dark ? "rule-dark text-ivory/60" : "rule text-ink-muted"}`}>
              <th className="py-3 pr-4 font-medium">Country</th>
              <th className="py-3 pr-4 font-medium">Currency</th>
              <th className="py-3 pr-4 font-medium">Token</th>
              <th className="py-3 pr-4 text-right font-medium">Indicative per 1 USD₮</th>
              <th className="py-3 text-right font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {!data && !error &&
              Array.from({ length: 6 }).map((_, i) => (
                <tr key={i} className={`border-b ${dark ? "rule-dark" : "rule"}`}>
                  <td colSpan={5} className="py-3.5">
                    <div className={`h-3 w-1/3 rounded-sm ${dark ? "bg-ivory/10" : "bg-charcoal/[0.06]"}`} />
                  </td>
                </tr>
              ))}
            {rows.map((c) => {
              const a = data?.availability.find((x) => x.corridorId === c.id);
              const s = a?.status ?? "unknown";
              return (
                <tr key={c.id} className={`border-b ${dark ? "rule-dark" : "rule"}`}>
                  <td className="py-3 pr-4">{c.country}</td>
                  <td className={`py-3 pr-4 ${dark ? "text-ivory/70" : "text-ink-muted"}`}>
                    {c.currencyName} <span className="font-mono text-xs">{c.currencyCode}</span>
                  </td>
                  <td className="py-3 pr-4 font-mono text-[13px]">{c.tokenSymbol}</td>
                  <td className="num py-3 pr-4 text-right font-mono text-[13px]">{a?.indicativeRate ? fmtRate(a.indicativeRate) : "—"}</td>
                  <td className="py-3 text-right">
                    <Badge tone={statusTone[s]}>{statusLabel[s]}</Badge>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className={`mt-3 text-xs ${dark ? "text-ivory/50" : "text-ink-muted"}`}>
        {error
          ? "Live check unavailable right now. Corridors are listed from Textile's published address book."
          : at
            ? `Indicative prices from Textile FX previews for 10 USD₮, checked ${new Date(at).toLocaleTimeString()}. Firm prices come from a quote at conversion time.`
            : "Checking live liquidity with Textile…"}
      </p>
    </div>
  );
}
