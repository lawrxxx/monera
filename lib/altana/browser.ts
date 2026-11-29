"use client";
/**
 * Browser half of the Altana integration. The user's admin key is a passkey
 * that never leaves their device: wallet creation, the session grant and the
 * revoke are all signed here, never on monera's server.
 */
import type { Address, Hex } from "viem";
import type { GrantSessionResult, PasskeyCredential, PasskeySigner, Signer } from "@altananetwork/sdk";
import type { SerializedPermissions } from "@/types/session";

const STORAGE_KEY = "monera:wallet:v1";
const CELO_CHAIN_ID = 42220;

export interface StoredWallet {
  address: Address;
  credential: Extract<PasskeyCredential, { kind: "webauthn" }>;
}

async function sdk() {
  return import("@altananetwork/sdk");
}

let clientPromise: Promise<import("@altananetwork/sdk").Client> | null = null;
async function client() {
  clientPromise ??= sdk().then((m) => m.createClient({ chains: [m.CELO], appCode: "monera", agentIdentity: false }));
  return clientPromise;
}

export function loadStoredWallet(): StoredWallet | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as StoredWallet) : null;
  } catch {
    return null;
  }
}

function saveWallet(w: StoredWallet) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(w));
  } catch {
    /* private mode: the wallet still works this session; recover with the passkey next time */
  }
}

export function forgetStoredWallet() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

function asWebauthn(c: PasskeyCredential): StoredWallet["credential"] {
  if (c.kind !== "webauthn") throw new Error("Expected a device passkey");
  return { kind: "webauthn", id: c.id, publicKey: c.publicKey, rpId: c.rpId };
}

export async function createPasskeyWallet(): Promise<StoredWallet> {
  const c = await client();
  const w = await c.createPasskeyWallet({ name: "monera", rpId: location.hostname });
  const stored = { address: w.address, credential: asWebauthn(w.signer.credential) };
  saveWallet(stored);
  return stored;
}

export async function recoverPasskeyWallet(): Promise<StoredWallet> {
  const c = await client();
  const w = await c.recoverFromPasskey({ rpId: location.hostname, chainId: CELO_CHAIN_ID });
  const stored = { address: w.address, credential: asWebauthn(w.signer.credential) };
  saveWallet(stored);
  return stored;
}

async function adminSigner(w: StoredWallet): Promise<PasskeySigner> {
  const m = await sdk();
  return m.signerFromPasskey(w.credential);
}

/** Prove wallet ownership to monera's server with a passkey signature over a one-time challenge. */
export async function signIn(w: StoredWallet): Promise<void> {
  const { WebAuthnP256, Signature } = await import("ox");
  const ch = await fetch("/api/auth/challenge", { method: "POST" }).then((r) => r.json() as Promise<{ challenge: Hex }>);
  const res = await WebAuthnP256.sign({ challenge: ch.challenge, credentialId: w.credential.id, rpId: location.hostname });
  const r = await fetch("/api/auth/verify", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ address: w.address, publicKey: w.credential.publicKey, credentialId: w.credential.id, challenge: ch.challenge, signature: Signature.toHex(res.signature), metadata: res.metadata }),
  });
  if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Sign-in failed");
}

export interface PreparedSession {
  sessionId: string;
  sessionAddress: Address;
  sessionPublicKey: Hex;
  permissions: SerializedPermissions;
  expiry: number;
  feeToken: Address;
  x402Tokens: Address[];
}

/** The session key's public half. Its private key stays on monera's server; nothing here can sign for it. */
function publicOnlySigner(p: PreparedSession): Signer {
  return {
    type: "privateKey",
    address: p.sessionAddress,
    publicKey: p.sessionPublicKey,
    signDigest: async () => {
      throw new Error("The agent key cannot sign in the browser");
    },
  };
}

function permissionsFor(p: PreparedSession) {
  return {
    calls: p.permissions.calls,
    spend: p.permissions.spend.map((s) => ({ token: s.token, limit: BigInt(s.limit), period: s.period })),
  };
}

export async function quoteGrant(w: StoredWallet, p: PreparedSession) {
  const c = await client();
  return c.quoteGrantSession({ wallet: { address: w.address }, signer: await adminSigner(w), sessionSigner: publicOnlySigner(p), permissions: permissionsFor(p), expiry: p.expiry, feeToken: p.feeToken, x402Tokens: p.x402Tokens, chainId: CELO_CHAIN_ID });
}

export async function grantSession(w: StoredWallet, p: PreparedSession, onStatus?: (s: string) => void): Promise<GrantSessionResult> {
  const c = await client();
  return c.grantSession({
    wallet: { address: w.address },
    signer: await adminSigner(w),
    sessionSigner: publicOnlySigner(p),
    permissions: permissionsFor(p),
    expiry: p.expiry,
    feeToken: p.feeToken,
    x402Tokens: p.x402Tokens,
    chainId: CELO_CHAIN_ID,
    onStatus: (s) => onStatus?.(s),
  });
}

/** Manual conversion: the user's passkey approves the exact calls monera prepared and checked, as one batched wallet action. */
export async function executeWithPasskey(w: StoredWallet, calls: { to: Address; data: Hex; value: string }[], feeToken: Address) {
  const c = await client();
  return c.execute({ wallet: { address: w.address }, signer: await adminSigner(w), calls: calls.map((x) => ({ to: x.to, data: x.data, value: BigInt(x.value) })), feeToken, chainId: CELO_CHAIN_ID });
}

export async function revokeSession(w: StoredWallet, sessionPublicKey: Hex, onStatus?: (s: string) => void) {
  const c = await client();
  return c.revokeSession({ wallet: { address: w.address }, signer: await adminSigner(w), session: sessionPublicKey, onStatus: (s) => onStatus?.(s) });
}
