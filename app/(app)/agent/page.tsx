"use client";
import { useState } from "react";
import { ShieldAlert } from "lucide-react";
import { RequireWallet } from "@/components/wallet/require-wallet";
import { useWallet } from "@/components/wallet/wallet-provider";
import type { WalletView } from "@/components/wallet/types";
import { PageHeader, SectionTitle } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/shared/notice";
import { AddressLink, TxLink } from "@/components/shared/explorer-link";
import { ActivateForm } from "@/components/agent/activate-form";
import { agentStatus } from "@/components/agent/status";
import { fmtUnits } from "@/lib/utils";

export default function AgentPage() {
  return <RequireWallet>{(v) => <AgentInner v={v} />}</RequireWallet>;
}

function AgentInner({ v }: { v: WalletView }) {
  const st = agentStatus(v.session);
  const s = v.session;
  return (
    <>
      <PageHeader eyebrow="Agent" title="Your conversion agent">
        The agent acts through its own limited key on your wallet. Your passkey stays the owner; you can stop the agent at any time.
      </PageHeader>
      <div className="mb-10 flex flex-wrap items-center gap-3">
        <Badge tone={st.tone} className="text-sm">{st.label}</Badge>
        <span className="text-sm text-ink-muted">{st.detail}</span>
      </div>
      {s && (st.key === "active" || st.key === "paused") ? <ActiveView v={v} /> : (
        <>
          {s && (st.key === "revoked" || st.key === "expired") && <PastSession v={v} />}
          <ActivateForm v={v} />
        </>
      )}
    </>
  );
}

