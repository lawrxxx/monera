import { rateLimit } from "@/lib/security/ratelimit";
import { z } from "zod";
import { getAddress } from "viem";
import { resolveAdminKey, setWalletCookie, verifyAssertion } from "@/lib/security/auth";
import { audit, wallets } from "@/lib/store/repo";
import { json, parseJson, serverError } from "@/lib/validation/http";

const hex = z.string().regex(/^0x[0-9a-fA-F]+$/);
const body = z.object({
  address: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  /** Omitted when recovering on a device with no saved copy of the wallet: the server finds the key. */
  publicKey: hex.optional(),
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
    let publicKey = p.data.publicKey as `0x${string}` | undefined;
    let source: "client" | "onchain" | "association" = "client";
    if (!publicKey) {
      const k = await resolveAdminKey(getAddress(p.data.address), p.data.credentialId);
      if ("reason" in k)
        return json(
          {
            error:
              k.reason === "no_wallet_record"
                ? "This passkey belongs to a monera wallet that hasn't made its first transaction yet, so Celo doesn't hold its key and this server has no record of it. Open it on the device where you created it (or receive a payment into it first). No new wallet was created."
                : "This passkey doesn't match the one registered for this wallet. Try another passkey. No new wallet was created.",
            code: k.reason,
          },
          { status: 404 },
        );
      publicKey = k.publicKey;
      source = k.source;
    }
    const v = await verifyAssertion({ ...p.data, publicKey, challenge: p.data.challenge as `0x${string}`, signature: p.data.signature as `0x${string}`, metadata: { ...p.data.metadata, authenticatorData: p.data.metadata.authenticatorData as `0x${string}` }, origin, rpId });
    if (!v.ok) return json({ error: v.reason }, { status: 401 });
    const address = getAddress(v.address);
    const existing = await wallets.get(address);
    if (!existing || existing.passkeyPublicKey.toLowerCase() !== publicKey.toLowerCase() || existing.credentialId !== p.data.credentialId) {
      // First sign-in, or the association was lost (non-durable storage) or superseded by the on-chain key: (re)write it.
      await wallets.put({ address, passkeyPublicKey: publicKey, credentialId: p.data.credentialId, rpId, createdAt: existing?.createdAt ?? new Date().toISOString() });
      await audit.log({ wallet: address, actor: "user", action: existing ? "wallet_association_updated" : "wallet_registered", detail: `passkey ${p.data.credentialId.slice(0, 12)}…` });
    }
    await setWalletCookie(address);
    return json({ ok: true, address, publicKey, credentialId: p.data.credentialId, rpId, keySource: source });
  } catch (e) {
    return serverError(e);
  }
}
