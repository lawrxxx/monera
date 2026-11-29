import * as React from "react";
import { cn } from "@/lib/utils";

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      "h-10 w-full rounded-md border border-charcoal/20 bg-white px-3 text-sm text-charcoal placeholder:text-ink-muted/70 focus:border-petrol focus:outline-none disabled:opacity-50 num",
      className,
    )}
    {...props}
  />
));
Input.displayName = "Input";
