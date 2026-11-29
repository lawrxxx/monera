"use client";
import { useCallback, useEffect, useState } from "react";
import type { ActivityEvent } from "@/types/agent";
import type { ConversionTask, TransactionRecord } from "@/types/transaction";

export interface ActivityData {
  events: ActivityEvent[];
  conversions: Omit<ConversionTask, "claimToken">[];
  transactions: TransactionRecord[];
  x402: { id: string; url: string; amountAtomic: string; settlement: string; settlementTx?: string; reason?: string; at: string }[];
}

export function useActivity(pollMs = 15_000) {
  const [data, setData] = useState<ActivityData | null>(null);
  const load = useCallback(async () => {
    const r = await fetch("/api/activity", { cache: "no-store" });
    if (r.ok) setData(await r.json());
  }, []);
  useEffect(() => {
    const first = setTimeout(load, 0);
    const t = setInterval(load, pollMs);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [load, pollMs]);
  return { data, reload: load };
}