function ActiveView({ v }: { v: WalletView }) {
  const s = v.session!;
  const { stored, refresh } = useWallet();
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "danger" | "info"; text: string; hash?: string } | null>(null);
  const x402Left = BigInt(s.x402BudgetAtomic) - BigInt(s.x402SpentAtomic);

  async function revoke() {
    if (!stored) return setMsg({ tone: "danger", text: "This device has no passkey for the wallet. Connect it first." });
    setBusy("revoke");
    setMsg(null);
    try {
      const b = await import("@/lib/altana/browser");
      const res = await b.revokeSession(stored, s.sessionPublicKey);
      for (let i = 0; i < 8; i++) {
        const r = await fetch("/api/session/revoked", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: s.id, transactionHash: res.transactionHash }) });
        if (r.ok) {
          setMsg({ tone: "ok", text: "Revoked and verified on-chain.", hash: res.transactionHash });
          await refresh();
          return;
        }
        if (r.status !== 409 && r.status !== 503) throw new Error((await r.json()).error);
        await new Promise((ok) => setTimeout(ok, 3000));
      }
      setMsg({ tone: "info", text: "Revoke sent; still waiting to see it on-chain.", hash: res.transactionHash });
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setMsg({ tone: "danger", text: /NotAllowedError|cancel/i.test(m) ? "The passkey prompt was dismissed. The agent is still active." : m });
    } finally {
      setBusy(null);
    }
  }

  async function post(path: string, body: unknown, label: string) {
    setBusy(label);
    setMsg(null);
    const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    setBusy(null);
    await refresh();
    return { ok: r.ok, j };
  }

  return (
    <div className="grid gap-12 lg:grid-cols-[1.3fr_1fr]">
      <div>
        <SectionTitle aside={<span className="text-xs text-ink-muted">{s.lastVerifiedAt ? `verified on-chain ${new Date(s.lastVerifiedAt).toLocaleTimeString()}` : ""}</span>}>Permissions</SectionTitle>
        <dl className="divide-y rule border-y rule text-sm">
          <Perm k="Spending cap" v={`${fmtUnits(s.spendCapAtomic, 6)} USD₮ per ${s.spendPeriod}`} help="The most USD₮ the agent can move in each period, fees included. Enforced by your wallet contract." />
          <Perm k="Remaining authority" v={s.authority ? (s.authority.readable ? `${fmtUnits(s.authority.remaining, 6)} USD₮` : "unreadable right now") : "—"} help="Read live from your wallet contract's own spending record." />
          <Perm k="Tokens" v="USD₮ — approve only" help="It can authorise Textile to take USD₮ for a swap. It cannot transfer USD₮ or touch other tokens." />
          <Perm k="Contracts" v={<span className="flex flex-col items-end gap-1">{s.allowedTargets.map((t) => <span key={t.to} className="text-right"><span className="text-ink-muted">{t.label}</span> <AddressLink address={t.to} /></span>)}</span>} help="Any other contract call is refused by the wallet before it runs." />
          <Perm k="Operations" v="Approve USD₮ · settle Textile FX orders" />
          <Perm k="Paid-services budget (x402)" v={`${fmtUnits(x402Left > 0n ? x402Left.toString() : "0", 6)} of ${fmtUnits(s.x402BudgetAtomic, 6)} USD₮ left`} help="Checked by monera and the Altana SDK before each payment is signed. Not enforced by the wallet contract." />
          <Perm k="Expires" v={new Date(s.expiry * 1000).toLocaleString()} />
          <Perm k="Grant transaction" v={<TxLink hash={s.grantTxHash} />} />
        </dl>
        <details className="mt-4 text-xs text-ink-muted">
          <summary className="cursor-pointer">Advanced details</summary>
          <div className="mt-2 space-y-1 break-all font-mono">
            <p>agent key address: {s.sessionAddress}</p>
            <p>account key hash: {s.keyHash}</p>
            <p>on-chain present: {String(s.onChainPresent)}</p>
          </div>
        </details>
      </div>

      <div className="space-y-8">
        <div className="border-2 border-danger/70 p-5">
          <p className="flex items-center gap-2 font-semibold text-danger"><ShieldAlert className="size-4" /> Revoke the agent</p>
          <p className="mt-2 text-sm text-ink-muted">One transaction signed with your passkey removes the agent&apos;s key from your wallet. Your funds and your address are not affected.</p>
          <Button variant="danger" className="mt-4 w-full" size="lg" onClick={revoke} disabled={busy !== null}>
            {busy === "revoke" ? "Confirm with your passkey…" : "Revoke permission"}
          </Button>
        </div>

        <div className="border-y rule py-5">
          <p className="font-medium">{s.paused ? "Agent paused" : "Pause the agent"}</p>
          <p className="mt-1 text-sm text-ink-muted">A pause stops monera from acting but leaves the permission on-chain. Use revoke to remove it.</p>
          <Button variant="outline" className="mt-3" disabled={busy !== null} onClick={async () => { const r = await post("/api/session/pause", { paused: !s.paused }, "pause"); if (!r.ok) setMsg({ tone: "danger", text: r.j.error }); }}>
            {s.paused ? "Resume" : "Pause"}
          </Button>
        </div>

        <div className="border-b rule pb-5">
          <p className="font-medium">Prove the limits hold</p>
          <p className="mt-1 text-sm text-ink-muted">The agent attempts a call outside its allowlist with monera&apos;s own checks switched off, so your wallet contract has to refuse it. The call is a zero approval: nothing can move.</p>
          <Button variant="outline" className="mt-3" disabled={busy !== null} onClick={async () => { const r = await post("/api/agent/enforcement-test", {}, "test"); setMsg(r.ok ? { tone: r.j.rejected ? "ok" : "danger", text: `${r.j.rejected ? "Rejected" : "NOT rejected"}: ${r.j.detail}`, hash: r.j.hash } : { tone: "danger", text: r.j.error }); }}>
            {busy === "test" ? "Testing…" : "Run enforcement test"}
          </Button>
        </div>
        {msg && <Notice tone={msg.tone === "ok" ? "ok" : msg.tone === "danger" ? "danger" : "info"}>{msg.text} {msg.hash && <TxLink hash={msg.hash} />}</Notice>}
      </div>
    </div>
  );
}

function PastSession({ v }: { v: WalletView }) {
  const s = v.session!;
  const { refresh } = useWallet();
  const [res, setRes] = useState<{ rejected: boolean; detail: string; hash?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="mb-12 border-y rule py-5 text-sm">
      <p className="font-medium">Previous permission: {s.status}</p>
      <p className="mt-1 text-ink-muted">Revoke transaction: <TxLink hash={s.revokeTxHash} /></p>
      {s.status === "revoked" && (
        <div className="mt-3">
          <Button variant="outline" size="sm" disabled={busy} onClick={async () => { setBusy(true); const r = await fetch("/api/agent/enforcement-test", { method: "POST" }); setRes(await r.json()); setBusy(false); await refresh(); }}>
            {busy ? "Testing…" : "Prove the revoked agent cannot act"}
          </Button>
          {res && <p className="mt-2 text-ink-muted">{res.rejected ? "Refused" : "NOT refused"}: {res.detail} {res.hash && <TxLink hash={res.hash} />}</p>}
        </div>
      )}
    </div>
  );
}

function Perm({ k, v, help }: { k: string; v: React.ReactNode; help?: string }) {
  return (
    <div className="grid gap-1 py-3 sm:grid-cols-[11rem_1fr]">
      <dt className="text-ink-muted">{k}</dt>
      <dd className="sm:text-right">
        <div className="text-charcoal">{v}</div>
        {help && <p className="mt-0.5 text-xs text-ink-muted">{help}</p>}
      </dd>
    </div>
  );
}
