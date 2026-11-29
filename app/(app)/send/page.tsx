"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, ClipboardPaste, Loader2, XCircle } from "lucide-react";
import type { Address, Hex } from "viem";
import { RequireWallet } from "@/components/wallet/require-wallet";
import { useWallet } from "@/components/wallet/wallet-provider";
import type { WalletView } from "@/components/wallet/types";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Notice } from "@/components/shared/notice";
import { TxLink } from "@/components/shared/explorer-link";
import { cn } from "@/lib/utils";
import { checkRecipient, formatAmount, parseAmount } from "@/lib/send/address";
import type { SendableToken } from "@/lib/send/tokens";

type TokenRow = SendableToken & { balanceAtomic: string | null };
interface Prepared { token: SendableToken; to: Address; amountAtomic: string; balanceAtomic: string; call: { to: Address; data: Hex; value: string }; warnings: string[] }
interface Fee { feeToken: Address; feeSymbol: string; feeDecimals: number; feeAtomic: bigint; setupWei: bigint; deficit: boolean; feeTokenBalance: bigint | null }
type Stage = "edit" | "review" | "approving" | "processing" | "complete" | "failed" | "unknown";

const NATIVE = "0x0000000000000000000000000000000000000000" as Address;
const NOT_ENOUGH = "You don't have enough funds for this transfer and its network fee.";

export default function Send() {
  return <RequireWallet>{(v) => <SendFlow v={v} />}</RequireWallet>;
}

