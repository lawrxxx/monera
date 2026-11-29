import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Logo } from "@/components/shared/logo";
import { Button } from "@/components/ui/button";
import { LiveCorridorTable } from "@/components/landing/live-corridors";

export default function Home() {
  return (
    <div className="bg-ivory">
      {/* HERO */}
      <section className="bg-petrol text-ivory">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <nav className="flex h-16 items-center justify-between border-b rule-dark" aria-label="Main">
            <Logo tone="light" />
            <div className="flex items-center gap-1 sm:gap-6">
              <a href="#how" className="hidden text-sm text-ivory/70 hover:text-ivory sm:inline">How it works</a>
              <a href="#currencies" className="hidden text-sm text-ivory/70 hover:text-ivory sm:inline">Currencies</a>
              <a href="#control" className="hidden text-sm text-ivory/70 hover:text-ivory sm:inline">Control</a>
              <Button asChild size="sm" variant="outlineDark">
                <Link href="/dashboard">Open app</Link>
              </Button>
            </div>
          </nav>

          <div className="grid gap-12 py-16 sm:py-24 lg:grid-cols-[1.15fr_1fr] lg:items-end">
            <div>
              <h1 className="text-[44px] font-semibold leading-[0.98] tracking-[-0.045em] sm:text-[68px]">
                receive globally.
                <br />
                <span className="text-lime">settle locally.</span>
              </h1>
              <p className="mt-6 max-w-xl text-[17px] leading-relaxed text-ivory/75">
                receive international stablecoins and let your agent convert them into the local currency you prefer. you stay in control of every transaction.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Button asChild size="lg">
                  <Link href="/start">
                    Get started <ArrowRight />
                  </Link>
                </Button>
                <Button asChild size="lg" variant="outlineDark">
                  <a href="#how">See how it works</a>
                </Button>
              </div>
            </div>

            {/* Flow: USDT -> monera -> local */}
            <div aria-label="How money moves" className="border rule-dark">
              <FlowRow k="01" label="You receive" value="USDT" note="from anyone, on Celo" />
              <FlowRow k="02" label="monera converts" value="monera" note="when the exchange rate meets your rules" accent />
              <FlowRow k="03" label="You hold" value="cNGN" note="or IDRX, wARS, wBRL and more" last />
            </div>
          </div>
        </div>
      </section>

      {/* THREE THINGS */}
      <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <div className="grid gap-x-10 gap-y-10 md:grid-cols-3">
          <Point n="1" title="Receive international stablecoins">
            Share one address. Anyone, anywhere, can send you USDT on the Celo network. Your address keeps working whether automatic conversion is on or off.
          </Point>
          <Point n="2" title="Convert into your local currency">
            Pick the currency you want to hold. monera checks the exchange rate and converts only when it meets your terms, automatically if you want.
          </Point>
          <Point n="3" title="Stay in control">
            You choose the maximum amount, the minimum rate and how long automatic conversion stays on. Stop it whenever you want. It&apos;s always your wallet.
          </Point>
        </div>
      </section>

      {/* HOW */}
      <section id="how" className="border-y rule bg-white/50">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-teal-700">How it works</p>
          <h2 className="mt-2 max-w-2xl text-3xl font-semibold tracking-[-0.02em] text-petrol">Four steps, then it runs on its own.</h2>
          <ol className="mt-10 grid gap-0 border-t rule md:grid-cols-4 md:border-l">
            {[
              ["Create your wallet", "Protected by Face ID, your fingerprint or your device PIN. No password or recovery phrase to remember."],
              ["Choose your currency", "Nigeria → cNGN, Indonesia → IDRX, Argentina → wARS, Brazil → wBRL, and more."],
              ["Set your limits", "How much monera can convert, the lowest rate you accept, and how long automatic conversion stays on."],
              ["Get paid, get local", "When USDT arrives, monera converts it when your rules are met and shows you exactly what happened."],
            ].map(([t, d], i) => (
              <li key={t} className="border-b rule p-6 md:border-r md:border-b-0">
                <span className="num font-mono text-xs text-teal-700">0{i + 1}</span>
                <h3 className="mt-3 font-medium text-charcoal">{t}</h3>
                <p className="mt-2 text-sm leading-relaxed text-ink-muted">{d}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* CURRENCIES */}
      <section id="currencies" className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <div className="grid gap-10 lg:grid-cols-[1fr_2fr] [&>*]:min-w-0">
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.14em] text-teal-700">Currencies</p>
            <h2 className="mt-2 text-3xl font-semibold tracking-[-0.02em] text-petrol">Currencies you can receive in.</h2>
            <p className="mt-4 text-[15px] leading-relaxed text-ink-muted">
              Rates are checked live. If a currency can&apos;t be exchanged right now, it says so instead of showing a number.
            </p>
          </div>
          <LiveCorridorTable />
        </div>
      </section>

      {/* CONTROL */}
      <section id="control" className="bg-petrol text-ivory">
        <div className="mx-auto grid max-w-6xl gap-12 px-4 py-20 sm:px-6 lg:grid-cols-2">
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.14em] text-teal">Control</p>
            <h2 className="mt-2 text-3xl font-semibold tracking-[-0.02em]">Your money. Your rules.</h2>
            <p className="mt-4 text-[15px] leading-relaxed text-ivory/70">
              You own your wallet. When you turn on automatic conversion, you give monera secure, limited access with limits you choose. Your wallet itself enforces them, so monera can&apos;t go past them.
            </p>
            <ul className="mt-8 space-y-3 text-sm text-ivory/80">
              <li className="flex gap-3"><span className="mt-2 size-1.5 shrink-0 bg-lime" />monera can&apos;t change your limits or send your money to anyone.</li>
              <li className="flex gap-3"><span className="mt-2 size-1.5 shrink-0 bg-lime" />Stopping automatic conversion never locks you out of your wallet.</li>
              <li className="flex gap-3"><span className="mt-2 size-1.5 shrink-0 bg-lime" />Optional safety checks come out of a small, separate budget you set.</li>
            </ul>
          </div>
          <div className="border rule-dark font-mono text-[13px]">
            <div className="flex items-center justify-between border-b rule-dark px-5 py-3 text-xs uppercase tracking-[0.14em] text-ivory/50">
              <span>What you&apos;re allowing</span>
              <span className="text-lime">example</span>
            </div>
            {[
              ["Maximum it can convert", "50 USDT per day"],
              ["Converts into", "cNGN"],
              ["Minimum rate", "1,400 cNGN per USDT"],
              ["Safety checks budget", "0.10 USDT"],
              ["Stays on for", "7 days"],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 border-b rule-dark px-5 py-3">
                <span className="text-ivory/55">{k}</span>
                <span className="text-right text-ivory">{v}</span>
              </div>
            ))}
            <div className="flex items-center justify-between px-5 py-4">
              <span className="text-ivory/55">Stop anytime</span>
              <span className="bg-lime px-2 py-0.5 text-petrol">one tap</span>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <div className="flex flex-col items-start justify-between gap-6 border-t rule pt-10 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-2xl font-semibold tracking-[-0.02em] text-petrol">Ready to receive?</h2>
            <p className="mt-1 text-ink-muted">Create a wallet in under a minute. No password to remember.</p>
          </div>
          <div className="flex gap-3">
            <Button asChild size="lg" variant="dark">
              <Link href="/start">Get started <ArrowRight /></Link>
            </Button>
          </div>
        </div>
      </section>

      <section id="tech" className="mx-auto max-w-6xl px-4 pb-16 sm:px-6">
        <details className="border-t rule pt-6 text-sm text-ink-muted">
          <summary className="cursor-pointer font-medium text-charcoal">How it works, technically</summary>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <p><span className="font-medium text-charcoal">Altana</span> provides your wallet (a smart wallet secured by your passkey) and the secure, limited access monera uses for automatic conversion: a spending limit, approved contracts and an expiry, enforced by the wallet itself.</p>
            <p><span className="font-medium text-charcoal">Textile FX</span> provides exchange rates from professional market makers and settles each conversion on-chain.</p>
            <p><span className="font-medium text-charcoal">Celo</span> is the network where your money and every conversion live. Every transaction can be checked on Celoscan.</p>
            <p><span className="font-medium text-charcoal">x402</span> lets monera pay small fees for safety checks before converting, from a separate budget you set.</p>
          </div>
        </details>
      </section>

      <footer className="border-t rule">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 text-xs text-ink-muted sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <Logo />
          <p>monera never holds your money and does not accept bank transfers. <a href="#tech" className="underline">How it works</a>.</p>
        </div>
      </footer>
    </div>
  );
}

function FlowRow({ k, label, value, note, accent, last }: { k: string; label: string; value: string; note: string; accent?: boolean; last?: boolean }) {
  return (
    <div className={`grid grid-cols-[3rem_1fr] items-center gap-4 px-5 py-5 ${last ? "" : "border-b rule-dark"} ${accent ? "bg-petrol-700/50" : ""}`}>
      <span className="num font-mono text-xs text-ivory/40">{k}</span>
      <div className="flex items-baseline justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-[0.14em] text-ivory/50">{label}</p>
          <p className="mt-1 text-xs text-ivory/60">{note}</p>
        </div>
        <span className={`font-mono text-2xl font-medium tracking-tight ${accent ? "text-lime" : "text-ivory"}`}>{value}</span>
      </div>
    </div>
  );
}

function Point({ n, title, children }: { n: string; title: string; children: React.ReactNode }) {
  return (
    <div className="border-t-2 border-petrol pt-5">
      <span className="num font-mono text-xs text-teal-700">{n.padStart(2, "0")}</span>
      <h3 className="mt-2 text-lg font-semibold tracking-[-0.01em] text-petrol">{title}</h3>
      <p className="mt-2 text-[15px] leading-relaxed text-ink-muted">{children}</p>
    </div>
  );
}
