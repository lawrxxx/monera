import { requireWallet } from "@/lib/security/auth";
import { walletState } from "@/lib/agent/state";
import { wallets } from "@/lib/store/repo";
import { storageInfo } from "@/lib/store/kv";
import { json, serverError } from "@/lib/validation/http";

export const dynamic = "force-dynamic";

export async function GET() {
  const a = await requireWallet();
  if ("response" in a) return a.response;
  try {
    const [record, state] = await Promise.all([wallets.get(a.wallet), walletState(a.wallet)]);
    return json({ record, ...state, storage: storageInfo() });
  } catch (e) {
    return serverError(e, "Could not load the wallet.");
  }
}
