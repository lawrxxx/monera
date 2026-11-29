import { cn } from "@/lib/utils";

/** Wordmark + mark: two offset bars, an inbound rail meeting a local one. */
export function Logo({ className, tone = "dark" }: { className?: string; tone?: "dark" | "light" }) {
  const ink = tone === "light" ? "text-ivory" : "text-petrol";
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden className="shrink-0">
        <rect x="1" y="4" width="13" height="5" rx="1" className={tone === "light" ? "fill-ivory" : "fill-petrol"} />
        <rect x="8" y="13" width="13" height="5" rx="1" className="fill-lime" />
      </svg>
      <span className={cn("text-[19px] font-semibold tracking-[-0.03em]", ink)}>monera</span>
    </span>
  );
}
