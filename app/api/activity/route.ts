import { requireWallet } from "@/lib/security/auth";
import { activity, tasks, transactions, x402Payments } from "@/lib/store/repo";
import { json, serverError } from "@/lib/validation/http";

export const dynamic = "force-dynamic";

export async function GET() {
  const a = await requireWallet();
  if ("response" in a) return a.response;
  try {
    const [events, convs, txs, x402] = await Promise.all([activity.list(a.wallet), tasks.list(a.wallet), transactions.list(a.wallet), x402Payments.list(a.wallet)]);
    // claim tokens never leave the server
    return json({ events, conversions: convs.map((t) => ({ ...t, claimToken: undefined })), transactions: txs, x402 });
  } catch (e) {
    return serverError(e);
  }
}
