import "server-only";
import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { getAddress, isAddress, type Address, type Hex } from "viem";
import { WebAuthnP256, PublicKey, Signature } from "ox";
import { getKeys } from "@altananetwork/sdk";
import { kv } from "@/lib/store/kv";
import { wallets } from "@/lib/store/repo";
import { hasCode, publicClient } from "@/lib/blockchain/client";

/**
 * Wallet ownership. The user proves control of their wallet by signing a
 * server-issued challenge with the wallet's passkey (WebAuthn P-256). The
 * server verifies that signature against the passkey public key and, once the
 * wallet is live on Celo, checks that key is the account's super-admin key
 * on-chain. A short-lived, HMAC-signed, httpOnly cookie then carries the
 * proven address. Every route that changes state requires it.
 */
const COOKIE = "monera_wallet";
const TTL_S = 60 * 60 * 12;

function cookieKey(): Buffer {
  const s = process.env.AGENT_MASTER_SECRET;
  if (!s || s.length < 32) throw new Error("AGENT_MASTER_SECRET is not set");
  return Buffer.from(hkdfSync("sha256", Buffer.from(s), Buffer.from("monera"), Buffer.from("monera-cookie-v1"), 32));
}

/** HMAC over a payload with the server secret. Also signs monera's state cookie (lib/store/state-cookie.ts). */
export function sign(payload: string): string {
  return createHmac("sha256", cookieKey()).update(payload).digest("base64url");
}

/**
 * Sign-in challenges are stateless: 16 random bytes + expiry + an HMAC over
 * both, so any server instance can check one without shared storage. Reuse is
 * blocked best-effort through the KV store (per instance when it isn't durable).
 */
const CHALLENGE_TTL_S = 300;
function challengeMac(nonce: string, exp: string): string {
  return createHmac("sha256", cookieKey()).update(`challenge.${nonce}.${exp}`).digest("hex").slice(0, 32);
}

export async function issueChallenge(): Promise<Hex> {
  const nonce = randomBytes(16).toString("hex");
  const exp = (Math.floor(Date.now() / 1000) + CHALLENGE_TTL_S).toString(16).padStart(12, "0");
  return `0x${nonce}${exp}${challengeMac(nonce, exp)}` as Hex;
}

export async function consumeChallenge(c: string): Promise<boolean> {
  const m = /^0x([0-9a-f]{32})([0-9a-f]{12})([0-9a-f]{32})$/.exec(c);
  if (!m) return false;
  const [, nonce, exp, mac] = m as unknown as [string, string, string, string];
  const want = Buffer.from(challengeMac(nonce, exp));
  if (!timingSafeEqual(Buffer.from(mac), want)) return false;
  if (parseInt(exp, 16) < Math.floor(Date.now() / 1000)) return false;
  try {
    return await kv().setNX(`challenge-used:${nonce}`, 1, CHALLENGE_TTL_S);
  } catch {
    return true; // the MAC and expiry still bound it; storage being down must not lock people out
  }
}

export interface AssertionInput {
  address: string;
  publicKey: Hex;
  challenge: Hex;
  signature: Hex;
  metadata: { authenticatorData: Hex; clientDataJSON: string; challengeIndex?: number; typeIndex?: number; userVerificationRequired?: boolean };
  origin: string;
  rpId: string;
}

function signatureValid(a: AssertionInput): boolean {
  try {
    return WebAuthnP256.verify({
      challenge: a.challenge,
      publicKey: PublicKey.fromHex(a.publicKey),
      signature: Signature.fromHex(a.signature),
      metadata: a.metadata,
      origin: a.origin,
      rpId: a.rpId,
    });
  } catch {
    return false;
  }
}

