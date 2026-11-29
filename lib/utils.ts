import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function shortAddress(a: string, head = 6, tail = 4) {
  return a.length > head + tail + 2 ? `${a.slice(0, head)}…${a.slice(-tail)}` : a;
}

export function fmtUnits(atomic: string | null | undefined, decimals: number, maxFraction = 2): string {
  if (atomic === null || atomic === undefined) return "—";
  const v = BigInt(atomic);
  const base = 10n ** BigInt(decimals);
  const n = Number(v / base) + Number(v % base) / Number(base);
  return n.toLocaleString("en-US", { maximumFractionDigits: maxFraction, minimumFractionDigits: Math.min(2, maxFraction) });
}

export function fmtRate(r: number | null | undefined): string {
  if (r === null || r === undefined || !Number.isFinite(r)) return "—";
  return r.toLocaleString("en-US", { maximumFractionDigits: r >= 100 ? 2 : 4 });
}

export function timeAgo(iso: string): string {
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}
