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

            {/* Flow: USD₮ -> agent -> local */}
            <div aria-label="How money moves" className="border rule-dark">
              <FlowRow k="01" label="You receive" value="USD₮" note="from anyone, on Celo" />
              <FlowRow k="02" label="Your agent" value="monera" note="gets a Textile FX quote, checks it against your rules" accent />
              <FlowRow k="03" label="You hold" value="cNGN" note="or IDRX, wARS, wBRL and more" last />
            </div>
          </div>
        </div>
      </section>

      {/* THREE THINGS */}
      <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <div className="grid gap-x-10 gap-y-10 md:grid-cols-3">
          <Point n="1" title="Receive international stablecoins">
            Share one address. Anyone, anywhere, can send you USD₮ on Celo. Receiving never depends on the agent, so your address keeps working whatever you decide about automation.
          </Point>
          <Point n="2" title="Convert into your local currency">
            Pick the currency you want to hold. Your agent asks Textile FX, a network of professional market makers, for a firm price and converts only when it meets your terms.
          </Point>
          <Point n="3" title="Control the agent">
            The agent gets a separate, limited key: a spending cap, a short list of contracts it may touch, and an expiry. Revoke it in one transaction and it stops.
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
              ["Create your wallet", "A smart wallet secured by your device passkey — Face ID, Touch ID or your PIN. No seed phrase. Built on Altana."],
              ["Choose your currency", "Nigeria → cNGN, Indonesia → IDRX, Argentina → wARS, Brazil → wBRL, and every other live Textile corridor."],
              ["Set the agent's limits", "How much it may convert, for how long, the lowest rate you accept, and a small budget for paid checks."],
              ["Get paid, get local", "When USD₮ arrives the agent quotes, checks, converts and shows you the transaction on Celoscan."],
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
            <h2 className="mt-2 text-3xl font-semibold tracking-[-0.02em] text-petrol">Live corridors, checked now.</h2>
            <p className="mt-4 text-[15px] leading-relaxed text-ink-muted">
              Every currency here is listed in Textile&apos;s official address book and its token was read from Celo. Liquidity is checked live; a currency with no market makers online says so instead of showing a number.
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
            <h2 className="mt-2 text-3xl font-semibold tracking-[-0.02em]">Your money. The agent&apos;s permission.</h2>
            <p className="mt-4 text-[15px] leading-relaxed text-ivory/70">
              You own the wallet; the agent holds a permission slip. The rules below are enforced by your wallet&apos;s smart contract on Celo, not by a promise from us. A call outside them is refused before it can run.
            </p>
            <ul className="mt-8 space-y-3 text-sm text-ivory/80">
              <li className="flex gap-3"><span className="mt-2 size-1.5 shrink-0 bg-lime" />The agent cannot change its own limits or grant itself new ones.</li>
              <li className="flex gap-3"><span className="mt-2 size-1.5 shrink-0 bg-lime" />The agent&apos;s key is not your key: revoking it never locks you out.</li>
              <li className="flex gap-3"><span className="mt-2 size-1.5 shrink-0 bg-lime" />Paid services the agent buys (x402) come out of a separate, visible budget.</li>
            </ul>
          </div>
          <div className="border rule-dark font-mono text-[13px]">
            <div className="flex items-center justify-between border-b rule-dark px-5 py-3 text-xs uppercase tracking-[0.14em] text-ivory/50">
              <span>Agent permission</span>
              <span className="text-lime">example</span>
            </div>
            {[
              ["Spending cap", "50.00 USD₮ / day"],
              ["Tokens", "USD₮ (approve only)"],
              ["Contracts", "Textile reactor · vault executor"],
              ["Paid services", "0.10 USD₮ budget"],
              ["Expires", "in 7 days"],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 border-b rule-dark px-5 py-3">
                <span className="text-ivory/55">{k}</span>
                <span className="text-right text-ivory">{v}</span>
              </div>
            ))}
            <div className="flex items-center justify-between px-5 py-4">
              <span className="text-ivory/55">Revoke</span>
              <span className="bg-lime px-2 py-0.5 text-petrol">one transaction</span>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <div className="flex flex-col items-start justify-between gap-6 border-t rule pt-10 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-2xl font-semibold tracking-[-0.02em] text-petrol">Ready to receive?</h2>
            <p className="mt-1 text-ink-muted">Create a wallet in under a minute. Your passkey is the only key.</p>
          </div>
          <div className="flex gap-3">
            <Button asChild size="lg" variant="dark">
              <Link href="/start">Get started <ArrowRight /></Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href="/demo">Try the demo</Link>
            </Button>
          </div>
        </div>
      </section>

      <footer className="border-t rule">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 text-xs text-ink-muted sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <Logo />
          <p>Wallets by Altana · FX by Textile · Settles on Celo. monera does not hold your funds and does not offer bank deposits.</p>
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
