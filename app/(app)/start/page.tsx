"use client";
import { useRouter } from "next/navigation";
import { Fingerprint, Link2 } from "lucide-react";
import { useWallet } from "@/components/wallet/wallet-provider";
import { Notice } from "@/components/shared/notice";
import { CurrencyPicker } from "@/components/conversion/currency-picker";

export default function Start() {
  const { status, create, recover, busy, error, view, refresh } = useWallet();
  const router = useRouter();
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
          <h1 className="text-[32px] font-semibold leading-tight tracking-[-0.02em] text-petrol">Create your receiving wallet</h1>
          <p className="mt-3 text-[15px] leading-relaxed text-ink-muted">
            Your wallet is a smart account on Celo, secured by a passkey on this device: Face ID, Touch ID, Windows Hello or your phone PIN. There is no seed phrase, and monera never sees your key.
          </p>
          <div className="mt-8 grid gap-px overflow-hidden border rule bg-charcoal/10 sm:grid-cols-2">
            <button onClick={create} disabled={busy} className="bg-ivory p-6 text-left transition-colors hover:bg-white disabled:opacity-60">
              <Fingerprint className="size-5 text-petrol" />
              <p className="mt-4 font-medium text-charcoal">Create a new wallet</p>
              <p className="mt-1 text-sm text-ink-muted">One passkey prompt. Takes a few seconds.</p>
            </button>
            <button onClick={recover} disabled={busy} className="bg-ivory p-6 text-left transition-colors hover:bg-white disabled:opacity-60">
              <Link2 className="size-5 text-petrol" />
              <p className="mt-4 font-medium text-charcoal">Connect an existing wallet</p>
              <p className="mt-1 text-sm text-ink-muted">Use the passkey of an Altana wallet you created before.</p>
            </button>
          </div>
          {busy && <p className="mt-4 text-sm text-ink-muted">Waiting for your passkey…</p>}
          {error && <Notice tone="danger" className="mt-6">{error}</Notice>}
          <p className="mt-8 text-xs text-ink-muted">Wallet technology by Altana. Your passkey syncs with your device&apos;s password manager, so you can recover the wallet on a new device.</p>
        </>
      )}

      {step === "currency" && view && (
        <>
          <h1 className="text-[32px] font-semibold leading-tight tracking-[-0.02em] text-petrol">Which currency do you want to hold?</h1>
          <p className="mt-3 text-[15px] text-ink-muted">You can change this any time in settings. Only currencies with a verified Textile corridor are listed.</p>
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
