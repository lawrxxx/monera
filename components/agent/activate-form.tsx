"use client";
import { useState } from "react";
import type { WalletView } from "@/components/wallet/types";
import { useWallet } from "@/components/wallet/wallet-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Notice } from "@/components/shared/notice";
import { SectionTitle } from "@/components/shared/page-header";
import type { PreparedSession } from "@/lib/altana/browser";

type Stage = "form" | "review" | "signing" | "verifying" | "done";
const DURATIONS = [
  { h: 24, label: "1 day" },
  { h: 24 * 7, label: "7 days" },
  { h: 24 * 30, label: "30 days" },
];

interface QuoteLine { feeToken?: string; token?: string; symbol?: string; decimals?: number; needed?: string; balance?: string; sufficient?: boolean; reason?: string; value?: string }

export function ActivateForm({ v }: { v: WalletView }) {
  const { stored, refresh } = useWallet();
  const [cap, setCap] = useState("50");
  const [period, setPeriod] = useState<"day" | "week">("day");
  const [hours, setHours] = useState(24 * 7);
  const [x402, setX402] = useState("0.10");
  const [stage, setStage] = useState<Stage>("form");
  const [prep, setPrep] = useState<PreparedSession | null>(null);
  const [cost, setCost] = useState<{ lines: QuoteLine[]; balances: QuoteLine[]; complete: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [progress, setProgress] = useState<string[]>([]);

  async function review() {
    setErr(null);
    const r = await fetch("/api/session/prepare", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ spendCap: cap, period, durationHours: hours, x402Budget: x402 }) });
    const j = await r.json();
    if (!r.ok) return setErr(j.issues?.join("; ") ?? j.error);
    setPrep(j);
    setStage("review");
    if (!stored) return;
    try {
      const b = await import("@/lib/altana/browser");
      const q = await b.quoteGrant(stored, j);
      setCost(JSON.parse(JSON.stringify(q, (_k, val) => (typeof val === "bigint" ? val.toString() : val))));
    } catch (e) {
      setCost(null);
      setErr(`Could not price the grant: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function sign() {
    if (!prep || !stored) return;
    setErr(null);
    setStage("signing");
    setProgress([]);
    try {
      const b = await import("@/lib/altana/browser");
      const res = await b.grantSession(stored, prep, (s) => setProgress((p) => [...p, s]));
      if (res.status !== "granted") throw new Error(`Grant did not complete: ${res.legs.map((l) => `${l.kind} ${l.status}${l.reason ? ` (${l.reason})` : ""}`).join(", ")}`);
      setStage("verifying");
      for (let i = 0; i < 8; i++) {
        const r = await fetch("/api/session/activate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: prep.sessionId, transactionHash: res.transactionHash }) });
        if (r.ok) {
          setStage("done");
          await refresh();
          return;
        }
        const j = await r.json().catch(() => ({}));
        if (r.status !== 409 && r.status !== 503) throw new Error(j.error ?? "Verification failed");
        await new Promise((ok) => setTimeout(ok, 3000));
      }
      throw new Error("The grant was sent but is not visible on-chain yet. Refresh in a minute.");
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setErr(/NotAllowedError|cancel/i.test(m) ? "The passkey prompt was dismissed. Nothing was signed." : m);
      setStage("review");
    }
  }

  // A quote line names its fee token by address; decimals and symbol come from the matching balance row.
  const fmtNeed = (l: QuoteLine) => {
    const b = cost?.balances.find((x) => x.token?.toLowerCase() === l.feeToken?.toLowerCase()) ?? l;
    return l.needed && b.decimals !== undefined ? `${(Number(l.needed) / 10 ** b.decimals).toLocaleString("en-US", { maximumFractionDigits: 4 })} ${b.symbol ?? ""}` : "—";
  };

  return (
    <div className="grid gap-12 lg:grid-cols-[1fr_1fr]">
      <div>
        <SectionTitle>Set the agent&apos;s limits</SectionTitle>
        <div className="space-y-5 border-t rule pt-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="cap">Spending cap (USD₮)</Label>
              <Input id="cap" className="mt-1.5" inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} disabled={stage !== "form"} />
            </div>
            <div>
              <Label htmlFor="period">Per</Label>
              <Select id="period" className="mt-1.5" value={period} onChange={(e) => setPeriod(e.target.value as "day" | "week")} disabled={stage !== "form"}>
                <option value="day">day</option>
                <option value="week">week</option>
              </Select>
            </div>
          </div>
          <div>
            <Label>Permission lasts</Label>
            <div className="mt-1.5 flex gap-2">
              {DURATIONS.map((d) => (
                <Button key={d.h} type="button" size="sm" variant={hours === d.h ? "dark" : "outline"} onClick={() => setHours(d.h)} disabled={stage !== "form"}>
                  {d.label}
                </Button>
              ))}
            </div>
          </div>
          <div>
            <Label htmlFor="x402">Paid-services budget (USD₮)</Label>
            <Input id="x402" className="mt-1.5" inputMode="decimal" value={x402} onChange={(e) => setX402(e.target.value)} disabled={stage !== "form"} />
            <p className="mt-1.5 text-xs text-ink-muted">For paid checks the agent buys over x402 before converting (0.01 USD₮ each). Tracked separately from the spending cap.</p>
          </div>
          {stage === "form" && <Button onClick={review}>Review permission</Button>}
        </div>
      </div>

      <div>
        <SectionTitle>What you are allowing</SectionTitle>
        <ul className="divide-y rule border-y rule text-sm">
          <li className="py-3"><p className="font-medium">Spend up to {cap || "—"} USD₮ per {period}</p><p className="text-ink-muted">Enforced by your wallet contract. Network fees are paid from this cap too.</p></li>
          <li className="py-3"><p className="font-medium">Only convert through Textile</p><p className="text-ink-muted">It may approve USD₮ and call Textile&apos;s settlement contracts on Celo. Nothing else.</p></li>
          <li className="py-3"><p className="font-medium">Buy checks up to {x402 || "—"} USD₮ in total</p><p className="text-ink-muted">Enforced by monera and the Altana SDK before signing, not by the contract.</p></li>
          <li className="py-3"><p className="font-medium">Expire in {DURATIONS.find((d) => d.h === hours)?.label}</p><p className="text-ink-muted">Or earlier, whenever you revoke it in one transaction.</p></li>
          <li className="py-3"><p className="font-medium">Never</p><p className="text-ink-muted">send your money to other addresses, change its limits, or touch your passkey.</p></li>
        </ul>

        {stage !== "form" && prep && (
          <div className="mt-6 space-y-4">
            <div className="border-y rule py-3 text-sm">
              <p className="text-xs uppercase tracking-[0.14em] text-ink-muted">Cost to grant (from the Altana relay)</p>
              {cost ? (
                <>
                  {cost.lines.map((l, i) => (
                    <div key={i} className="mt-2 flex justify-between"><span className="text-ink-muted">Relay quote, per registration step</span><span className="font-mono">{fmtNeed(l)}</span></div>
                  ))}
                  {cost.balances.map((b, i) => (
                    <div key={i} className="mt-1 flex justify-between"><span className="text-ink-muted">Your {b.symbol} balance</span><span className={`font-mono ${b.sufficient ? "" : "text-danger"}`}>{b.balance && b.decimals !== undefined ? (Number(b.balance) / 10 ** b.decimals).toLocaleString("en-US", { maximumFractionDigits: 4 }) : "—"}</span></div>
                  ))}
                  {cost.lines.some((l) => l.reason) && <p className="mt-2 text-xs text-danger">{cost.lines.find((l) => l.reason)?.reason}</p>}
                </>
              ) : (
                <p className="mt-2 text-ink-muted">{err ? "Unavailable" : "Pricing…"}</p>
              )}
            </div>
            <details className="text-xs text-ink-muted">
              <summary className="cursor-pointer">Advanced details</summary>
              <div className="mt-2 space-y-1 break-all font-mono">
                <p>agent key: {prep.sessionAddress}</p>
                <p>expiry (unix): {prep.expiry}</p>
                {prep.permissions.calls.map((c, i) => <p key={i}>call: {"to" in c ? c.to : "*"} {"signature" in c && c.signature ? c.signature : "(any function)"}</p>)}
                {prep.permissions.spend.map((s, i) => <p key={i}>spend: {s.limit} atomic of {s.token} per {s.period}</p>)}
              </div>
            </details>
            <div className="flex flex-wrap gap-3">
              <Button size="lg" onClick={sign} disabled={stage === "signing" || stage === "verifying" || (cost ? !cost.balances.every((b) => b.sufficient) : false)}>
                {stage === "signing" ? "Confirm with your passkey…" : stage === "verifying" ? "Verifying on Celo…" : "Sign with passkey"}
              </Button>
              <Button variant="outline" onClick={() => { setStage("form"); setPrep(null); setCost(null); }} disabled={stage === "signing" || stage === "verifying"}>Change limits</Button>
            </div>
            {progress.length > 0 && <p className="text-xs text-ink-muted">Progress: {progress.join(" → ")}</p>}
            {cost && !cost.balances.every((b) => b.sufficient) && <Notice tone="warn">Add CELO to your wallet ({v.wallet.slice(0, 8)}…) to cover the one-time registration, then review again.</Notice>}
          </div>
        )}
        {err && <Notice tone="danger" className="mt-4">{err}</Notice>}
      </div>
    </div>
  );
}
