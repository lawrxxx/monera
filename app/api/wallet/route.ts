import { requireWallet } from "@/lib/security/auth";
import { walletState } from "@/lib/agent/state";
import { wallets } from "@/lib/store/repo";
import { storageInfo } from "@/lib/store/kv";
import { json, serverError } from "@/lib/validation/http";
import { merchantConfigured } from "@/lib/x402/merchant";
import { manualAvailable } from "@/lib/conversion/manual";

export const dynamic = "force-dynamic";

export async function GET() {
  const a = await requireWallet();
  if ("response" in a) return a.response;
  try {
    const [record, state, manual] = await Promise.all([wallets.get(a.wallet), walletState(a.wallet), manualAvailable()]);
    return json({ record, ...state, storage: storageInfo(), services: { verification: merchantConfigured().ok, textilePartnerKey: manual.mode === "partner", manualConversion: manual.ok, manualReason: manual.reason ?? null } });
  } catch (e) {
    return serverError(e, "Could not load the wallet.");
  }
}
