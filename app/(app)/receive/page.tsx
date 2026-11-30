"use client";
import { ActivationNotice } from "@/components/wallet/activation-notice";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { RequireWallet } from "@/components/wallet/require-wallet";
import { PageHeader, SectionTitle } from "@/components/shared/page-header";
import { CopyButton } from "@/components/shared/copy-button";
import { AddressQR } from "@/components/receiving/qr";
import { AddressLink, TxLink } from "@/components/shared/explorer-link";
import { useActivity } from "@/components/activity/use-activity";
import { Badge } from "@/components/ui/badge";
import { agentStatus } from "@/components/agent/status";
import { fmtUnits, shortAddress, timeAgo } from "@/lib/utils";

export default function Receive() {
  return (
    <RequireWallet>
      {(v) => {
        const st = agentStatus(v.session);
        return (
          <>
            <PageHeader eyebrow="Receive" title="Your receiving address">
              Share this address with anyone paying you. Your wallet can receive supported payments whether automatic conversion is on or off.
            </PageHeader>

            <div className="mb-8 grid grid-cols-2 gap-px overflow-hidden border-2 border-petrol bg-petrol text-ivory">
              <div className="bg-petrol p-4">
                <p className="text-xs uppercase tracking-[0.14em] text-ivory/60">Network</p>
                <p className="mt-1 text-xl font-semibold">Celo</p>
              </div>
              <div className="bg-petrol p-4">
                <p className="text-xs uppercase tracking-[0.14em] text-ivory/60">Accepted token</p>
                <p className="mt-1 text-xl font-semibold">USDT</p>
              </div>
            </div>

            <div className="grid gap-10 lg:grid-cols-[1.3fr_1fr]">
              <div>
                <div className="grid gap-6 border-y rule py-6 sm:grid-cols-[auto_1fr] sm:items-center">
                  <div className="mx-auto bg-white p-4 sm:mx-0"><AddressQR value={v.wallet} /></div>
                  <div className="min-w-0">
                    <p className="text-xs uppercase tracking-[0.14em] text-ink-muted">Wallet address</p>
                    <p className="mt-2 break-all font-mono text-[15px] leading-relaxed text-charcoal">{v.wallet}</p>
                    <div className="mt-4 flex flex-wrap items-center gap-3">
                      <CopyButton value={v.wallet} label="Copy address" variant="dark" />
                      <AddressLink address={v.wallet} label="View on Celoscan" />
                    </div>
                  </div>
                </div>
                <dl className="mt-6 divide-y rule border-y rule text-sm">
                  <div className="flex justify-between gap-4 py-3"><dt className="text-ink-muted">Network</dt><dd>Celo</dd></div>
                  <div className="flex justify-between gap-4 py-3"><dt className="text-ink-muted">Accepted token</dt><dd className="text-right">USDT (Tether) <span className="ml-1 hidden font-mono text-xs text-ink-muted sm:inline">{shortAddress("0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e")}</span></dd></div>
                  <div className="flex justify-between gap-4 py-3"><dt className="text-ink-muted">Preferred currency</dt><dd className="text-right">{v.corridor ? `${v.corridor.tokenSymbol} (${v.corridor.currencyName})` : "Not chosen yet"}</dd></div>
                  <div className="flex justify-between gap-4 py-3"><dt className="text-ink-muted">Automatic conversion</dt><dd className="flex items-center gap-2"><Badge tone={st.tone}>{st.label}</Badge><Link href="/automatic" className="text-xs text-petrol underline underline-offset-4">Change</Link></dd></div>
                </dl>
              </div>

              <div className="space-y-4">
                <div className="border-l-2 border-danger bg-white/70 p-5">
                  <p className="flex items-center gap-2 font-semibold text-danger"><AlertTriangle className="size-4" /> Tell your sender</p>
                  <ul className="mt-3 space-y-2.5 text-sm text-charcoal">
                    <li>Send <strong>USDT</strong> on the <strong>Celo</strong> network only.</li>
                    <li>Sending USDT on another network (such as Ethereum, Tron, BNB Chain or Solana) to this address may result in lost funds.</li>
                    <li>Other tokens may arrive in your wallet, but monera only converts USDT.</li>
                    <li>This is a digital wallet, not a bank account. It can&apos;t receive bank transfers or cash.</li>
                  </ul>
                </div>
                <p className="text-xs text-ink-muted">Sending from an exchange? Choose &quot;Celo&quot; as the withdrawal network.</p>
              </div>
            </div>
            <div className="mt-8"><ActivationNotice v={v} /></div>
            <Incoming />
          </>
        );
      }}
    </RequireWallet>
  );
}

function Incoming() {
  const { data } = useActivity(20_000);
  const incoming = (data?.transactions ?? []).filter((t) => t.kind === "incoming");
  return (
    <section className="mt-12">
      <SectionTitle aside={<span className="text-xs text-ink-muted">Confirmed on Celo</span>}>Payments received</SectionTitle>
      {!data ? (
        <p className="border-y rule py-8 text-center text-sm text-ink-muted" role="status">Checking for payments…</p>
      ) : incoming.length === 0 ? (
        <p className="border-y rule py-8 text-center text-sm text-ink-muted">No payments received yet. Share your address to get started.</p>
      ) : (
        <ul className="divide-y rule border-y rule text-sm">
          {incoming.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3">
              <span>
                <span className="num font-mono">{fmtUnits(t.amountAtomic ?? "0", 6)} USDT</span>
                <span className="ml-2 text-xs text-ink-muted">from {t.counterparty ? shortAddress(t.counterparty) : "—"}</span>
              </span>
              <span className="flex items-center gap-3">
                <Badge tone="live">Payment received</Badge>
                <TxLink hash={t.hash} />
                <span className="text-xs text-ink-muted">{timeAgo(t.createdAt)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