function SendFlow({ v }: { v: WalletView }) {
  const { stored } = useWallet();
  const [tokens, setTokens] = useState<TokenRow[] | null>(null);
  const [celoWei, setCeloWei] = useState<bigint | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  const [sel, setSel] = useState<Address | null>(null);
  const [addr, setAddr] = useState("");
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [prep, setPrep] = useState<Prepared | null>(null);
  const [fee, setFee] = useState<Fee | null>(null);
  const [feeState, setFeeState] = useState<"idle" | "loading" | "error">("idle");
  const [feeMsg, setFeeMsg] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage>("edit");
  const [ack, setAck] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [hash, setHash] = useState<Hex | null>(null);
  const [failReason, setFailReason] = useState<string | null>(null);
  const [pasteMsg, setPasteMsg] = useState<string | null>(null);
  const seq = useRef(0);

  const loadBalances = useCallback(async () => {
    const r = await fetch("/api/send/balances", { cache: "no-store" });
    if (!r.ok) return setLoadErr(true);
    const j = (await r.json()) as { tokens: TokenRow[]; celoWei: string | null };
    setTokens(j.tokens);
    setCeloWei(j.celoWei ? BigInt(j.celoWei) : null);
    setLoadErr(false);
  }, []);
  useEffect(() => {
    const t = setTimeout(() => void loadBalances().catch(() => setLoadErr(true)), 0);
    return () => clearTimeout(t);
  }, [loadBalances]);

  const token = tokens?.find((t) => t.address === sel) ?? null;
  const balance = token?.balanceAtomic != null ? BigInt(token.balanceAtomic) : null;
  const recipient = useMemo(() => (addr ? checkRecipient(addr, v.wallet) : null), [addr, v.wallet]);
  const amountAtomic = token ? parseAmount(amount, token.decimals) : null;
  const amountProblem = !token || !amount ? null : amountAtomic === null ? `Enter a number, using at most ${token.decimals} decimal places.` : amountAtomic <= 0n ? "Enter an amount above zero." : balance !== null && amountAtomic > balance ? NOT_ENOUGH : null;
  const sameToken = Boolean(fee && token && fee.feeToken.toLowerCase() === token.address.toLowerCase());
  const total = fee && amountAtomic !== null && sameToken ? amountAtomic + fee.feeAtomic : amountAtomic;
  const fundsProblem = (() => {
    if (!fee || amountAtomic === null || !token || balance === null) return null;
    if (fee.deficit) return NOT_ENOUGH;
    if (sameToken && amountAtomic + fee.feeAtomic > balance) return NOT_ENOUGH;
    if (!sameToken && fee.feeTokenBalance !== null && fee.feeAtomic > fee.feeTokenBalance) return NOT_ENOUGH;
    if (fee.setupWei > 0n && celoWei !== null && celoWei < fee.setupWei + (fee.feeToken === NATIVE ? fee.feeAtomic : 0n)) return NOT_ENOUGH;
    return null;
  })();

  // Prepare (server checks) + fee quote (Altana relay) whenever the inputs are valid.
  const quote = useCallback(async (atomicOverride?: bigint): Promise<{ p: Prepared; f: Fee } | null> => {
    if (!token || !recipient?.ok || !stored) return null;
    const amt = atomicOverride ?? amountAtomic;
    if (amt === null || amt <= 0n) return null;
    const my = ++seq.current;
    setFeeState("loading");
    setFeeMsg(null);
    try {
      const r = await fetch("/api/send/prepare", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: token.address, to: recipient.address, amount: formatAmount(amt, token.decimals, token.decimals).replace(/,/g, ""), chainId: token.chainId }) });
      const j = await r.json();
      if (!r.ok) throw Object.assign(new Error(j.error ?? "Couldn't check this transfer."), { plain: true });
      const p = j as Prepared;
      const b = await import("@/lib/altana/browser");
      const accepted = await b.relayFeeTokens();
      const isAccepted = (a: string) => accepted.some((x) => x.address.toLowerCase() === a.toLowerCase());
      const usdt = tokens!.find((t) => t.symbol === "USDT")!;
      const prefs = [token.address, usdt.address, NATIVE].filter((a, i, all) => isAccepted(a) && all.indexOf(a) === i);
      const q = await b.quoteWithPasskey(stored, [p.call], prefs);
      const ft = accepted.find((x) => x.address.toLowerCase() === q.feeToken.toLowerCase());
      const row = tokens!.find((t) => t.address.toLowerCase() === q.feeToken.toLowerCase());
      const f: Fee = {
        feeToken: q.feeToken as Address,
        feeSymbol: ft?.isNative ? "CELO" : row?.symbol ?? ft?.symbol ?? "",
        feeDecimals: ft?.decimals ?? 18,
        feeAtomic: q.fee,
        setupWei: q.value,
        deficit: q.feeTokenDeficit > 0n,
        feeTokenBalance: ft?.isNative ? celoWei : row?.balanceAtomic != null ? BigInt(row.balanceAtomic) : null,
      };
      if (my !== seq.current) return null;
      setPrep(p);
      setFee(f);
      setFeeState("idle");
      return { p, f };
    } catch (e) {
      if (my !== seq.current) return null;
      const m = e instanceof Error ? e.message : String(e);
      setPrep(null);
      setFee(null);
      setFeeState("error");
      setFeeMsg((e as { plain?: boolean }).plain ? m : /not enough|insufficient|deficit|needs about/i.test(m) ? `${NOT_ENOUGH} ${relayDetail(m)}` : "We couldn't work out the network fee right now. Please try again in a moment.");
      return null;
    }
  }, [token, recipient, stored, amountAtomic, tokens, celoWei]);

  useEffect(() => {
    if (stage !== "edit" || !token || !recipient?.ok || amountAtomic === null || amountAtomic <= 0n || amountProblem) return;
    const t = setTimeout(() => void quote(), 600);
    return () => clearTimeout(t);
  }, [stage, token, recipient, amountAtomic, amountProblem, quote]);

  async function sendMax() {
    if (!token || balance === null || balance === 0n) return;
    setAmount(formatAmount(balance, token.decimals, token.decimals).replace(/,/g, ""));
    if (!recipient?.ok) return;
    const first = await quote(balance);
    if (first && first.f.feeToken.toLowerCase() === token.address.toLowerCase()) {
      const max = balance - first.f.feeAtomic;
      if (max <= 0n) return setFeeMsg(NOT_ENOUGH);
      setAmount(formatAmount(max, token.decimals, token.decimals).replace(/,/g, ""));
    }
  }

  async function paste() {
    setPasteMsg(null);
    try {
      const t = await navigator.clipboard.readText();
      setAddr(t.trim());
    } catch {
      setPasteMsg("Your browser didn't allow pasting here. Press and hold the field, then choose Paste.");
    }
  }

  async function confirmSend() {
    if (!stored || !token || !recipient?.ok || amountAtomic === null) return;
    setErr(null);
    setStage("approving");
    // Re-check balance, address and fee right before asking for approval.
    const fresh = await quote(amountAtomic);
    if (!fresh) {
      setStage("review");
      return setErr("Something changed since you started. Please check the details again.");
    }
    if (fresh.p.amountAtomic !== amountAtomic.toString() || fresh.p.to !== recipient.address) {
      setStage("review");
      return setErr("The transfer details changed. Please review again.");
    }
    try {
      const b = await import("@/lib/altana/browser");
      const res = await b.executeWithPasskey(stored, [fresh.p.call], fresh.f.feeToken);
      if (res.transactionHash) setHash(res.transactionHash);
      if (res.status === "FAILED") {
        setFailReason("The network didn't accept this transfer, so your money was not sent.");
        setStage("failed");
        return;
      }
      if (!res.transactionHash) {
        setStage("unknown");
        return;
      }
      setStage("processing");
      await track(res.transactionHash);
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (/NotAllowedError|cancel|abort|Failed to request credential/i.test(m)) {
        setStage("review");
        return setErr("You cancelled. Nothing was sent.");
      }
      setFailReason(/not enough|insufficient|deficit|needs about/i.test(m) ? `${NOT_ENOUGH} ${relayDetail(m)}` : "We couldn't send this transfer. Nothing was sent.");
      setStage("failed");
    }
  }

  async function track(h: Hex) {
    for (let i = 0; i < 9; i++) {
      const r = await fetch("/api/send/confirm", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ hash: h, token: token!.address, to: recipient && recipient.ok ? recipient.address : "", amountAtomic: amountAtomic!.toString() }) }).catch(() => null);
      const j = r?.ok ? ((await r.json()) as { status: string; reason?: string }) : null;
      if (j?.status === "confirmed") {
        setStage("complete");
        void loadBalances();
        return;
      }
      if (j?.status === "failed") {
        setFailReason(j.reason ?? "The transfer failed.");
        setStage("failed");
        void loadBalances();
        return;
      }
      if (!r || !r.ok) await new Promise((ok) => setTimeout(ok, 3000));
    }
    setStage("unknown");
  }

  function reset() {
    setStage("edit");
    setAmount("");
    setAddr("");
    setName("");
    setPrep(null);
    setFee(null);
    setHash(null);
    setAck(false);
    setFailReason(null);
    setErr(null);
  }

  const amt = token && amountAtomic !== null ? `${formatAmount(amountAtomic, token.decimals)} ${token.symbol}` : "";
  const feeText = fee ? `${formatAmount(fee.feeAtomic, fee.feeDecimals)} ${fee.feeSymbol}` : "";
  const setupText = fee && fee.setupWei > 0n ? `${formatAmount(fee.setupWei, 18, 4)} CELO` : null;
  const totalText = token && total !== null ? (sameToken ? `${formatAmount(total, token.decimals)} ${token.symbol}` : `${amt}${fee ? ` + ${feeText}` : ""}`) + (setupText ? ` + ${setupText}` : "") : "";

  // ---------- status screens ----------
  if (stage === "processing" || stage === "complete" || stage === "failed" || stage === "unknown") {
    return (
      <div className="mx-auto max-w-xl">
        <PageHeader eyebrow="Send" title={stage === "complete" ? "Your transfer is complete" : stage === "failed" ? "Your transfer didn't go through" : "Your transfer is being processed"} />
        <div className="flex items-start gap-3" role="status" aria-live="polite">
          {stage === "processing" || stage === "unknown" ? <Loader2 className="mt-0.5 size-5 shrink-0 animate-spin text-petrol" /> : stage === "complete" ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-ok" /> : <XCircle className="mt-0.5 size-5 shrink-0 text-danger" />}
          <p className="text-[15px] text-charcoal">
            {stage === "processing" && <>Sending {amt} to {short(prep?.to ?? "")} on the Celo network. This usually takes a few seconds. Please keep this page open.</>}
            {stage === "unknown" && <>Your transfer of {amt} is still being processed. We&apos;ll show the result in Activity once the Celo network confirms it. Don&apos;t send it again until then.</>}
            {stage === "complete" && <>{amt} arrived in the wallet {short(prep?.to ?? "")} on the Celo network.</>}
            {stage === "failed" && (failReason ?? "The transfer failed.")}
          </p>
        </div>
        <dl className="mt-8 divide-y rule border-y rule text-sm">
          <Row k="Transaction reference" v={hash ? <span className="break-all font-mono text-xs">{hash}</span> : "Not available yet"} note="A unique ID for this transfer on the Celo network. Share it if someone asks for proof of payment." />
          {hash && <Row k="View on the blockchain explorer" v={<TxLink hash={hash} label="Open on Celoscan" />} note="Celoscan is a public website that shows every transaction on the Celo network." />}
        </dl>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          {stage === "complete" || stage === "failed" ? <Button size="lg" onClick={reset}>{stage === "failed" ? "Start again" : "Send more"}</Button> : null}
          <Button size="lg" variant="outline" asChild><Link href="/activity">Go to Activity</Link></Button>
        </div>
      </div>
    );
  }

  // ---------- review ----------
  if ((stage === "review" || stage === "approving") && token && recipient?.ok && prep && fee) {
    return (
      <div className="mx-auto max-w-xl">
        <PageHeader eyebrow="Send" title="Check your transfer">Transfers can&apos;t be reversed once they&apos;re sent. Make sure everything below is right.</PageHeader>
        <dl className="divide-y rule border-y rule text-[15px]">
          <Row k="Sending to" v={name.trim() || "The owner of this wallet"} />
          <Row k="Recipient's wallet address" v={<AddressBlock a={recipient.address} />} />
          <Row k="Stablecoin" v={`${token.name} (${token.symbol})`} />
          <Row k="Amount to send" v={amt} />
          <Row k="Network" v="Celo" note="The blockchain network this transfer uses." />
          <Row k="Network fee" v={feeText} note="Paid to the Celo network to process the transfer. It's the most you'll pay; it may be a little less." />
          {setupText && <Row k="One-time wallet setup" v={setupText} note="Your wallet's first transaction also records your wallet on the network. You pay this only once." />}
          <Row k="Total leaving your wallet" v={<strong>{totalText}</strong>} />
        </dl>
        {prep.warnings.map((w) => <Notice key={w} tone="warn" className="mt-6">{w}</Notice>)}
        <label className="mt-6 flex items-start gap-3 text-sm text-charcoal">
          <input type="checkbox" className="mt-0.5 size-4 accent-petrol" checked={ack} onChange={(e) => setAck(e.target.checked)} />
          <span>I&apos;ve checked that this wallet can receive {token.symbol} on the <strong>Celo</strong> network. Money sent to a wallet on a different network may be lost.</span>
        </label>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <Button size="lg" onClick={confirmSend} disabled={!ack || stage === "approving" || Boolean(fundsProblem)}>{stage === "approving" ? "Confirm on your device…" : "Confirm and send"}</Button>
          <Button size="lg" variant="outline" disabled={stage === "approving"} onClick={() => { setStage("edit"); setErr(null); }}>Change details</Button>
        </div>
        <p className="mt-3 text-xs text-ink-muted">You&apos;ll confirm with Face ID, your fingerprint or your device PIN. monera can&apos;t send money without your confirmation.</p>
        {fundsProblem && <Notice tone="danger" className="mt-4">{fundsProblem}</Notice>}
        {err && <Notice tone="danger" className="mt-4">{err}</Notice>}
      </div>
    );
  }

  // ---------- steps 1–3 ----------
  const canReview = Boolean(token && recipient?.ok && amountAtomic && !amountProblem && fee && prep && feeState === "idle" && !fundsProblem);
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader eyebrow="Send" title="Send money">Send your stablecoins to another wallet on the Celo network. You&apos;ll check everything before anything is sent.</PageHeader>

      <Step n={1} title="Choose what to send">
        {loadErr && <Notice tone="warn">We couldn&apos;t read your balances from the Celo network. <button className="underline" onClick={() => void loadBalances()}>Try again</button></Notice>}
        {!tokens && !loadErr && <p className="text-sm text-ink-muted" role="status">Checking your balances…</p>}
        {tokens && (
          <ul role="radiogroup" aria-label="Stablecoin to send" className="divide-y rule border-y rule">
            {[...tokens].sort((x, y) => Number((y.balanceAtomic ?? "0") !== "0") - Number((x.balanceAtomic ?? "0") !== "0")).map((t) => {
              const bal = t.balanceAtomic == null ? null : BigInt(t.balanceAtomic);
              const on = sel === t.address;
              return (
                <li key={t.address}>
                  <button role="radio" aria-checked={on} onClick={() => { setSel(t.address); setFee(null); setPrep(null); }} className={cn("flex w-full items-center justify-between gap-4 px-1 py-3 text-left transition-colors hover:bg-white", on && "bg-white")}>
                    <span className="flex items-center gap-3">
                      <span className={cn("flex size-4 shrink-0 items-center justify-center rounded-full border", on ? "border-petrol" : "border-charcoal/30")}>{on && <span className="size-2 rounded-full bg-petrol" />}</span>
                      <span><span className="font-medium text-charcoal">{t.symbol}</span> <span className="text-sm text-ink-muted">{t.name}</span></span>
                    </span>
                    <span className={cn("text-right text-sm", bal === 0n ? "text-ink-muted" : "text-charcoal")}>{bal === null ? "Couldn't read" : `${formatAmount(bal, t.decimals, 4)} ${t.symbol}`}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-2 text-xs text-ink-muted">All on the Celo network. Balances are read live from the network.</p>
      </Step>

      <Step n={2} title="Enter where to send it" disabled={!token}>
        <Label htmlFor="to" className="text-sm font-medium text-charcoal">Recipient&apos;s wallet address</Label>
        <p className="mt-1 text-sm text-ink-muted">Enter the wallet address of the person you want to send money to.</p>
        <div className="mt-2 flex gap-2">
          <Input id="to" value={addr} onChange={(e) => setAddr(e.target.value)} placeholder="0x…" autoComplete="off" spellCheck={false} className="font-mono text-sm" disabled={!token} aria-invalid={recipient ? !recipient.ok : undefined} />
          <Button type="button" variant="outline" onClick={paste} disabled={!token} aria-label="Paste address"><ClipboardPaste className="size-4" /><span className="hidden sm:inline">Paste</span></Button>
        </div>
        {pasteMsg && <p className="mt-2 text-sm text-ink-muted">{pasteMsg}</p>}
        {recipient && !recipient.ok && recipient.code !== "empty" && <p className="mt-2 text-sm text-danger" role="alert">{recipient.message}</p>}
        {recipient?.ok && <p className="mt-2 text-sm text-ok">Address looks valid: <span className="font-mono">{short(recipient.address)}</span></p>}
        <Notice tone="info" className="mt-4">monera sends on the <strong>Celo</strong> network only. Make sure the recipient&apos;s wallet accepts {token?.symbol ?? "this stablecoin"} on Celo. If you&apos;re sending to an exchange, check that its deposit address is for Celo; money sent on the wrong network may be lost.</Notice>
        <div className="mt-4">
          <Label htmlFor="name" className="text-sm font-medium text-charcoal">Who is this for? <span className="font-normal text-ink-muted">(optional)</span></Label>
          <Input id="name" value={name} onChange={(e) => setName(e.target.value.slice(0, 60))} placeholder="For example, Ada" className="mt-2" disabled={!token} />
          <p className="mt-1 text-xs text-ink-muted">Only shown to you on the review screen. It isn&apos;t saved or sent.</p>
        </div>
      </Step>

      <Step n={3} title="Enter the amount" disabled={!token || !recipient?.ok}>
        <Label htmlFor="amount" className="text-sm font-medium text-charcoal">Amount to send</Label>
        <div className="mt-2 flex items-center gap-3">
          <Input id="amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.trim())} placeholder="0.00" disabled={!token || !recipient?.ok} className="max-w-[14rem]" />
          <span className="text-sm text-ink-muted">{token?.symbol}</span>
          <Button type="button" size="sm" variant="outline" onClick={sendMax} disabled={!token || !recipient?.ok || !balance}>Send maximum</Button>
        </div>
        {token && <p className="mt-2 text-sm text-ink-muted">Available: {balance === null ? "couldn't read" : `${formatAmount(balance, token.decimals)} ${token.symbol}`}</p>}
        {amountProblem && <p className="mt-2 text-sm text-danger" role="alert">{amountProblem}</p>}
        <div className="mt-4 border-y rule py-3 text-sm">
          <div className="flex justify-between gap-4"><span className="text-ink-muted">Network fee</span><span>{feeState === "loading" ? "Working it out…" : fee ? feeText : "—"}</span></div>
          {setupText && <div className="mt-1 flex justify-between gap-4"><span className="text-ink-muted">One-time wallet setup</span><span>{setupText}</span></div>}
          {fee && amountAtomic !== null && <div className="mt-1 flex justify-between gap-4"><span className="text-ink-muted">Total leaving your wallet</span><span className="font-medium text-charcoal">{totalText}</span></div>}
          <p className="mt-2 text-xs text-ink-muted">The network fee is a small charge paid to the Celo network to process your transfer. {fee && !sameToken && fee.feeSymbol ? `It's paid in ${fee.feeSymbol}.` : ""}</p>
        </div>
        {feeMsg && <Notice tone={feeMsg.startsWith(NOT_ENOUGH) ? "danger" : "warn"} className="mt-4">{feeMsg}</Notice>}
        {fundsProblem && !feeMsg && <Notice tone="danger" className="mt-4">{fundsProblem}</Notice>}
      </Step>

      <div className="mt-10">
        <Button size="lg" className="w-full sm:w-auto" disabled={!canReview} onClick={() => { setStage("review"); setAck(false); window.scrollTo({ top: 0 }); }}>Review transfer</Button>
        {!canReview && token && recipient?.ok && amountAtomic && !amountProblem && feeState === "loading" && <p className="mt-2 text-xs text-ink-muted">Working out the network fee…</p>}
      </div>
    </div>
  );
}

function relayDetail(m: string) {
  const need = /needs about ([\d.]+) ([\w-]+)/i.exec(m);
  return need ? `This transfer needs about ${need[1]} ${need[2] === "S-CELO" ? "test CELO" : need[2]} for fees in your wallet.` : "";
}

function short(a: string) {
  return a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "";
}

function Step({ n, title, disabled, children }: { n: number; title: string; disabled?: boolean; children: React.ReactNode }) {
  return (
    <section className={cn("border-t rule pt-8 pb-8", disabled && "opacity-50")} aria-labelledby={`step-${n}`}>
      <h2 id={`step-${n}`} className="mb-4 flex items-baseline gap-3 text-lg font-semibold text-petrol">
        <span className="num font-mono text-xs text-teal-700">Step {n}</span>{title}
      </h2>
      {children}
    </section>
  );
}

function AddressBlock({ a }: { a: string }) {
  return (
    <span className="block break-all font-mono text-sm">
      <strong>{a.slice(0, 6)}</strong>{a.slice(6, -4)}<strong>{a.slice(-4)}</strong>
    </span>
  );
}

function Row({ k, v, note }: { k: string; v: React.ReactNode; note?: string }) {
  return (
    <div className="grid gap-1 py-3.5 sm:grid-cols-[11rem_1fr] sm:gap-6">
      <dt className="text-ink-muted">{k}</dt>
      <dd className="min-w-0 text-charcoal sm:text-right">
        {v}
        {note && <p className="mt-0.5 text-xs text-ink-muted">{note}</p>}
      </dd>
    </div>
  );
}
