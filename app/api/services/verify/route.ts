import { rateLimit } from "@/lib/security/ratelimit";
import { merchantConfigured, x402Merchant } from "@/lib/x402/merchant";
import { runPreTradeVerification, verificationRequest } from "@/lib/x402/verification";
import { json, serverError } from "@/lib/validation/http";

export const maxDuration = 90;

/**
 * monera's paid x402 endpoint. Unpaid requests get a 402 challenge; a valid
 * X-PAYMENT is settled on Celo before the verification runs.
 */
export async function POST(req: Request) {
  const limited = await rateLimit(req, "x402-service", 30, 60);
  if (limited) return limited;
  const cfg = merchantConfigured();
  if (!cfg.ok) return json({ error: "x402 service not configured on this deployment", missing: cfg.missing }, { status: 503 });
  try {
    // Validate the body before payment so nobody pays for a malformed request.
    const body = verificationRequest.safeParse(await req.clone().json().catch(() => null));
    if (!body.success) return json({ error: "Invalid verification request." }, { status: 400 });
    const { response, receipt } = await x402Merchant().guard(req);
    if (response) return response;
    if (!receipt) return json({ error: "payment missing" }, { status: 402 });
    if (receipt.settlement === "pending") {
      return json({ status: "pending", payment: { txHash: receipt.txHash, settlement: "pending" } }, { status: 503, headers: { "retry-after": "5" } });
    }
    const result = await runPreTradeVerification(body.data);
    return json({ ...result, payment: { txHash: receipt.txHash, settlement: receipt.settlement, payer: receipt.payer, amount: receipt.amount.toString(), rail: receipt.rail } });
  } catch (e) {
    return serverError(e, "Verification service error.");
  }
}
