"use client";
import { ActivationNotice } from "@/components/wallet/activation-notice";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, CheckCircle2, ChevronDown, ClipboardPaste, Loader2, Search, XCircle } from "lucide-react";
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
import { explainFeeShortfall } from "@/lib/altana/fees";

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
  const [showName, setShowName] = useState(false);
  const seq = useRef(0);

  const loadBalances = useCallback(async () => {
    const r = await fetch("/api/send/balances", { cache: "no-store" });
    if (!r.ok) return setLoadErr(true);
    const j = (await r.json()) as { tokens: TokenRow[]; celoWei: string | null };
    setTokens(j.tokens);
    setSel((cur) => cur ?? (j.tokens.find((t) => t.balanceAtomic && t.balanceAtomic !== "0") ?? j.tokens.find((t) => t.symbol === "USDT") ?? j.tokens[0])?.address ?? null);
    setCeloWei(j.celoWei ? BigInt(j.celoWei) : null);
    setLoadErr(false);
  }, []);
  useEffect(() => {
    const t = setTimeout(() => void loadBalances().catch(() => setLoadErr(true)), 0);
    return () => clearTimeout(t);
  }, [loadBalances]);

  const token = useMemo(() => tokens?.find((t) => t.address === sel) ?? null, [tokens, sel]);
  const balance = token?.balanceAtomic != null ? BigInt(token.balanceAtomic) : null;
  const recipient = useMemo(() => (addr ? checkRecipient(addr, v.wallet) : null), [addr, v.wallet]);
  const amountAtomic = useMemo(() => (token ? parseAmount(amount, token.decimals) : null), [token, amount]);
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
    setShowName(false);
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
      <PageHeader eyebrow="Send" title="Send money">Send stablecoins to another wallet on the Celo network. You&apos;ll check everything before it&apos;s sent.</PageHeader>
      <ActivationNotice v={v} variant="compact" />

      <Step n={1} title="Choose what to send">
        {loadErr && <Notice tone="warn">We couldn&apos;t read your balances from the Celo network. <button className="underline" onClick={() => void loadBalances()}>Try again</button></Notice>}
        {!tokens && !loadErr && <p className="text-sm text-ink-muted" role="status">Checking your balances…</p>}
        {tokens && <TokenPicker tokens={tokens} sel={sel} onSelect={(a) => { setSel(a); setFee(null); setPrep(null); }} />}
      </Step>

      <Step n={2} title="Enter where to send it" disabled={!token}>
        <Label htmlFor="to" className="text-sm font-medium text-charcoal">Recipient&apos;s wallet address</Label>
        <p className="mt-0.5 text-sm text-ink-muted">Enter the wallet address of the person you want to send money to.</p>
        <div className="mt-2 flex gap-2">
          <Input id="to" value={addr} onChange={(e) => setAddr(e.target.value)} placeholder="0x…" autoComplete="off" spellCheck={false} className="font-mono text-sm" disabled={!token} aria-invalid={recipient ? !recipient.ok : undefined} />
          <Button type="button" variant="outline" onClick={paste} disabled={!token} aria-label="Paste address"><ClipboardPaste className="size-4" /><span className="hidden sm:inline">Paste</span></Button>
        </div>
        {pasteMsg && <p className="mt-1.5 text-sm text-ink-muted">{pasteMsg}</p>}
        {recipient && !recipient.ok && recipient.code !== "empty" && <p className="mt-1.5 text-sm text-danger" role="alert">{recipient.message}</p>}
        {recipient?.ok && <p className="mt-1.5 text-sm text-ok">Address looks valid: <span className="font-mono">{short(recipient.address)}</span></p>}
        <p className="mt-3 flex gap-2 border-l-2 border-teal-700/60 pl-3 text-[13px] leading-snug text-ink-muted">
          <span>monera sends on the <strong className="text-charcoal">Celo network only</strong>. Check the recipient accepts {token?.symbol ?? "this stablecoin"} on Celo; money sent on the wrong network may be lost.</span>
        </p>
        {showName || name ? (
          <div className="mt-3">
            <Label htmlFor="name" className="text-sm font-medium text-charcoal">Who is this for? <span className="font-normal text-ink-muted">(optional, only shown to you)</span></Label>
            <Input id="name" value={name} onChange={(e) => setName(e.target.value.slice(0, 60))} placeholder="For example, Ada" className="mt-1.5" disabled={!token} autoFocus={showName && !name} />
          </div>
        ) : (
          <button type="button" className="mt-2 text-sm text-teal-700 underline underline-offset-4 disabled:opacity-50" onClick={() => setShowName(true)} disabled={!token}>Add a name for your records (optional)</button>
        )}
      </Step>

      <Step n={3} title="Enter the amount" disabled={!token || !recipient?.ok}>
        <div className="flex items-baseline justify-between gap-3">
          <Label htmlFor="amount" className="text-sm font-medium text-charcoal">Amount to send</Label>
          {token && <span className="text-sm text-ink-muted">Available: <span className="font-medium text-charcoal">{balance === null ? "couldn't read" : `${formatAmount(balance, token.decimals)} ${token.symbol}`}</span></span>}
        </div>
        <div className="mt-1.5 flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Input id="amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.trim())} placeholder="0.00" disabled={!token || !recipient?.ok} className="pr-16" />
            <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-ink-muted">{token?.symbol}</span>
          </div>
          <Button type="button" variant="outline" onClick={sendMax} disabled={!token || !recipient?.ok || !balance} className="shrink-0">Send maximum</Button>
        </div>
        {amountProblem && <p className="mt-1.5 text-sm text-danger" role="alert">{amountProblem}</p>}
        <dl className="mt-3 space-y-1 border-y rule py-2.5 text-sm">
          <div className="flex justify-between gap-4"><dt className="text-ink-muted">Network fee</dt><dd>{feeState === "loading" ? "Working it out…" : fee ? feeText : "—"}</dd></div>
          {setupText && <div className="flex justify-between gap-4"><dt className="text-ink-muted">One-time wallet setup</dt><dd>{setupText}</dd></div>}
          {fee && amountAtomic !== null && <div className="flex justify-between gap-4"><dt className="text-ink-muted">Total leaving your wallet</dt><dd className="font-medium text-charcoal">{totalText}</dd></div>}
        </dl>
        <p className="mt-1.5 text-xs text-ink-muted">The network fee is a small charge paid to the Celo network to process your transfer.{fee && !sameToken && fee.feeSymbol ? ` It's paid in ${fee.feeSymbol}.` : ""}</p>
        {feeMsg && <Notice tone={feeMsg.startsWith(NOT_ENOUGH) ? "danger" : "warn"} className="mt-3">{feeMsg}</Notice>}
        {fundsProblem && !feeMsg && <Notice tone="danger" className="mt-3">{fundsProblem}</Notice>}
      </Step>

      {/* Mobile: stays visible just above the bottom navigation (and the phone's safe area). Desktop: inline. */}
      <div className="sticky bottom-[calc(4.4rem+env(safe-area-inset-bottom))] z-10 -mx-4 border-t rule bg-ivory/95 px-4 py-3 backdrop-blur-sm sm:static sm:mx-0 sm:mt-4 sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
        <Button size="lg" className="w-full sm:w-auto" disabled={!canReview} onClick={() => { setStage("review"); setAck(false); window.scrollTo({ top: 0 }); }}>Review transfer</Button>
        {!canReview && token && recipient?.ok && amountAtomic && !amountProblem && feeState === "loading" && <p className="mt-1.5 text-center text-xs text-ink-muted sm:text-left">Working out the network fee…</p>}
      </div>
    </div>
  );
}

