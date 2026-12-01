"use client";
import { ActivationNotice } from "@/components/wallet/activation-notice";
import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { RequireWallet } from "@/components/wallet/require-wallet";
import { useWallet } from "@/components/wallet/wallet-provider";
import type { WalletView } from "@/components/wallet/types";
import { PageHeader, SectionTitle } from "@/components/shared/page-header";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Notice } from "@/components/shared/notice";
import { TxLink } from "@/components/shared/explorer-link";
import { useActivity } from "@/components/activity/use-activity";
import { fmtRate, fmtUnits, timeAgo } from "@/lib/utils";
import { agentStatus } from "@/components/agent/status";
import { sessionCall } from "@/components/agent/session-call";
import { CONVERSION_LABEL } from "@/components/activity/labels";
import { explainFeeShortfall, USDT_FEE_TOKEN } from "@/lib/altana/fees";

type Estimate = { status: "preview" | "no_quote" | "error"; buyAmount?: string; takerPays?: string; feeAmount?: string; reason?: string; availableSellAmount?: string; rate: number | null; at: string; error?: string };

/** Network fees for conversions are paid in USDT (Altana's relay pays the gas and is repaid in USD₮). No CELO fallback. */
const FEE_TOKENS = [USDT_FEE_TOKEN] as const;

/** Turn a wallet/relay error into one plain sentence, keeping Altana's own explanation when it has one. */
function walletError(x: unknown, lead: string): string {
  const m = x instanceof Error ? x.message : String(x);
  const fees = explainFeeShortfall(m);
  if (fees) return `${lead} ${fees}`;
  if (/insufficient|exceeds balance|transfer amount exceeds/i.test(m)) return `${lead} Your wallet doesn't have enough to cover the amount and the network fee. Try a slightly smaller amount.`;
  if (/expired|deadline/i.test(m)) return `${lead} The confirmed rate expired. Get a new rate and try again.`;
  const short = m.split("\n")[0]!.replace(/^Error:\s*/, "").slice(0, 180);
  return `${lead} Nothing was converted. Details: ${short}`;
}

/** True when this error or any error it wraps (ox / SDK wrap the passkey error) matches. */
function causeMatches(x: unknown, re: RegExp): boolean {
  for (let e: unknown = x, i = 0; e && i < 6; e = (e as { cause?: unknown }).cause, i++) if (re.test(e instanceof Error ? e.message : String(e))) return true;
  return false;
}

/** Plain words for Textile's no_quote reasons. */
function noQuoteText(reason?: string): string {
  if (reason === "no_makers_online") return "No exchange partners are offering this currency right now.";
  if (reason === "no_restricted_liquidity" || reason === "no_valid_quote") return "No exchange partner can take this amount right now.";
  return "No exchange partner is offering a rate for this amount right now.";
}
type Confirmed = { taskId: string; rfqId?: string; claimToken?: string; calls: { to: `0x${string}`; data: `0x${string}`; value: string }[]; quote: { takerPays: string; buyAmount: string; feeAmount: string; rate: number; expiresAt: string } };
type Done = { status: "settled" | "failed" | "pending" | "unrecognised"; receivedAtomic?: string; spentAtomic?: string; networkFeeAtomic?: string; error?: string; txHash?: string; spent: string; fee: string };

export default function Convert() {
  return <RequireWallet>{(v) => <ConvertInner v={v} />}</RequireWallet>;
}

