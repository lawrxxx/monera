"use client";
import { AlertTriangle } from "lucide-react";
import { RequireWallet } from "@/components/wallet/require-wallet";
import { PageHeader, SectionTitle } from "@/components/shared/page-header";
import { CopyButton } from "@/components/shared/copy-button";
import { AddressQR } from "@/components/receiving/qr";
import { AddressLink, TxLink } from "@/components/shared/explorer-link";
import { useActivity } from "@/components/activity/use-activity";
import { Badge } from "@/components/ui/badge";
import { fmtUnits, shortAddress, timeAgo } from "@/lib/utils";

export default function Receive() {
  return (
    <RequireWallet>
      {(v) => (
        <>
          <PageHeader eyebrow="Receive" title="Your receiving address">
            Share this address with whoever is paying you. It works whether or not the agent is active.
          </PageHeader>
          <div className="grid gap-12 lg:grid-cols-[1.3fr_1fr]">
            <div>
              <div className="grid gap-8 border-y rule py-8 sm:grid-cols-[auto_1fr] sm:items-center">
                <div className="bg-white p-4"><AddressQR value={v.wallet} /></div>
                <div className="min-w-0">
                  <p className="text-xs uppercase tracking-[0.14em] text-ink-muted">Address</p>
                  <p className="mt-2 break-all font-mono text-[15px] leading-relaxed text-charcoal">{v.wallet}</p>
                  <div className="mt-4 flex flex-wrap items-center gap-3">
                    <CopyButton value={v.wallet} label="Copy address" variant="dark" />
                    <AddressLink address={v.wallet} label="View on Celoscan" />
                  </div>
                </div>
              </div>

              <dl className="mt-8 divide-y rule border-y rule text-sm">
                <div className="flex justify-between py-3"><dt className="text-ink-muted">Network</dt><dd>Celo (chain 42220)</dd></div>
                <div className="flex justify-between py-3"><dt className="text-ink-muted">Asset to send</dt><dd>USD₮ (Tether USD) <span className="ml-1 font-mono text-xs text-ink-muted">{shortAddress("0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e")}</span></dd></div>
                <div className="flex justify-between py-3"><dt className="text-ink-muted">You will hold</dt><dd>{v.corridor ? `${v.corridor.tokenSymbol} — ${v.corridor.currencyName}` : "USD₮ (no currency chosen)"}</dd></div>
              </dl>
            </div>

            <div className="space-y-4">
              <div className="border-l-2 border-danger bg-white/60 p-5">
                <p className="flex items-center gap-2 font-medium text-danger"><AlertTriangle className="size-4" /> Before anyone sends</p>
                <ul className="mt-3 space-y-2 text-sm text-charcoal">
                  <li>Send <strong>only on the Celo network</strong>. The same address on Ethereum, Tron, BNB Chain or Solana is not monitored by monera, and funds sent there may be hard or impossible to recover.</li>
                  <li>Send <strong>USD₮</strong>. Other tokens arrive in the wallet but the agent does not convert them.</li>
                  <li>This is a crypto wallet, not a bank account. monera does not accept bank transfers or cash.</li>
                </ul>
              </div>
              <p className="text-xs text-ink-muted">Sending from an exchange? Choose withdrawal network &quot;Celo&quot;. If your sender only has USD₮ on another chain, they need to bridge it to Celo first.</p>
            </div>
          </div>
          <Incoming />
        </>
      )}
    </RequireWallet>
  );
}

function Incoming() {
  const { data } = useActivity(20_000);
  const incoming = (data?.transactions ?? []).filter((t) => t.kind === "incoming");
  return (
    <section className="mt-14">
      <SectionTitle aside={<span className="text-xs text-ink-muted">Checked every time the agent runs</span>}>Incoming</SectionTitle>
      {incoming.length === 0 ? (
        <p className="border-y rule py-8 text-center text-sm text-ink-muted">No incoming USD₮ seen yet.</p>
      ) : (
        <table className="w-full text-sm">
          <tbody>
            {incoming.map((t) => (
              <tr key={t.id} className="border-b rule">
                <td className="py-3 font-mono num">{fmtUnits(t.amountAtomic ?? "0", 6)} USD₮</td>
                <td className="py-3 text-ink-muted">from <span className="font-mono text-xs">{t.counterparty ? shortAddress(t.counterparty) : "—"}</span></td>
                <td className="py-3"><Badge tone="live">Confirmed</Badge></td>
                <td className="py-3 text-right"><TxLink hash={t.hash} /> <span className="ml-2 text-xs text-ink-muted">{timeAgo(t.createdAt)}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
