"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useWallet } from "./wallet-provider";
import type { WalletView } from "./types";
import { fmtUnits } from "@/lib/utils";
import { USDT_FEE_TOKEN } from "@/lib/altana/fees";

/** Current one-time activation amount in CELO (wei), from Altana's own quote. Cached briefly per page load. */
let cached: { wallet: string; wei: bigint | null; at: number } | null = null;

function useActivationAmount(enabled: boolean): bigint | null | "loading" {
  const { stored } = useWallet();
  const [amt, setAmt] = useState<bigint | null | "loading">("loading");
  useEffect(() => {
    if (!enabled || !stored) return;
    if (cached && cached.wallet === stored.address && Date.now() - cached.at < 5 * 60_000) {
      const t = setTimeout(() => setAmt(cached!.wei), 0);
      return () => clearTimeout(t);
    }
    let live = true;
    void (async () => {
      let wei: bigint | null = null;
      const b = await import("@/lib/altana/browser");
      // Price the wallet's first action exactly as it would run; nothing is signed or sent.
      // Fee in USDT first; if the wallet holds no USDT yet the relay stops before pricing the
      // registration, so ask again with CELO as the fee token just to read the registration amount.
      for (const fee of [USDT_FEE_TOKEN, "0x0000000000000000000000000000000000000000"] as const) {
        try {
          const q = await b.quoteWithPasskey(stored, [b.walletSetupCall()], fee);
          wei = q.value > 0n ? q.value : null;
          break;
        } catch (e) {
          const m = /needs about ([\d.]+) (?:S-)?CELO/i.exec(e instanceof Error ? e.message : String(e));
          if (m) {
            wei = BigInt(Math.round(Number(m[1]) * 1e6)) * 10n ** 12n;
            break;
          }
        }
      }
      cached = { wallet: stored.address, wei, at: Date.now() };
      if (live) setAmt(wei);
    })();
    return () => {
      live = false;
    };
  }, [enabled, stored]);
  return amt;
}

/**
 * Shown only when the chain says the wallet hasn't made its first
 * transaction yet. "full" for onboarding (Receive, Overview); "compact" next
 * to an action (Convert, Send).
 */
export function ActivationNotice({ v, variant = "full" }: { v: WalletView; variant?: "full" | "compact" }) {
  const show = v.activation?.activated === false;
  const amt = useActivationAmount(show);
  if (!show) return null;
  const celo = v.balances.celoWei ? BigInt(v.balances.celoWei) : null;
  const amountText = amt === "loading" ? "about 9.6 CELO (checking the current amount…)" : amt ? `about ${fmtUnits(amt.toString(), 18, 2)} CELO right now` : "about 9.6 CELO (we couldn't check the current amount)";
  const enough = amt && amt !== "loading" && celo !== null ? celo >= amt : null;

  if (variant === "compact")
    return (
      <details className="mb-6 border-l-2 border-lime bg-white/70 px-4 py-2.5 text-sm" aria-label="Wallet activation">
        <summary className="cursor-pointer text-charcoal">
          <span className="font-medium text-petrol">One-time activation:</span> your wallet needs {amt === "loading" ? "about 9.6" : amt ? `about ${fmtUnits(amt.toString(), 18, 2)}` : "about 9.6"} CELO before its first transaction.{" "}
          {enough === false && amt && amt !== "loading" && celo !== null && <span className="text-danger">Add about {fmtUnits((amt - celo).toString(), 18, 2)} more.</span>}
          {enough === true && <span className="text-ok">You have enough.</span>}
        </summary>
        <p className="mt-2 text-ink-muted">It&apos;s paid once, with your first transaction, because Altana&apos;s registration only accepts CELO. After that, network fees are paid in USDT. The amount can change with the CELO price. Your CELO: {celo === null ? "couldn't check" : `${fmtUnits(celo.toString(), 18, 2)} CELO`}. Send CELO on the Celo network to your <Link href="/receive" className="text-teal-700 underline underline-offset-2">receiving address</Link>.</p>
      </details>
    );
  return (
    <section aria-labelledby="activation-title" className="mb-8 border-l-2 border-lime bg-white/70 px-4 py-4 sm:px-5">
      <p id="activation-title" className="font-semibold text-petrol">Activate your wallet (one time)</p>
      <p className="mt-1 text-sm text-charcoal">
        Before your wallet&apos;s first transaction, it needs <strong>{amountText}</strong> for Altana&apos;s one-time activation. Altana&apos;s registration only accepts CELO, the Celo network&apos;s own coin.
      </p>
      {(
        <ul className="mt-3 space-y-1.5 text-sm text-ink-muted">
          <li>• This is paid <strong className="text-charcoal">once</strong>, with your first transaction. It is not a fee on every conversion.</li>
          <li>• Add the CELO to your wallet first: send CELO <strong className="text-charcoal">on the Celo network</strong> to your <Link href="/receive" className="text-teal-700 underline underline-offset-2">receiving address</Link>.</li>
          <li>• After activation, network fees for conversions are paid in USDT. You won&apos;t need CELO again for them.</li>
          <li>• The exact amount can change, because it&apos;s set in US dollars and the CELO price moves. We show the current amount before you approve.</li>
          <li>• You can already receive USDT without activating.</li>
        </ul>
      )}
      <p className="mt-3 text-sm">
        Your CELO: <span className="font-medium text-charcoal">{celo === null ? "couldn't check" : `${fmtUnits(celo.toString(), 18, 2)} CELO`}</span>
        {enough === true && <span className="text-ok"> · Enough. Your first transaction will activate your wallet.</span>}
        {enough === false && amt && amt !== "loading" && celo !== null && <span className="text-danger"> · Add about {fmtUnits((amt - celo).toString(), 18, 2)} more CELO.</span>}
      </p>
    </section>
  );
}
