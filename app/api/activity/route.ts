import { requireWallet } from "@/lib/security/auth";
import { activity, preferences, tasks, transactions, x402Payments } from "@/lib/store/repo";
import { scanIncoming } from "@/lib/agent/run";
import { getCorridor } from "@/lib/corridors/registry";
import { json, serverError } from "@/lib/validation/http";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// History is rebuilt from Celo (payments and confirmed conversions), so a server without this
// wallet's records catches up on its own. At most one scan per wallet every 30 s per server.
const lastScan = new Map<string, number>();

async function catchUp(wallet: `0x${string}`) {
  const k = wallet.toLowerCase();
  if (Date.now() - (lastScan.get(k) ?? 0) < 30_000) return;
  lastScan.set(k, Date.now());
  const c = getCorridor((await preferences.get(wallet)).corridorId);
  const scan = scanIncoming(wallet, c ? { address: c.tokenAddress, symbol: c.tokenSymbol, decimals: c.tokenDecimals } : undefined).catch((e) => console.error("[monera] activity scan", e instanceof Error ? e.message : e));
  await Promise.race([scan, new Promise((ok) => setTimeout(ok, 12_000))]);
}

export async function GET() {
  const a = await requireWallet();
  if ("response" in a) return a.response;
  try {
    await catchUp(a.wallet);
    const [events, convs, txs, x402] = await Promise.all([activity.list(a.wallet), tasks.list(a.wallet), transactions.list(a.wallet), x402Payments.list(a.wallet)]);
    // claim tokens never leave the server
    return json({ events, conversions: convs.map((t) => ({ ...t, claimToken: undefined })), transactions: txs, x402 });
  } catch (e) {
    return serverError(e);
  }
}
