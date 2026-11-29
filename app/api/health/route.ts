import { storageInfo } from "@/lib/store/kv";
import { merchantConfigured } from "@/lib/x402/merchant";
import { json } from "@/lib/validation/http";
import { textileAuthMode } from "@/lib/textile/client";

export const dynamic = "force-dynamic";

export async function GET() {
  const mode = await textileAuthMode();
  return json({
    ok: true,
    storage: storageInfo(),
    // "test_key_unusable_on_mainnet": a Textile test key is set; monera ignores it on Celo and uses keyless mode.
    textileAuth: mode === "partner" ? "partner_key" : mode === "test_key" ? "test_key_unusable_on_mainnet" : mode === "invalid_key" ? "invalid_key" : "keyless_taker_proof",
    agentSecret: Boolean(process.env.AGENT_MASTER_SECRET && process.env.AGENT_MASTER_SECRET.length >= 32),
    x402Service: merchantConfigured(),
  });
}
