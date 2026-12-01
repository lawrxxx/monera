import { requireWallet } from "@/lib/security/auth";
import { walletState } from "@/lib/agent/state";
import { preferences, sessions, wallets } from "@/lib/store/repo";
import { rememberPrefs, rememberSession } from "@/lib/store/state-cookie";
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
    // Keep the signed state cookie in step with whatever this instance knows, so the next request can land anywhere.
    const [saved, cur] = await Promise.all([preferences.find(a.wallet), sessions.current(a.wallet)]);
    if (saved) await rememberPrefs(a.wallet, saved);
    if (cur && (cur.status === "active" || cur.status === "revoked" || cur.status === "expired")) await rememberSession(a.wallet, cur);
    return json({ record, ...state, storage: storageInfo(), services: { verification: merchantConfigured().ok, textilePartnerKey: manual.mode === "partner", manualConversion: manual.ok, manualReason: manual.reason ?? null } });
  } catch (e) {
    return serverError(e, "Could not load the wallet.");
  }
}