function ConvertInner({ v }: { v: WalletView }) {
  const { refresh, stored } = useWallet();
  const { data, reload } = useActivity();
  const c = v.corridor;
  const balance = BigInt(v.balances.usdtAtomic ?? "0");
  const [amount, setAmount] = useState(() => (balance >= 1_000_000n ? String(Math.floor(Number(balance) / 1e4) / 100) : "10"));
  const [est, setEst] = useState<Estimate | null>(null);
  const [loading, setLoading] = useState(false);
  const [confirmed, setConfirmed] = useState<Confirmed | null>(null);
  const [busy, setBusy] = useState<null | "quote" | "proof" | "setup" | "sign" | "verify" | "auto">(null);
  const [setup, setSetup] = useState<null | { fee: string | null; error?: string }>(null);
  // Network fee for the exact approval + exchange, priced by the Altana relay (which also simulates it). Nothing is signed.
  const [netFee, setNetFee] = useState<null | { state: "checking" } | { state: "ok"; text: string } | { state: "error"; text: string }>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const st = agentStatus(v.session);

  const valid = Boolean(c) && /^\d+(\.\d{1,6})?$/.test(amount) && Number(amount) >= 1;
  const amountAtomic = valid ? BigInt(Math.round(Number(amount) * 1e6)) : 0n;
  const enough = amountAtomic > 0n && amountAtomic <= balance;

  useEffect(() => {
    if (!c || !valid) return;
    const t = setTimeout(async () => {
      setLoading(true);
      const r = await fetch("/api/textile/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ corridorId: c.id, amount }) }).catch(() => null);
      const j = r ? await r.json().catch(() => ({})) : {};
      // Only a Textile "preview" with an amount and a rate counts as an estimate. Anything else is shown as unavailable.
      if (r?.ok && j.status === "preview" && j.buyAmount && j.rate) setEst(j);
      else if (r?.ok && j.status === "no_quote") setEst({ ...j, rate: null, buyAmount: undefined, at: new Date().toISOString() });
      else setEst({ status: "error", rate: null, at: new Date().toISOString(), error: j.error ?? "We can't reach the exchange right now. Your funds are safe. Try again in a moment." });
      setLoading(false);
    }, 450);
    return () => clearTimeout(t);
  }, [amount, c, valid]);

  useEffect(() => {
    if (!confirmed) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [confirmed]);

  useEffect(() => {
    if (!confirmed || !stored) return;
    let live = true;
    const t = setTimeout(async () => {
      setNetFee({ state: "checking" });
      try {
        const b = await import("@/lib/altana/browser");
        const q = await b.quoteWithPasskey(stored, confirmed.calls, FEE_TOKENS);
        if (!live) return;
        if (q.feeToken.toLowerCase() !== USDT_FEE_TOKEN.toLowerCase()) throw new Error("The network fee couldn't be set to USDT.");
        // The fee comes out of the same USDT balance as the conversion, so both must fit.
        const usdtNeeded = BigInt(confirmed.quote.takerPays) + q.fee;
        const fee = `${fmtUnits(q.fee.toString(), 6, 4)} USDT${q.value > 0n ? ` + ${fmtUnits(q.value.toString(), 18, 2)} CELO one-time wallet registration (first transaction only; the registration contract only accepts CELO)` : ""}`;
        if (q.feeTokenDeficit > 0n || usdtNeeded > balance)
          setNetFee({ state: "error", text: `You don't have enough for this conversion and its network fee (${fee}). Lower the amount a little and get a new rate.` });
        else setNetFee({ state: "ok", text: fee });
      } catch (x) {
        if (live) setNetFee({ state: "error", text: walletError(x, "We couldn't prepare this conversion with your wallet.") });
      }
    }, 0);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [confirmed, stored, balance]);

  const e = valid ? est : null;
  const hasEstimate = Boolean(e && e.status === "preview" && e.buyAmount && e.rate);
  const secondsLeft = confirmed ? Math.max(0, Math.floor((Date.parse(confirmed.quote.expiresAt) - now) / 1000)) : 0;
  const floor = v.prefs.rateFloor ? Number(v.prefs.rateFloor) : null;

  async function getConfirmedRate(takerProof?: { nonce: string; issuedAt: number; signature: string }): Promise<void> {
    if (!c) return;
    setBusy("quote");
    setErr(null);
    setDone(null);
    const r = await fetch("/api/convert/prepare", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ corridorId: c.id, amount, ...(takerProof ? { takerProof } : {}) }) }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    if (r && !r.ok && j.code === "proof_required" && j.challenge && stored && !takerProof) {
      // Textile asks the wallet to prove ownership (no money moves). The passkey signs it for the wallet.
      setBusy("proof");
      try {
        const b = await import("@/lib/altana/browser");
        const proof = await b.signTakerControl(stored, j.challenge);
        return await getConfirmedRate(proof);
      } catch (x) {
        setBusy(null);
        const m = x instanceof Error ? x.message : String(x);
        return setErr(/NotAllowedError|cancel|abort|Failed to request credential/i.test(m) ? "You cancelled the confirmation. Nothing was converted." : "We couldn't confirm your wallet with the exchange. Nothing was converted. Please try again.");
      }
    }
    setBusy(null);
    if (r && !r.ok && j.code === "wallet_setup_required") {
      setSetup({ fee: null });
      void quoteSetup();
      return;
    }
    if (!r || !r.ok) return setErr(j.error ?? "We can't get a confirmed exchange rate right now. Your funds are safe. Try again later.");
    setSetup(null);
    setNow(Date.now());
    setConfirmed(j);
  }

  async function quoteSetup() {
    if (!stored) return;
    try {
      const b = await import("@/lib/altana/browser");
      const q = await b.quoteWithPasskey(stored, [b.walletSetupCall()], FEE_TOKENS);
      const fee = `${fmtUnits(q.fee.toString(), 6, 4)} USDT`;
      setSetup({ fee: q.value > 0n ? `${fee} + ${fmtUnits(q.value.toString(), 18, 2)} CELO one-time registration (the registration contract only accepts CELO)` : fee });
    } catch (x) {
      const m = x instanceof Error ? x.message : String(x);
      setSetup({ fee: null, error: explainFeeShortfall(m) ?? "We couldn't work out the setup fee right now. Please try again." });
    }
  }

  async function runSetup() {
    if (!stored) return;
    setBusy("setup");
    setErr(null);
    try {
      const b = await import("@/lib/altana/browser");
      const res = await b.executeWithPasskey(stored, [b.walletSetupCall()], FEE_TOKENS);
      if (res.status === "FAILED" || !res.transactionHash) throw new Error("setup_failed");
      setSetup(null);
      await refresh();
      setBusy(null);
      await getConfirmedRate();
    } catch (x) {
      setBusy(null);
      const m = x instanceof Error ? x.message : String(x);
      setErr(/NotAllowedError|cancel|abort|Failed to request credential/i.test(m) ? "You cancelled the setup. Nothing was changed." : "The wallet setup didn't go through. Nothing was converted. Please try again.");
    }
  }

  async function approve() {
    if (!confirmed || !stored || !c) return;
    if (secondsLeft < 5) return setErr("This exchange rate has expired. Get a new one to continue.");
    if (netFee?.state === "error") return setErr(netFee.text);
    setBusy("sign");
    setErr(null);
    try {
      const b = await import("@/lib/altana/browser");
      // Never sign after the confirmed rate expires (with a few seconds' margin for the network).
      const res = await b.withSignDeadline(Date.parse(confirmed.quote.expiresAt) - 3_000, () => b.executeWithPasskey(stored, confirmed.calls, FEE_TOKENS));
      if (res.status === "FAILED" || !res.transactionHash) {
        setDone({ status: "failed", error: res.status === "FAILED" ? "The network rejected the conversion. No money was exchanged." : "We couldn't get a transaction reference. Check Activity before trying again.", spent: confirmed.quote.takerPays, fee: confirmed.quote.feeAmount });
        return;
      }
      setBusy("verify");
      // The Celo receipt decides. Until it's read, the conversion is "waiting for confirmation", never "failed".
      let j: Omit<Done, "spent" | "fee" | "txHash"> = { status: "pending" };
      for (let i = 0; i < 4; i++) {
        const r = await fetch("/api/convert/confirm", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ txHash: res.transactionHash, taskId: confirmed.taskId, rfqId: confirmed.rfqId, claimToken: confirmed.claimToken }) }).catch(() => null);
        const body = r?.ok ? await r.json().catch(() => null) : null;
        j = body && ["settled", "failed", "pending", "unrecognised"].includes(body.status) ? body : { status: "pending" };
        if (j.status !== "pending") break;
      }
      setDone({ ...j, txHash: res.transactionHash, spent: j.spentAtomic ?? confirmed.quote.takerPays, fee: confirmed.quote.feeAmount });
      setConfirmed(null);
      await Promise.all([refresh(), reload()]);
    } catch (x) {
      const m = x instanceof Error ? x.message : String(x);
      if (causeMatches(x, /sign_deadline_passed/)) {
        setConfirmed(null);
        return setErr("This exchange rate expired before you confirmed, so nothing was sent. Get a new rate to continue.");
      }
      setErr(/NotAllowedError|cancel|Failed to request credential/i.test(m) ? "The approval was cancelled or your device didn't allow it. Nothing was converted." : walletError(x, "The conversion couldn't be sent. Nothing was converted."));
    } finally {
      setBusy(null);
    }
  }

  async function convertWithAssistant() {
    setBusy("auto");
    setErr(null);
    const r = await sessionCall(v.wallet, "/api/agent/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ trigger: "manual" }) });
    const j = await r.json().catch(() => ({}));
    setBusy(null);
    setErr(null);
    setDone(null);
    await Promise.all([refresh(), reload()]);
    if (!r.ok || j.outcome !== "converted") setErr(j.reason ?? j.error ?? "The conversion didn't complete. Your funds are safe.");
  }

  const blockedReason = !c ? "Choose your preferred currency first." : !valid ? "Enter at least 1 USDT." : !enough ? "You don't have enough USDT available for this conversion." : null;
  // A confirmed rate is only requested when Textile is currently offering an estimate for this amount.
  const noRateReason = !blockedReason && !confirmed && !loading && e && !hasEstimate ? "You can get a confirmed rate once an exchange rate is available." : null;

  return (
    <>
      <PageHeader eyebrow="Convert" title="Convert your USDT">Turn your USDT into the local stablecoin you prefer.</PageHeader>
      <ActivationNotice v={v} variant="compact" />

      {!c ? (
        <Notice tone="warn">Choose your preferred currency in <Link className="underline" href="/settings">settings</Link> first.</Notice>
      ) : (
        <div className="grid gap-10 lg:grid-cols-[1.2fr_1fr]">
          <div>
            <div className="grid gap-px overflow-hidden border rule bg-charcoal/10 sm:grid-cols-2">
              <div className="bg-ivory p-5">
                <Label htmlFor="amt" className="text-xs uppercase tracking-[0.14em] text-ink-muted">You convert</Label>
                <div className="mt-2 flex items-center gap-2">
                  <Input id="amt" inputMode="decimal" value={amount} disabled={busy !== null || Boolean(confirmed)} onChange={(x) => setAmount(x.target.value.trim())} className="h-12 border-0 bg-transparent px-0 font-mono text-2xl focus:border-0" aria-describedby="avail" />
                  <span className="font-mono text-sm text-ink-muted">USDT</span>
                </div>
                <p id="avail" className="mt-1 text-xs text-ink-muted">
                  Available: <span className="font-mono">{fmtUnits(v.balances.usdtAtomic, 6)}</span> USDT
                  {balance >= 1_000_000n && !confirmed && <button className="ml-2 text-petrol underline underline-offset-2" onClick={() => setAmount(String(Math.max(0, Math.floor((Number(balance) - 250_000) / 1e4) / 100)))} title="Leaves about 0.25 USDT for the network fee">Use all</button>}
                </p>
              </div>
              <div className="bg-white p-5">
                <p className="text-xs uppercase tracking-[0.14em] text-ink-muted">{confirmed ? "You will receive" : "You would receive about"}</p>
                <p className="num mt-2 h-12 font-mono text-2xl leading-[3rem] text-petrol">
                  {confirmed ? fmtUnits(confirmed.quote.buyAmount, c.tokenDecimals) : loading ? "…" : hasEstimate ? fmtUnits(e!.buyAmount!, c.tokenDecimals) : "—"}
                  <span className="ml-2 text-sm text-ink-muted">{c.tokenSymbol}</span>
                </p>
                <p className="mt-1 text-xs text-ink-muted">{confirmed ? `Confirmed rate · expires in ${secondsLeft}s` : !valid ? "Enter an amount" : loading ? "Checking the exchange…" : hasEstimate ? `Estimate only · updated ${timeAgo(e!.at)}` : e ? "No estimate available" : "Checking the exchange…"}</p>
              </div>
            </div>

            <dl className="mt-6 divide-y rule border-y rule text-sm">
              <Row k="Destination currency" v={`${c.tokenSymbol} (${c.currencyName})`} />
              <Row k={confirmed ? "Confirmed exchange rate" : "Estimated exchange rate"} v={confirmed ? `${fmtRate(confirmed.quote.rate)} ${c.tokenSymbol} per USDT` : hasEstimate ? `${fmtRate(e!.rate!)} ${c.tokenSymbol} per USDT` : "Not available"} />
              <Row k="Exchange fee (included)" v={confirmed ? `${fmtUnits(confirmed.quote.feeAmount, 6, 4)} USDT` : hasEstimate && e!.feeAmount ? `${fmtUnits(e!.feeAmount, 6, 4)} USDT` : "Not available"} />
              <Row k="Your minimum rate" v={floor ? <>{fmtRate(floor)} {(confirmed?.quote.rate ?? (hasEstimate ? e!.rate : null)) ? ((confirmed?.quote.rate ?? e!.rate!) >= floor ? <Badge tone="live" className="ml-2">met</Badge> : <Badge tone="warn" className="ml-2">not met</Badge>) : null}</> : "None set"} />
              <Row k="Rate status" v={confirmed ? (secondsLeft > 0 ? <Badge tone="live">Confirmed · {secondsLeft}s left</Badge> : <Badge tone="warn">Expired</Badge>) : !valid ? "—" : loading || !e ? <Badge>Checking…</Badge> : hasEstimate ? <Badge>Estimate</Badge> : <Badge tone="danger">No rate available</Badge>} />
            </dl>
            {(hasEstimate || confirmed) && <p className="mt-2 text-xs text-ink-muted">Estimates can change. The amount you receive is fixed only when you get a confirmed rate. A small network fee is also paid in USDT.</p>}

            {!confirmed && !loading && e?.status === "no_quote" && (
              <Notice tone="warn" className="mt-4" title="No exchange rate right now">
                {noQuoteText(e.reason)} Your funds are safe; nothing was converted.
                {e.availableSellAmount && BigInt(e.availableSellAmount) >= 1_000_000n ? ` Up to about ${fmtUnits(e.availableSellAmount, 6)} USDT can be exchanged at the moment; try a smaller amount.` : " Try again later."}
              </Notice>
            )}
            {!confirmed && !loading && e?.status === "error" && (
              <Notice tone="warn" className="mt-4" title="Exchange rates unavailable">{e.error}</Notice>
            )}

            <div className="mt-6 space-y-3">
              {v.services.manualConversion ? (
                !confirmed ? (
                  setup ? (
                    <div className="border-y rule py-4 text-sm">
                      <p className="font-medium text-charcoal">One-time wallet setup</p>
                      <p className="mt-1 text-ink-muted">Before its first conversion, your wallet needs to be set up on the Celo network. You approve it once with your passkey; it doesn&apos;t move your USDT anywhere.</p>
                      <p className="mt-2">Network fee: <span className="font-medium text-charcoal">{setup.fee ?? (setup.error ? "Unavailable" : "Working it out…")}</span></p>
                      {setup.error && <p className="mt-2 text-danger">{setup.error}</p>}
                      <div className="mt-3 flex flex-wrap gap-3">
                        <Button onClick={runSetup} disabled={busy !== null || !setup.fee}>{busy === "setup" ? "Confirm on your device…" : "Set up wallet"}</Button>
                        <Button variant="outline" onClick={() => setSetup(null)} disabled={busy !== null}>Cancel</Button>
                      </div>
                    </div>
                  ) : (
                  <Button size="lg" className="w-full sm:w-auto" disabled={Boolean(blockedReason) || Boolean(noRateReason) || loading || !hasEstimate || busy !== null} onClick={() => getConfirmedRate()}>
                    {busy === "quote" ? "Getting a confirmed rate…" : busy === "proof" ? "Confirm on your device that this is your wallet…" : "Get confirmed rate"}
                  </Button>
                  )
                ) : (
                  <div className="flex flex-wrap gap-3">
                    <Button size="lg" disabled={busy !== null || secondsLeft < 5 || netFee?.state !== "ok"} onClick={approve}>
                      {busy === "sign" ? "Preparing… then confirm on your device" : busy === "verify" ? "Confirming on Celo…" : `Approve and convert`}
                    </Button>
                    <Button size="lg" variant="outline" disabled={busy !== null} onClick={() => setConfirmed(null)}>Cancel</Button>
                    {secondsLeft < 5 && <Button size="lg" variant="outline" onClick={() => getConfirmedRate()}>Get a new rate</Button>}
                  </div>
                )
              ) : st.key === "on" ? (
                <Button size="lg" disabled={Boolean(blockedReason) || Boolean(noRateReason) || busy !== null} onClick={convertWithAssistant}>
                  {busy === "auto" ? "Converting… this can take a minute" : "Convert now"}
                </Button>
              ) : (
                <Notice tone="info" title="Conversion isn't available yet">
                  {v.services.manualReason ?? "Converting with your own approval isn't enabled on this site yet."} You can <Link href="/automatic" className="underline">turn on automatic conversion</Link> to let monera convert within your limits.
                </Notice>
              )}
              {blockedReason && valid !== false && <p className="text-sm text-ink-muted">{blockedReason}</p>}
              {noRateReason && <p className="text-sm text-ink-muted">{noRateReason}</p>}
              {!v.services.manualConversion && st.key === "on" && <p className="text-xs text-ink-muted">monera converts your balance within your limits ({v.prefs.minConvertAmount} to {v.prefs.maxConvertAmount} USDT per conversion).</p>}
              {busy === "proof" && <p className="text-xs text-ink-muted">The exchange asks you to prove you own this wallet. This signature doesn&apos;t move money or give anyone access.</p>}
              {confirmed && netFee && <p className={netFee.state === "error" ? "text-sm text-danger" : "text-sm text-ink-muted"}>{netFee.state === "checking" ? "Checking the network fee with your wallet…" : netFee.state === "ok" ? <>Network fee: <span className="font-medium text-charcoal">{netFee.text}</span></> : netFee.text}</p>}
              {confirmed && <p className="text-xs text-ink-muted">You&apos;ll confirm with Face ID, your fingerprint or your device PIN. Allowing the exchange to use your USDT and the conversion itself happen together.</p>}
            </div>
            {err && <Notice tone="danger" className="mt-4">{err}</Notice>}
            {done && <Result d={done} symbol={c.tokenSymbol} decimals={c.tokenDecimals} />}
          </div>

          <div>
            <SectionTitle>Latest conversion</SectionTitle>
            <LatestConversion data={data} decimals={c.tokenDecimals} symbol={c.tokenSymbol} />
          </div>
        </div>
      )}

      <section className="mt-12">
        <SectionTitle>Conversion history</SectionTitle>
        {!data ? (
          <p className="py-6 text-sm text-ink-muted" role="status">Loading…</p>
        ) : data.conversions.filter((t) => t.status !== "quoted").length === 0 ? (
          <p className="border-y rule py-8 text-center text-sm text-ink-muted">Your completed conversions will appear here.</p>
        ) : (
          <ul className="divide-y rule border-y rule text-sm">
            {data.conversions.filter((t) => t.status !== "quoted").map((t) => (
              <li key={t.id} className="grid gap-1 py-3 sm:grid-cols-[1fr_auto] sm:items-center">
                <span>
                  <span className="num font-mono">{fmtUnits(t.quote?.takerPays ?? t.sellAtomic, 6)} USDT</span>
                  {c && t.status === "settled" && <span className="num font-mono"> → {fmtUnits(t.receivedAtomic ?? "0", c.tokenDecimals)} {c.tokenSymbol}</span>}
                  <span className="ml-2 text-xs text-ink-muted">{timeAgo(t.createdAt)}</span>
                </span>
                <span className="flex items-center gap-3">
                  <Badge tone={CONVERSION_LABEL[t.status].tone}>{CONVERSION_LABEL[t.status].label}</Badge>
                  <TxLink hash={t.swapTx} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function Result({ d, symbol, decimals }: { d: Done; symbol: string; decimals: number }) {
  if (d.status === "settled")
    return (
      <div className="mt-6 border-2 border-ok/60 bg-white p-5">
        <p className="flex items-center gap-2 font-semibold text-ok"><CheckCircle2 className="size-4" /> Conversion completed</p>
        <dl className="mt-3 divide-y rule text-sm">
          <Row k="You spent" v={`${fmtUnits(d.spent, 6)} USDT`} />
          <Row k="You received" v={`${fmtUnits(d.receivedAtomic ?? "0", decimals)} ${symbol}`} />
          <Row k="Actual rate" v={`${fmtRate(Number(d.receivedAtomic ?? 0) / 10 ** decimals / (Number(d.spent) / 1e6))} ${symbol} per USDT`} />
          <Row k="Exchange fee" v={`${fmtUnits(d.fee, 6, 4)} USDT (included)`} />
          {d.networkFeeAtomic && <Row k="Network fee" v={`${fmtUnits(d.networkFeeAtomic, 6, 4)} USDT`} />}
          <Row k="Status" v="Confirmed on Celo" />
          <Row k="Transaction" v={<TxLink hash={d.txHash} label="View on Celoscan" />} />
        </dl>
      </div>
    );
  if (d.status === "pending")
    return <Notice tone="info" className="mt-6" title="Waiting for confirmation">Your conversion was sent and is waiting for the network to confirm it. Check Activity in a minute. Don&apos;t convert the same money again until it shows up. <TxLink hash={d.txHash} /></Notice>;
  if (d.status === "unrecognised")
    return <Notice tone="warn" className="mt-6" title="Couldn't match this transaction">{d.error} {d.txHash && <TxLink hash={d.txHash} />}</Notice>;
  return <Notice tone="danger" className="mt-6" title="Conversion failed">{d.error ?? "No money was exchanged."} {d.txHash && <TxLink hash={d.txHash} />}</Notice>;
}

function LatestConversion({ data, decimals, symbol }: { data: ReturnType<typeof useActivity>["data"]; decimals: number; symbol: string }) {
  const t = data?.conversions.find((x) => x.status !== "quoted");
  if (!data) return <p className="py-6 text-sm text-ink-muted" role="status">Loading…</p>;
  if (!t) return <p className="border-y rule py-6 text-sm text-ink-muted">Your completed conversions will appear here.</p>;
  return (
    <dl className="divide-y rule border-y rule text-sm">
      <Row k="Status" v={<Badge tone={CONVERSION_LABEL[t.status].tone}>{CONVERSION_LABEL[t.status].label}</Badge>} />
      <Row k="Spent" v={`${fmtUnits(t.quote?.takerPays ?? t.sellAtomic, 6)} USDT`} />
      <Row k={t.status === "settled" ? "Received" : "Expected"} v={t.quote ? `${fmtUnits(t.receivedAtomic ?? t.quote.buyAmount, decimals)} ${symbol}` : "—"} />
      <Row k="Rate" v={t.quote ? fmtRate(t.quote.rate) : "—"} />
      <Row k="Fee" v={t.quote && t.quote.feeAmount !== "0" ? `${fmtUnits(t.quote.feeAmount, 6, 4)} USDT` : "Included"} />
      <Row k="Transaction" v={<TxLink hash={t.swapTx} />} />
      {t.error && t.status !== "settled" && <div className="py-2.5 text-xs text-ink-muted">{t.error}</div>}
    </dl>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-2.5">
      <dt className="text-ink-muted">{k}</dt>
      <dd className="text-right text-charcoal">{v}</dd>
    </div>
  );
}
