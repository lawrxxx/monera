"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Logo } from "@/components/shared/logo";
import { useWallet } from "@/components/wallet/wallet-provider";
import { cn, shortAddress } from "@/lib/utils";

const NAV = [
  { href: "/dashboard", label: "Overview" },
  { href: "/receive", label: "Receive" },
  { href: "/convert", label: "Convert" },
  { href: "/agent", label: "Agent" },
  { href: "/activity", label: "Activity" },
  { href: "/settings", label: "Settings" },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const { status, view, signOut } = useWallet();
  const showNav = status === "ready";
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b rule bg-ivory/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link href="/" aria-label="monera home">
            <Logo />
          </Link>
          {showNav && view && (
            <div className="flex items-center gap-3">
              <span className="hidden items-center gap-2 text-xs text-ink-muted sm:inline-flex">
                <span className="size-1.5 rounded-full bg-ok" aria-hidden /> Celo · <span className="font-mono">{shortAddress(view.wallet)}</span>
              </span>
              <button onClick={signOut} className="text-xs text-ink-muted underline-offset-4 hover:underline">
                Sign out
              </button>
            </div>
          )}
        </div>
        {showNav && (
          <nav aria-label="App" className="mx-auto max-w-6xl overflow-x-auto px-4 sm:px-6">
            <ul className="flex gap-6 text-sm">
              {NAV.map((n) => {
                const active = path === n.href;
                return (
                  <li key={n.href}>
                    <Link href={n.href} className={cn("inline-block border-b-2 py-2.5 transition-colors", active ? "border-petrol font-medium text-petrol" : "border-transparent text-ink-muted hover:text-charcoal")} aria-current={active ? "page" : undefined}>
                      {n.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
        )}
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">{children}</main>
      {view && !view.storage.durable && (
        <div className="fixed inset-x-0 bottom-0 z-30 bg-warn px-4 py-2 text-center text-xs text-white">
          Storage is not durable on this deployment (no Redis configured). Preferences and history may reset. On-chain state is unaffected.
        </div>
      )}
    </div>
  );
}
