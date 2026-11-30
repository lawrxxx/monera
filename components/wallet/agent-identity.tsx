"use client";
import { useCallback, useEffect, useState } from "react";
import { BadgeCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/shared/notice";
import { TxLink, AddressLink } from "@/components/shared/explorer-link";
import { useWallet } from "./wallet-provider";
import { fmtUnits } from "@/lib/utils";
import { explainFeeShortfall } from "@/lib/altana/fees";

type Status = { count: string; registry: string; agent: null | { agentId: string; owner: string; ownedByWallet: boolean; page: string | null } };
const saved = (w: string) => `monera:agent-identity:v1:${w.toLowerCase()}`;

/**
 * ERC-8004 identity for this wallet (monera's agent wallet). Read from Celo;
 * registering is one transaction the wallet's passkey approves.
 */
export function AgentIdentity({ wallet }: { wallet: `0x${string}` }) {
  const { stored } = useWallet();
  const [st, setSt] = useState<Status | null>(null);
  const [local, setLocal] = useState<{ agentId: string; tx?: string } | null>(null);
  const [fee, setFee] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "danger" | "info"; text: string } | null>(null);

  const load = useCallback(async () => {
    let l: { agentId: string; tx?: string } | null = null;
    try {
      l = JSON.parse(localStorage.getItem(saved(wallet)) ?? "null");
    } catch {
      l = null;
    }
    setLocal(l);
    const r = await fetch(`/api/identity${l?.agentId ? `?agentId=${l.agentId}` : ""}`, { cache: "no-store" }).catch(() => null);
    if (r?.ok) setSt(await r.json());
  }, [wallet]);
  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const registered = st ? BigInt(st.count) > 0n : null;
  useEffect(() => {
    if (registered !== false || !stored) return;
    let live = true;
    void (async () => {
      try {
        const b = await import("@/lib/altana/browser");
        const q = await b.quoteAgentIdentity(stored);
        if (live) setFee(`${fmtUnits(q.fee.toString(), 6, 4)} USDT`);
      } catch (e) {
        if (live) setFee(explainFeeShortfall(e instanceof Error ? e.message : String(e)) ?? "Unavailable right now");
      }
    })();
    return () => {
      live = false;
    };
  }, [registered, stored]);

  async function register() {
    if (!stored) return setMsg({ tone: "danger", text: "Open your wallet on this device first." });
    setBusy(true);
    setMsg(null);
    try {
      const b = await import("@/lib/altana/browser");
      const out = await b.registerAgentIdentity(stored);
      if (out.status === "registered") {
        localStorage.setItem(saved(wallet), JSON.stringify({ agentId: out.agentId, tx: out.transactionHash }));
        setMsg({ tone: "ok", text: `Registered as agent #${out.agentId}.` });
      } else if (out.status === "skipped" && out.reason === "already-registered") setMsg({ tone: "info", text: "This wallet already has an ERC-8004 identity, so nothing was sent." });
      else setMsg({ tone: "danger", text: out.status === "failed" ? (explainFeeShortfall(out.reason) ?? `Registration didn't go through: ${out.reason}`) : "Registration was skipped." });
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setMsg({ tone: "danger", text: /NotAllowedError|cancel|Failed to request credential/i.test(m) ? "You cancelled. Nothing was sent." : `Registration didn't go through. ${m.slice(0, 160)}` });
    } finally {
      setBusy(false);
      await load();
    }
  }

  return (
    <div className="text-sm">
      <p className="text-ink-muted">Your wallet is monera&apos;s agent wallet: it&apos;s the account that receives, converts and sends for you. ERC-8004 is a public registry where agents are listed, recorded on Celo.</p>
      <dl className="mt-3 divide-y rule border-y rule">
        <div className="flex justify-between gap-4 py-2.5"><dt className="text-ink-muted">Agent wallet</dt><dd><AddressLink address={wallet} /></dd></div>
        <div className="flex justify-between gap-4 py-2.5">
          <dt className="text-ink-muted">ERC-8004 identity</dt>
          <dd className="text-right">{registered === null ? "Checking…" : registered ? <span className="inline-flex items-center gap-1 text-ok"><BadgeCheck className="size-4" /> Registered</span> : "Not registered"}</dd>
        </div>
        {st?.agent && (
          <div className="flex justify-between gap-4 py-2.5">
            <dt className="text-ink-muted">Agent number</dt>
            <dd className="text-right">#{st.agent.agentId} {st.agent.ownedByWallet ? "· owned by this wallet" : <span className="text-danger">· not owned by this wallet</span>} {st.agent.page && <a className="ml-1 text-petrol underline" href={st.agent.page} target="_blank" rel="noreferrer">View</a>}</dd>
          </div>
        )}
        {local?.tx && <div className="flex justify-between gap-4 py-2.5"><dt className="text-ink-muted">Registration</dt><dd><TxLink hash={local.tx} label="View on Celoscan" /></dd></div>}
        {st && <div className="flex justify-between gap-4 py-2.5"><dt className="text-ink-muted">Registry</dt><dd><AddressLink address={st.registry} /></dd></div>}
      </dl>
      {registered === false && (
        <div className="mt-4">
          <p className="text-ink-muted">Registering is one transaction from this wallet, approved with your passkey. Network fee: <span className="font-medium text-charcoal">{fee ?? "working it out…"}</span>.</p>
          <Button className="mt-3" onClick={register} disabled={busy || !stored}>{busy ? "Confirm on your device…" : "Register ERC-8004 identity"}</Button>
        </div>
      )}
      {msg && <Notice tone={msg.tone === "ok" ? "ok" : msg.tone === "danger" ? "danger" : "info"} className="mt-4">{msg.text}</Notice>}
    </div>
  );
}
