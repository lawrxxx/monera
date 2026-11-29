import { z } from "zod";
import { getAddress, type Hex } from "viem";
import { transferInReceipt } from "@/lib/send/verify";
import { rateLimit } from "@/lib/security/ratelimit";
import { requireWallet } from "@/lib/security/auth";
import { publicClient } from "@/lib/blockchain/client";
import { sendableToken } from "@/lib/send/tokens";
import { formatAmount } from "@/lib/send/address";
import { activity, newId, transactions } from "@/lib/store/repo";
import { json, parseJson, serverError } from "@/lib/validation/http";

export const maxDuration = 60;

const body = z.object({
  hash: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  token: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  to: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  amountAtomic: z.string().regex(/^\d{1,40}$/),
});

/**
 * Reports a transfer's real state from Celo. "confirmed" only when the
 * receipt succeeded AND it contains the exact token Transfer from this
 * wallet to the recipient. Until then it's "pending"; nothing is assumed.
 */
export async function POST(req: Request) {
  const a = await requireWallet();
  if ("response" in a) return a.response;
  const limited = await rateLimit(req, "send-confirm", 60, 60, a.wallet);
  if (limited) return limited;
  const p = await parseJson(req, body);
  if ("response" in p) return p.response;
  try {
    const token = sendableToken(p.data.token);
    if (!token) return json({ error: "Unknown token." }, { status: 400 });
    const hash = p.data.hash as Hex;
    const to = getAddress(p.data.to);
    const amount = BigInt(p.data.amountAtomic);
    const receipt = await publicClient().waitForTransactionReceipt({ hash, timeout: 20_000, pollingInterval: 1_500 }).catch(() => null);
    if (!receipt) return json({ status: "pending" });

    const v = transferInReceipt(receipt, token.address, a.wallet, to, amount);
    const status: "confirmed" | "failed" = v === "confirmed" ? "confirmed" : "failed";
    const reason =
      v === "reverted"
        ? "The Celo network rejected this transfer, so your money was not sent. A network fee may still have been charged."
        : "This network transaction went through, but it doesn't contain your transfer. Check your balance and Activity before trying again.";

    if (await transactions.seen(a.wallet, `send:${hash}`)) {
      const amt = `${formatAmount(amount, token.decimals)} ${token.symbol}`;
      await transactions.put({ id: newId("tx"), wallet: a.wallet, kind: "outgoing", status, hash, token: token.address, amountAtomic: amount.toString(), counterparty: to, simulated: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
      await activity.log({ wallet: a.wallet, kind: status === "confirmed" ? "funds_sent" : "send_failed", title: status === "confirmed" ? `Sent ${amt}` : `Transfer of ${amt} failed`, detail: status === "confirmed" ? `To ${to} on the Celo network.` : reason, txHash: hash, simulated: false });
    }
    return json({ status, reason: status === "failed" ? reason : undefined, blockNumber: receipt.blockNumber.toString() });
  } catch (e) {
    return serverError(e, "Couldn't check this transfer.");
  }
}
