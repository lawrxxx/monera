import { rateLimit } from "@/lib/security/ratelimit";
import { z } from "zod";
import { getAddress } from "viem";
import { setWalletCookie, verifyAssertion } from "@/lib/security/auth";
import { audit, wallets } from "@/lib/store/repo";
import { json, parseJson, serverError } from "@/lib/validation/http";

const hex = z.string().regex(/^0x[0-9a-fA-F]+$/);
const body = z.object({
  address: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  publicKey: hex,
  credentialId: z.string().min(1).max(512),
  challenge: hex,
  signature: hex,
  metadata: z.object({
    authenticatorData: hex,
    clientDataJSON: z.string().max(4096),
    challengeIndex: z.number().optional(),
    typeIndex: z.number().optional(),
    userVerificationRequired: z.boolean().optional(),
  }),
});

export async function POST(req: Request) {
  const limited = await rateLimit(req, "auth-verify", 10, 60);
  if (limited) return limited;
  const p = await parseJson(req, body);
  if ("response" in p) return p.response;
  try {
    const origin = req.headers.get("origin") ?? new URL(req.url).origin;
    const rpId = new URL(origin).hostname;
    const v = await verifyAssertion({ ...p.data, publicKey: p.data.publicKey as `0x${string}`, challenge: p.data.challenge as `0x${string}`, signature: p.data.signature as `0x${string}`, metadata: { ...p.data.metadata, authenticatorData: p.data.metadata.authenticatorData as `0x${string}` }, origin, rpId });
    if (!v.ok) return json({ error: v.reason }, { status: 401 });
    const address = getAddress(v.address);
    if (!(await wallets.get(address))) {
      await wallets.put({ address, passkeyPublicKey: p.data.publicKey as `0x${string}`, credentialId: p.data.credentialId, rpId, createdAt: new Date().toISOString() });
      await audit.log({ wallet: address, actor: "user", action: "wallet_registered", detail: `passkey ${p.data.credentialId.slice(0, 12)}…` });
    }
    await setWalletCookie(address);
    return json({ ok: true, address });
  } catch (e) {
    return serverError(e);
  }
}
