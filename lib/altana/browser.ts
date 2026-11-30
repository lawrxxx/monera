"use client";
/**
 * Browser half of the Altana integration. The user's admin key is a passkey
 * that never leaves their device: wallet creation, the session grant and the
 * revoke are all signed here, never on monera's server.
 */
import type { Address, Hex } from "viem";
import type { GrantSessionResult, PasskeyCredential, PasskeySigner, Signer } from "@altananetwork/sdk";
import type { SerializedPermissions } from "@/types/session";
import { APP_CODES } from "@/lib/celo/attribution";

/**
 * What this browser keeps about wallets (localStorage). Only PUBLIC data: the
 * wallet address and the passkey's credential id, public key and rpId. The
 * passkey's private key lives in the OS keychain / password manager and never
 * reaches JavaScript, so nothing here can move funds or recover a wallet on
 * its own. Every wallet ever opened on this device is kept, so creating or
 * opening another one never makes an earlier one unreachable.
 */
const STORAGE_KEY = "monera:wallet:v1"; // the wallet currently in use (kept for compatibility)
const KNOWN_KEY = "monera:wallets:v1"; // every wallet opened on this device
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
  clientPromise ??= sdk().then((m) => m.createClient({ chains: [m.CELO], appCode: [...APP_CODES], agentIdentity: false }));
  return clientPromise;
}

function isStored(x: unknown): x is StoredWallet {
  const w = x as StoredWallet | null;
  return Boolean(w && /^0x[0-9a-fA-F]{40}$/.test(w.address) && w.credential?.kind === "webauthn" && typeof w.credential.id === "string" && typeof w.credential.publicKey === "string");
}

function readJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function knownWallets(): StoredWallet[] {
  const list = readJson(KNOWN_KEY);
  const out = Array.isArray(list) ? list.filter(isStored) : [];
  const cur = readJson(STORAGE_KEY);
  if (isStored(cur) && !out.some((w) => w.address.toLowerCase() === cur.address.toLowerCase())) out.unshift(cur);
  return out;
}

export function loadStoredWallet(): StoredWallet | null {
  const cur = readJson(STORAGE_KEY);
  return isStored(cur) ? cur : null;
}

/** Remember a wallet on this device and make it the current one. Never drops another wallet. */
export function saveWallet(w: StoredWallet) {
  try {
    const others = knownWallets().filter((k) => k.address.toLowerCase() !== w.address.toLowerCase());
    localStorage.setItem(KNOWN_KEY, JSON.stringify([w, ...others]));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(w));
  } catch {
    /* private mode: the wallet still works this session; recover with the passkey next time */
  }
}

function asWebauthn(c: PasskeyCredential): StoredWallet["credential"] {
  if (c.kind !== "webauthn") throw new Error("Expected a device passkey");
  return { kind: "webauthn", id: c.id, publicKey: c.publicKey, rpId: c.rpId };
}

export class ExistingWalletError extends Error {
  constructor(public existing: StoredWallet) {
    super(`This device already has wallet ${existing.address.slice(0, 6)}…${existing.address.slice(-4)}. Open it instead, or confirm that you want a second, separate wallet.`);
  }
}

/**
 * Creates a NEW wallet with a new address. Only ever called from an explicit
 * "create a new wallet" action; refuses when this device already knows a
 * wallet unless the user confirmed they want a second one.
 */
export async function createPasskeyWallet(opts: { confirmedAdditional?: boolean } = {}): Promise<StoredWallet> {
  const existing = knownWallets()[0];
  if (existing && !opts.confirmedAdditional) throw new ExistingWalletError(existing);
  const c = await client();
  const w = await c.createPasskeyWallet({ name: "monera", rpId: location.hostname });
  const stored = { address: w.address, credential: asWebauthn(w.signer.credential) };
  saveWallet(stored);
  return stored;
}

interface Assertion {
  credentialId: string;
  challenge: Hex;
  signature: Hex;
  metadata: unknown;
}