/** Compact, searchable stablecoin selector. Every supported token stays listed with its live balance. */
function TokenPicker({ tokens, sel, onSelect }: { tokens: TokenRow[]; sel: Address | null; onSelect: (a: Address) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const boxRef = useRef<HTMLDivElement>(null);
  const sorted = useMemo(() => [...tokens].sort((x, y) => Number((y.balanceAtomic ?? "0") !== "0") - Number((x.balanceAtomic ?? "0") !== "0")), [tokens]);
  const shown = sorted.filter((t) => !q || `${t.symbol} ${t.name}`.toLowerCase().includes(q.trim().toLowerCase()));
  const cur = tokens.find((t) => t.address === sel) ?? null;
  const bal = (t: TokenRow) => (t.balanceAtomic == null ? "Couldn't read" : `${formatAmount(BigInt(t.balanceAtomic), t.decimals, 4)} ${t.symbol}`);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  return (
    <div ref={boxRef} className="scroll-mt-16">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={cur ? `Stablecoin: ${cur.symbol}, ${bal(cur)} available. Change` : "Choose a stablecoin"}
        onClick={() => {
          setOpen((o) => !o);
          // On small screens, bring the picker to the top so the list has room above the action bar and navigation.
          if (!open && window.matchMedia("(max-width: 639px)").matches) requestAnimationFrame(() => boxRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
        }}
        className={cn("flex w-full items-center gap-3 border bg-white px-3 py-2.5 text-left transition-colors", open ? "border-petrol" : "rule hover:border-charcoal/40")}
      >
        {cur ? (
          <>
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-petrol text-[10px] font-semibold tracking-tight text-lime" aria-hidden>{cur.symbol.slice(0, 4)}</span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium text-charcoal">{cur.symbol} <span className="font-normal text-ink-muted">· {cur.name}</span></span>
              <span className="block text-sm text-ink-muted">Available <span className="font-semibold text-charcoal">{bal(cur)}</span></span>
            </span>
          </>
        ) : (
          <span className="flex-1 text-ink-muted">Choose a stablecoin</span>
        )}
        <ChevronDown className={cn("size-4 shrink-0 text-ink-muted transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="mt-1 border rule bg-white shadow-sm">
          <div className="relative border-b rule">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-muted" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or symbol" aria-label="Search stablecoins" className="w-full bg-transparent py-2.5 pl-9 pr-3 text-[15px] outline-none placeholder:text-ink-muted" />
          </div>
          <ul role="listbox" aria-label="Stablecoin to send" className="max-h-[min(18rem,calc(100dvh-22rem-env(safe-area-inset-bottom)))] min-h-[7.5rem] overflow-y-auto overscroll-contain py-1 sm:max-h-[18rem]">
            {shown.map((t) => {
              const on = t.address === sel;
              const zero = t.balanceAtomic === "0";
              return (
                <li key={t.address} role="option" aria-selected={on}>
                  <button type="button" onClick={() => { onSelect(t.address); setOpen(false); setQ(""); }} className={cn("flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-ivory", on && "bg-lime/30")}>
                    <span className="w-14 shrink-0 font-medium text-charcoal">{t.symbol}</span>
                    <span className="min-w-0 flex-1 truncate text-sm text-ink-muted">{t.name}</span>
                    <span className={cn("shrink-0 text-right text-sm tabular-nums", zero ? "text-ink-muted" : "font-medium text-charcoal")}>{bal(t)}</span>
                    {on ? <Check className="size-4 shrink-0 text-petrol" /> : <span className="size-4 shrink-0" />}
                  </button>
                </li>
              );
            })}
            {shown.length === 0 && <li className="px-3 py-2 text-sm text-ink-muted">No stablecoin matches “{q}”.</li>}
          </ul>
        </div>
      )}
      <p className="mt-1.5 text-xs text-ink-muted">Celo network · {tokens.length} stablecoins · balances read live</p>
    </div>
  );
}

function relayDetail(m: string) {
  return explainFeeShortfall(m) ?? "";
}

function short(a: string) {
  return a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "";
}

function Step({ n, title, disabled, children }: { n: number; title: string; disabled?: boolean; children: React.ReactNode }) {
  return (
    <section className={cn(n === 1 ? "pb-5 sm:pb-7" : "border-t rule py-5 sm:py-7", disabled && "opacity-50")} aria-labelledby={`step-${n}`}>
      <h2 id={`step-${n}`} className="mb-3 flex items-baseline gap-3 text-base font-semibold text-petrol sm:text-lg">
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
    <div className="grid grid-cols-[minmax(0,8.5rem)_1fr] gap-x-4 py-2.5 sm:grid-cols-[11rem_1fr] sm:gap-x-6 sm:py-3">
      <dt className="text-ink-muted">{k}</dt>
      <dd className="min-w-0 text-right text-charcoal">
        {v}
        {note && <p className="mt-0.5 text-xs text-ink-muted">{note}</p>}
      </dd>
    </div>
  );
}