export async function verifyAssertion(a: AssertionInput): Promise<{ ok: true; address: Address } | { ok: false; reason: string }> {
  if (!isAddress(a.address)) return { ok: false, reason: "bad address" };
  if (!(await consumeChallenge(a.challenge))) return { ok: false, reason: "challenge expired or already used" };
  if (!signatureValid(a)) return { ok: false, reason: "passkey signature does not verify" };

  const address = getAddress(a.address);
  // Binding: the key must be the wallet's admin key. On-chain when the account exists, else the stored record.
  if (await hasCode(address).catch(() => false)) {
    const { keys } = await getKeys(publicClient(), address);
    const match = keys.some((k) => k.isSuperAdmin && k.publicKey.toLowerCase() === a.publicKey.toLowerCase());
    if (!match) return { ok: false, reason: "this passkey is not an admin key of the wallet on-chain" };
  } else {
    const rec = await wallets.get(address);
    if (rec && rec.passkeyPublicKey.toLowerCase() !== a.publicKey.toLowerCase()) return { ok: false, reason: "wallet is registered to a different passkey" };
  }
  return { ok: true, address };
}

/**
 * Recovery when the browser has no saved copy of the wallet. The passkey's
 * userHandle carries the wallet address (Altana's createPasskeyWallet writes
 * it there). The admin public key comes from the wallet's on-chain KeyStore,
 * the same source Altana's recoverFromPasskey reads, or, for a wallet that
 * has not made its first transaction yet (nothing on-chain), from monera's
 * association record written at the wallet's first sign-in. Nothing is ever
 * created here.
 */
export async function resolveAdminKey(address: Address, credentialId: string): Promise<{ publicKey: Hex; source: "onchain" | "association" } | { reason: "no_wallet_record" | "credential_mismatch" }> {
  const rec = await wallets.get(address);
  if (await hasCode(address).catch(() => false)) {
    const { keys } = await getKeys(publicClient(), address).catch(() => ({ keys: [] as { isSuperAdmin: boolean; publicKey: Hex }[] }));
    const admin = keys.filter((k) => k.isSuperAdmin);
    // Prefer the key recorded for this credential; otherwise the single admin key.
    const known = rec && admin.find((k) => k.publicKey.toLowerCase() === rec.passkeyPublicKey.toLowerCase());
    if (known && rec.credentialId === credentialId) return { publicKey: known.publicKey, source: "onchain" };
    if (admin.length === 1) return { publicKey: admin[0]!.publicKey, source: "onchain" };
  }
  if (!rec) return { reason: "no_wallet_record" };
  if (rec.credentialId !== credentialId) return { reason: "credential_mismatch" };
  return { publicKey: rec.passkeyPublicKey, source: "association" };
}

export async function setWalletCookie(address: Address) {
  const exp = Math.floor(Date.now() / 1000) + TTL_S;
  const payload = `${address.toLowerCase()}.${exp}`;
  (await cookies()).set(COOKIE, `${payload}.${sign(payload)}`, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/", maxAge: TTL_S });
}

export async function clearWalletCookie() {
  (await cookies()).delete(COOKIE);
}

export async function authedWallet(): Promise<Address | null> {
  const raw = (await cookies()).get(COOKIE)?.value;
  if (!raw) return null;
  const parts = raw.split(".");
  if (parts.length !== 3) return null;
  const [addr, exp, mac] = parts as [string, string, string];
  const expected = sign(`${addr}.${exp}`);
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  if (Number(exp) < Math.floor(Date.now() / 1000)) return null;
  return isAddress(addr) ? getAddress(addr) : null;
}

/** For route handlers: the proven wallet, or a 401 response. */
export async function requireWallet(): Promise<{ wallet: Address } | { response: Response }> {
  const wallet = await authedWallet();
  if (!wallet) return { response: Response.json({ error: "Sign in with your wallet passkey first." }, { status: 401 }) };
  // Server storage isn't shared between instances: put back what this one lost from the signed state cookie.
  const { hydrateFromStateCookie } = await import("@/lib/store/state-cookie");
  await hydrateFromStateCookie(wallet).catch((e) => console.error("[monera] state hydrate", e instanceof Error ? e.message : e));
  return { wallet };
}