async function postVerify(body: Record<string, unknown>) {
  const r = await fetch("/api/auth/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = (await r.json().catch(() => ({}))) as { error?: string; code?: string; publicKey?: Hex; rpId?: string };
  if (!r.ok) throw Object.assign(new Error(j.error ?? "Sign-in failed"), { code: j.code });
  return j;
}

async function challenge(): Promise<Hex> {
  const r = await fetch("/api/auth/challenge", { method: "POST" });
  if (!r.ok) throw new Error("Couldn't start sign-in. Please try again.");
  return ((await r.json()) as { challenge: Hex }).challenge;
}

/**
 * Open an existing wallet with its passkey: Altana's recoverFromPasskey
 * (discoverable passkey → wallet address from the passkey's userHandle →
 * admin key from the wallet's on-chain KeyStore). The same passkey prompt
 * also signs monera's sign-in challenge, so it is one confirmation.
 *
 * Altana's recovery needs the wallet's key on-chain, which happens with its
 * first transaction. For a wallet that hasn't transacted yet, the address
 * still comes from the passkey's userHandle and the server checks the
 * signature against the key it recorded when the wallet first signed in.
 * This never creates a wallet.
 */
export async function recoverPasskeyWallet(): Promise<StoredWallet> {
  const { WebAuthnP256, Signature, Bytes, Hex: OxHex } = await import("ox");
  const ch = await challenge();
  let captured: { assertion: Assertion; userHandle: Hex | null } | null = null;
  const getFn = async (o?: CredentialRequestOptions) => {
    const pk = o?.publicKey;
    if (!pk) throw new Error("Missing WebAuthn options");
    const res = await WebAuthnP256.sign({ publicKey: { ...pk, challenge: Bytes.fromHex(ch) } } as unknown as Parameters<typeof WebAuthnP256.sign>[0]);
    const raw = res.raw as PublicKeyCredential;
    const uh = (raw.response as AuthenticatorAssertionResponse).userHandle;
    captured = { assertion: { credentialId: res.id, challenge: ch, signature: Signature.toHex(res.signature), metadata: res.metadata }, userHandle: uh ? OxHex.fromBytes(new Uint8Array(uh)) : null };
    return raw;
  };
  const c = await client();
  let address: Address | null = null;
  let publicKey: Hex | undefined;
  try {
    const w = await c.recoverFromPasskey({ rpId: location.hostname, chainId: CELO_CHAIN_ID, webAuthn: { getFn: getFn as never } });
    address = w.address;
    publicKey = asWebauthn(w.signer.credential).publicKey;
  } catch (e) {
    const got = captured as { assertion: Assertion; userHandle: Hex | null } | null;
    if (!got) throw e; // the passkey prompt itself failed or was cancelled
    if (!got.userHandle || got.userHandle.length !== 42) throw new Error("This passkey wasn't created by monera, so it doesn't point to a wallet. No new wallet was created.");
    address = got.userHandle as Address; // not yet on-chain: the server resolves the key from its record
  }
  const got = captured as { assertion: Assertion; userHandle: Hex | null } | null;
  if (!got || !address) throw new Error("No passkey was selected.");
  const v = await postVerify({ address, ...(publicKey ? { publicKey } : {}), ...got.assertion });
  const stored: StoredWallet = { address, credential: { kind: "webauthn", id: got.assertion.credentialId, publicKey: (v.publicKey ?? publicKey)!, rpId: location.hostname } };
  saveWallet(stored);
  return stored;
}

/** Re-save a wallet the server already verified (e.g. this browser's storage was cleared while still signed in). */
export function restoreFromRecord(r: { address: Address; passkeyPublicKey: Hex; credentialId: string; rpId: string }): StoredWallet | null {
  if (r.rpId !== location.hostname) return null;
  const w: StoredWallet = { address: r.address, credential: { kind: "webauthn", id: r.credentialId, publicKey: r.passkeyPublicKey, rpId: r.rpId } };
  saveWallet(w);
  return w;
}

/*
 * Passkey prompts and user gestures. Browsers (Safari/iOS especially) only
 * show Face ID / the passkey sheet when navigator.credentials.get() starts
 * right after a tap. Wallet actions first prepare the transaction with the
 * Altana relay, which takes seconds, so the original tap has "expired" and
 * the browser refuses silently (NotAllowedError, no prompt). The SDK lets a
 * passkey signer use a custom WebAuthn getFn: when the last tap is too old we
 * hand the request to <PasskeyGate/>, which asks for one more tap and starts
 * the passkey request inside that tap.
 */
let lastGesture = 0;
if (typeof window !== "undefined") {
  const mark = () => (lastGesture = performance.now());
  window.addEventListener("pointerdown", mark, true);
  window.addEventListener("keydown", mark, true);
}
const GESTURE_WINDOW_MS = 800;

export interface PendingPasskey {
  run: () => void;
  cancel: () => void;
}
type GateListener = (p: PendingPasskey | null) => void;
const gateListeners = new Set<GateListener>();
export function onPasskeyGate(fn: GateListener): () => void {
  gateListeners.add(fn);
  return () => gateListeners.delete(fn);
}

/**
 * Latest moment (epoch ms) the current action may be signed, e.g. a Textile
 * confirmed rate's expiry. Past it, the passkey prompt is never opened, so a
 * late approval can't send a swap that will fail on-chain and still cost a fee.
 */
let signDeadline: number | null = null;
export class SignDeadlinePassedError extends Error {
  constructor() {
    super("sign_deadline_passed");
  }
}
export async function withSignDeadline<T>(deadlineMs: number, fn: () => Promise<T>): Promise<T> {
  signDeadline = deadlineMs;
  try {
    return await fn();
  } finally {
    signDeadline = null;
  }
}
const pastDeadline = () => signDeadline !== null && Date.now() > signDeadline;

function gatedGet(options?: CredentialRequestOptions): Promise<Credential | null> {
  if (pastDeadline()) return Promise.reject(new SignDeadlinePassedError());
  if (performance.now() - lastGesture < GESTURE_WINDOW_MS || gateListeners.size === 0) return navigator.credentials.get(options);
  return new Promise((resolve, reject) => {
    const done = () => gateListeners.forEach((l) => l(null));
    const pending: PendingPasskey = {
      // Called synchronously from the click handler, so the browser sees a fresh gesture.
      run: () => {
        done();
        if (pastDeadline()) return reject(new SignDeadlinePassedError());
        navigator.credentials.get(options).then(resolve, reject);
      },
      cancel: () => {
        done();
        reject(new DOMException("The approval was cancelled.", "NotAllowedError"));
      },
    };
    gateListeners.forEach((l) => l(pending));
  });
}

async function adminSigner(w: StoredWallet): Promise<PasskeySigner> {
  const m = await sdk();
  return m.signerFromPasskey(w.credential, { webAuthn: { getFn: gatedGet as never } });
}

/** Prove wallet ownership to monera's server with a passkey signature over a one-time challenge. */
export async function signIn(w: StoredWallet): Promise<void> {
  const { WebAuthnP256, Signature } = await import("ox");
  const ch = await challenge();
  const res = await WebAuthnP256.sign({ challenge: ch, credentialId: w.credential.id, rpId: location.hostname });
  await postVerify({ address: w.address, publicKey: w.credential.publicKey, credentialId: w.credential.id, challenge: ch, signature: Signature.toHex(res.signature), metadata: res.metadata });
  saveWallet(w);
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
export async function executeWithPasskey(w: StoredWallet, calls: { to: Address; data: Hex; value: string }[], feeToken: Address | readonly Address[]) {
  const c = await client();
  return c.execute({ wallet: { address: w.address }, signer: await adminSigner(w), calls: calls.map((x) => ({ to: x.to, data: x.data, value: BigInt(x.value) })), feeToken, chainId: CELO_CHAIN_ID });
}

export async function revokeSession(w: StoredWallet, sessionPublicKey: Hex, onStatus?: (s: string) => void) {
  const c = await client();
  return c.revokeSession({ wallet: { address: w.address }, signer: await adminSigner(w), session: sessionPublicKey, onStatus: (s) => onStatus?.(s) });
}

/** What a passkey-approved action will cost in network fees, from the Altana relay. Nothing is signed or sent. */
export async function quoteWithPasskey(w: StoredWallet, calls: { to: Address; data: Hex; value: string }[], feeToken: Address | readonly Address[]) {
  const c = await client();
  return c.quoteExecute({ wallet: { address: w.address }, signer: await adminSigner(w), calls: calls.map((x) => ({ to: x.to, data: x.data, value: BigInt(x.value) })), feeToken, chainId: CELO_CHAIN_ID });
}

/** Fee tokens the relay accepts on Celo right now. */
export async function relayFeeTokens(): Promise<{ address: Address; symbol: string; decimals: number; isNative: boolean }[]> {
  const m = await sdk();
  const r = await m.feeCurrencies({ network: m.CELO });
  return r.currencies.map((x) => ({ address: x.address as Address, symbol: x.symbol, decimals: x.decimals, isNative: x.isNative }));
}

/**
 * Textile's TakerControl proof, signed by the user's passkey as an ERC-1271
 * signature of their Altana wallet (the SDK's signOrderTypedData wrapping,
 * with the wallet's super-admin passkey). Proves wallet ownership to Textile;
 * it moves no money and authorises nothing on-chain.
 */
export async function signTakerControl(w: StoredWallet, ch: { taker: Address; chainId: number; nonce: Hex; issuedAt: number }) {
  if (ch.taker.toLowerCase() !== w.address.toLowerCase() || ch.chainId !== CELO_CHAIN_ID) throw new Error("This confirmation request isn't for your wallet on Celo.");
  const m = await sdk();
  const signature = await m.signOrderTypedData({ walletAddress: w.address, signer: await adminSigner(w) } as never, {
    domain: { name: "Textile Taker Control", version: "1", chainId: ch.chainId },
    types: { TakerControl: [{ name: "taker", type: "address" }, { name: "chainId", type: "uint256" }, { name: "nonce", type: "bytes32" }, { name: "issuedAt", type: "uint256" }] },
    primaryType: "TakerControl",
    message: { taker: w.address, chainId: BigInt(ch.chainId), nonce: ch.nonce, issuedAt: BigInt(ch.issuedAt) },
  });
  return { nonce: ch.nonce, issuedAt: ch.issuedAt, signature };
}

/** A harmless first transaction (USDT approve of 0 to Textile's exchange) that puts the wallet on-chain. */
export function walletSetupCall(): { to: Address; data: Hex; value: string } {
  // approve(0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3, 0) on USD₮
  return { to: "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e", data: "0x095ea7b3000000000000000000000000a9aa0a64769cbed4d3b1ceb4df01cde915c235b30000000000000000000000000000000000000000000000000000000000000000", value: "0" };
}

/** Test hook. */
export const __gatedGet = gatedGet;

/** monera's public ERC-8004 record. Stored onchain by the SDK with the createdWith=altana tag. */
export const MONERA_AGENT_RECORD = {
  name: "monera",
  description: "monera receives USDT on Celo and converts it into local stablecoins through Textile FX, within limits the wallet owner approves.",
  endpoint: "https://monera-ten.vercel.app",
};

/** Network fee for the registration, priced by the relay with the exact call the SDK sends. Nothing is signed. */
export async function quoteAgentIdentity(w: StoredWallet) {
  const m = await sdk();
  const file = m.agentIdentityFile(m.CELO, w.address, MONERA_AGENT_RECORD);
  const call = m.buildErc8004RegisterCall(CELO_CHAIN_ID, m.encodeErc8004AgentUri(file), [m.ALTANA_AGENT_TAG]);
  return quoteWithPasskey(w, [{ to: call.to, data: call.data!, value: (call.value ?? 0n).toString() }], "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e");
}

/**
 * Register this wallet's ERC-8004 identity, signed by the wallet's own
 * passkey. The SDK leaves a wallet that already owns an agent as it is
 * ("already-registered"), so this can't create a second identity.
 */
export async function registerAgentIdentity(w: StoredWallet) {
  const c = await client();
  return c.registerAgentIdentity({ wallet: { address: w.address }, signer: await adminSigner(w), identity: MONERA_AGENT_RECORD, feeToken: "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e", chainId: CELO_CHAIN_ID });
}
