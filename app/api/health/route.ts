import { storageInfo } from "@/lib/store/kv";
import { merchantConfigured } from "@/lib/x402/merchant";
import { json } from "@/lib/validation/http";

export const dynamic = "force-dynamic";

export function GET() {
  return json({
    ok: true,
    storage: storageInfo(),
    textileAuth: process.env.TEXTILE_API_KEY ? "partner_key" : "keyless_taker_proof",
    agentSecret: Boolean(process.env.AGENT_MASTER_SECRET && process.env.AGENT_MASTER_SECRET.length >= 32),
    x402Service: merchantConfigured(),
  });
}
