import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "bg-lime text-petrol hover:bg-lime-600",
        dark: "bg-petrol text-ivory hover:bg-petrol-700",
        outline: "border border-charcoal/20 bg-transparent text-charcoal hover:border-charcoal/40 hover:bg-charcoal/[0.03]",
        outlineDark: "border border-ivory/25 bg-transparent text-ivory hover:border-ivory/50",
        ghost: "text-charcoal hover:bg-charcoal/5",
        danger: "bg-danger text-white hover:bg-danger/90",
        link: "text-petrol underline underline-offset-4 decoration-petrol/30 hover:decoration-petrol px-0",
      },
      size: {
        sm: "h-8 px-3 text-sm rounded-sm",
        md: "h-10 px-4 text-sm rounded-md",
        lg: "h-12 px-6 text-base rounded-md",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, asChild = false, ...props }, ref) => {
  const Comp = asChild ? Slot : "button";
  return <Comp className={cn(buttonVariants({ variant, size }), className)} ref={ref} {...props} />;
});
Button.displayName = "Button";

export { buttonVariants };
