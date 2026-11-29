"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, ArrowDownToLine, ArrowUpFromLine, Home, RefreshCw, Settings, Zap } from "lucide-react";
import { Logo } from "@/components/shared/logo";
import { useWallet } from "@/components/wallet/wallet-provider";
import { cn, shortAddress } from "@/lib/utils";

const NAV = [
  { href: "/dashboard", label: "Overview", icon: Home },
  { href: "/receive", label: "Receive", icon: ArrowDownToLine },
  { href: "/send", label: "Send", icon: ArrowUpFromLine },
  { href: "/convert", label: "Convert", icon: RefreshCw },
  { href: "/automatic", label: "Automatic", icon: Zap },
  { href: "/activity", label: "Activity", icon: Activity },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const { status, view } = useWallet();
  const showNav = status === "ready";
  const isActive = (href: string) => path === href || path.startsWith(`${href}/`);
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b rule bg-ivory/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link href={showNav ? "/dashboard" : "/"} aria-label="monera home">
            <Logo />
          </Link>
          {showNav && view && (
            <div className="flex items-center gap-4">
              <span className="hidden items-center gap-2 text-xs text-ink-muted sm:inline-flex">
                <span className="size-1.5 rounded-full bg-ok" aria-hidden /> <span className="font-mono">{shortAddress(view.wallet)}</span>
              </span>
              <Link href="/settings" aria-label="Settings" className={cn("inline-flex items-center gap-1.5 text-sm", isActive("/settings") ? "text-petrol" : "text-ink-muted hover:text-charcoal")}>
                <Settings className="size-4" />
                <span className="hidden sm:inline">Settings</span>
              </Link>
            </div>
          )}
        </div>
        {showNav && (
          <nav aria-label="Main" className="mx-auto hidden max-w-6xl px-4 sm:block sm:px-6">
            <ul className="flex gap-7 text-sm">
              {NAV.map((n) => (
                <li key={n.href}>
                  <Link href={n.href} className={cn("inline-block border-b-2 py-2.5 transition-colors", isActive(n.href) ? "border-petrol font-medium text-petrol" : "border-transparent text-ink-muted hover:text-charcoal")} aria-current={isActive(n.href) ? "page" : undefined}>
                    {n.label === "Automatic" ? "Automatic conversion" : n.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </header>

      {view && !view.storage.durable && (
        <div className="border-b border-warn/30 bg-warn/10">
          <p className="mx-auto max-w-6xl px-4 py-2 text-xs text-warn sm:px-6">
            Automatic conversion only runs while monera is open, because this site has no permanent server storage connected yet. Your wallet, money and payment history are on Celo, and your preferences are kept in this browser and restored automatically.
          </p>
        </div>
      )}

      <main className={cn("mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10", showNav && "pb-28 sm:pb-10")}>{children}</main>

      {showNav && (
        <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 border-t rule bg-ivory pb-[env(safe-area-inset-bottom)] sm:hidden">
          <ul className="grid grid-cols-6">
            {NAV.map((n) => {
              const active = isActive(n.href);
              const Icon = n.icon;
              return (
                <li key={n.href}>
                  <Link href={n.href} aria-current={active ? "page" : undefined} className={cn("flex flex-col items-center gap-1 py-2.5 text-[10.5px]", active ? "font-medium text-petrol" : "text-ink-muted")}>
                    <span className={cn("flex h-7 w-10 items-center justify-center rounded-full", active && "bg-lime")}>
                      <Icon className="size-[18px]" />
                    </span>
                    {n.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      )}
    </div>
  );
}
