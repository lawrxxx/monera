import * as React from "react";
import { cn } from "@/lib/utils";

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(({ className, ...props }, ref) => (
  <select ref={ref} className={cn("h-10 w-full rounded-md border border-charcoal/20 bg-white px-3 text-sm text-charcoal focus:border-petrol focus:outline-none", className)} {...props} />
));
Select.displayName = "Select";
