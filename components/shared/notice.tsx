import { cn } from "@/lib/utils";

export function Notice({ tone = "info", title, children, className }: { tone?: "info" | "warn" | "danger" | "ok"; title?: string; children: React.ReactNode; className?: string }) {
  const bar = { info: "border-petrol", warn: "border-warn", danger: "border-danger", ok: "border-ok" }[tone];
  return (
    <div className={cn("border-l-2 bg-white/60 py-3 pl-4 pr-3 text-sm", bar, className)} role={tone === "danger" ? "alert" : undefined}>
      {title && <p className="mb-0.5 font-medium text-charcoal">{title}</p>}
      <div className="text-ink-muted">{children}</div>
    </div>
  );
}
