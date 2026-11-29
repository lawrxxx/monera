import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badge = cva("inline-flex items-center gap-1.5 rounded-sm px-2 py-0.5 text-xs font-medium uppercase tracking-wide", {
  variants: {
    tone: {
      neutral: "bg-charcoal/[0.06] text-charcoal",
      live: "bg-ok/10 text-ok",
      warn: "bg-warn/10 text-warn",
      danger: "bg-danger-soft text-danger",
      lime: "bg-lime text-petrol",
      petrol: "bg-petrol text-ivory",
      sim: "bg-[repeating-linear-gradient(45deg,#f6e3de,#f6e3de_6px,#efd2ca_6px,#efd2ca_12px)] text-danger",
    },
  },
  defaultVariants: { tone: "neutral" },
});

export function Badge({ className, tone, ...props }: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badge>) {
  return <span className={cn(badge({ tone }), className)} {...props} />;
}
