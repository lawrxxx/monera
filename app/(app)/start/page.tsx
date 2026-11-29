"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Fingerprint, Link2, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useWallet } from "@/components/wallet/wallet-provider";
import { Notice } from "@/components/shared/notice";
import { CurrencyPicker } from "@/components/conversion/currency-picker";

export default function Start() {
  const { status, create, recover, signInAs, known, busy, error, view, refresh } = useWallet();
  const router = useRouter();
  const [confirmNew, setConfirmNew] = useState(false);
  const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
  const step: "wallet" | "currency" = status === "ready" ? "currency" : "wallet";

  return (
    <div className="mx-auto max-w-2xl">
      <ol className="mb-10 flex gap-6 text-xs uppercase tracking-[0.14em]">
        <li className={step === "wallet" ? "text-petrol" : "text-ink-muted"}>01 Wallet</li>
        <li className={step === "currency" ? "text-petrol" : "text-ink-muted"}>02 Currency</li>
        <li className="text-ink-muted">03 Receive</li>
      </ol>

      {step === "wallet" && (
        <>
          <h1 className="text-[32px] font-semibold leading-tight tracking-[-0.02em] text-petrol">{known.length ? "Welcome back" : "Open or create your wallet"}</h1>
          <p className="mt-3 text-[15px] leading-relaxed text-ink-muted">
            Your wallet holds the money people send you. It&apos;s protected by Face ID, your fingerprint or your device PIN. There&apos;s no password or recovery phrase to remember, and monera never has access to your key.
          </p>
          {known.length > 0 && !confirmNew && (
            <ul className="mt-8 divide-y rule border-y rule" aria-label="Wallets on this device">
              {known.map((k) => (
                <li key={k.address}>
                  <button onClick={() => signInAs(k)} disabled={busy} className="flex w-full items-center gap-4 py-4 text-left transition-colors hover:bg-white disabled:opacity-60">
                    <Wallet className="size-5 shrink-0 text-petrol" />
                    <span className="min-w-0">
                      <span className="block font-medium text-charcoal">Continue with wallet {short(k.address)}</span>
                      <span className="block text-sm text-ink-muted">Saved on this device. Same address, limits and history.</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!confirmNew ? (
            <div className="mt-8 grid gap-px overflow-hidden border rule bg-charcoal/10 sm:grid-cols-2">
              <button onClick={recover} disabled={busy} className="bg-ivory p-6 text-left transition-colors hover:bg-white disabled:opacity-60">
                <Link2 className="size-5 text-petrol" />
                <p className="mt-4 font-medium text-charcoal">Open an existing wallet</p>
                <p className="mt-1 text-sm text-ink-muted">Use the device login you set up when you created it, on this or any synced device.</p>
              </button>
              <button onClick={() => setConfirmNew(true)} disabled={busy} className="bg-ivory p-6 text-left transition-colors hover:bg-white disabled:opacity-60">
                <Fingerprint className="size-5 text-petrol" />
                <p className="mt-4 font-medium text-charcoal">Create a new wallet</p>
                <p className="mt-1 text-sm text-ink-muted">Only if you&apos;ve never used monera before. Takes a few seconds.</p>
              </button>
            </div>
          ) : (
            <div className="mt-8 border rule bg-white/60 p-6" role="alertdialog" aria-labelledby="new-wallet-title">
              <p id="new-wallet-title" className="font-medium text-charcoal">Create a brand-new wallet?</p>
              <p className="mt-2 text-sm text-ink-muted">
                A new wallet gets a new address. It won&apos;t contain money, limits or history from any wallet you already have.
                {known.length > 0 ? ` This device already has ${known.length === 1 ? `wallet ${short(known[0]!.address)}` : `${known.length} wallets`}; it stays saved here.` : " If you already have a monera wallet, open it instead."}
              </p>
              <div className="mt-5 flex flex-wrap gap-3">
                <Button onClick={() => create({ confirmedAdditional: true })} disabled={busy}>Yes, create a new wallet</Button>
                <Button variant="outline" onClick={() => setConfirmNew(false)} disabled={busy}>Back</Button>
              </div>
            </div>
          )}
          {busy && <p className="mt-4 text-sm text-ink-muted" role="status">Waiting for you to confirm on your device…</p>}
          {error && <Notice tone="danger" className="mt-6">{error}</Notice>}
          <p className="mt-8 text-xs text-ink-muted">Your login syncs with your phone or computer&apos;s password manager, so you can open your wallet on a new device. Wallet technology by Altana.</p>
        </>
      )}

      {step === "currency" && view && (
        <>
          <h1 className="text-[32px] font-semibold leading-tight tracking-[-0.02em] text-petrol">Which currency do you want to hold?</h1>
          <p className="mt-3 text-[15px] text-ink-muted">Payments you receive in USDT can be converted into this currency. You can change it any time in settings.</p>
          <div className="mt-8">
            <CurrencyPicker
              current={view.prefs.corridorId}
              onSaved={async () => {
                await refresh();
                router.push("/receive");
              }}
              prefs={view.prefs}
            />
          </div>
        </>
      )}
    </div>
  );
}
