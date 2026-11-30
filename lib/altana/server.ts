import "server-only";
import { hkdfSync } from "node:crypto";
import {
  createClient,
  CELO,
  deserializeSession,
  signerFromPrivateKey,
  accountHasKey,
  getKeys,
  startOfSpendPeriod,
  type Client,
  type Session,
  type SerializedSession,
} from "@altananetwork/sdk";
import { privateKeyToAccount } from "viem/accounts";
import { bytesToHex, type Address, type Hex, type PublicClient } from "viem";
import { publicClient } from "@/lib/blockchain/client";
import { USDT_CELO } from "@/lib/config/chain";
import type { AgentSessionRecord } from "@/types/session";
import { APP_CODES } from "@/lib/celo/attribution";

let client: Client | null = null;
/** Server-side Altana client: Celo only, monera attribution, no automatic ERC-8004 registration. */
export function altana(): Client {
  client ??= createClient({ chains: [CELO], appCode: [...APP_CODES], agentIdentity: false });
  return client;
}

const SECP256K1_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

function masterSecret(): Buffer {
  const s = process.env.AGENT_MASTER_SECRET;
  if (!s || s.length < 32) throw new Error("AGENT_MASTER_SECRET is not set (min 32 chars). See .env.example.");
  return Buffer.from(s, "utf8");
}

/**
 * The agent's session key for one wallet + one grant. Derived on demand with
 * HKDF-SHA256 from a server secret, so no session private key is ever stored
 * in the database or sent to the browser. A new grant uses a new nonce, so a
 * revoked key is never reused (Altana revocation is monotonic).
 */
export function deriveSessionPrivateKey(wallet: Address, nonce: string): Hex {
  for (let i = 0; i < 8; i++) {
    const okm = hkdfSync("sha256", masterSecret(), Buffer.from(wallet.toLowerCase()), Buffer.from(`monera-session-v1:${nonce}:${i}`), 32);
    const k = BigInt(bytesToHex(new Uint8Array(okm)));
    if (k > 0n && k < SECP256K1_N) return bytesToHex(new Uint8Array(okm));
  }
  throw new Error("could not derive a valid session key");
}

export function sessionIdentity(wallet: Address, nonce: string): { address: Address; publicKey: Hex } {
  const pk = deriveSessionPrivateKey(wallet, nonce);
  const signer = signerFromPrivateKey(pk);
  return { address: privateKeyToAccount(pk).address, publicKey: signer.publicKey };
}

export function serializedFromRecord(r: AgentSessionRecord): SerializedSession {
  return {
    walletAddress: r.wallet,
    publicKey: r.sessionPublicKey,
    permissions: {
      calls: r.permissions.calls,
      spend: r.permissions.spend.map((s) => ({ token: s.token, limit: s.limit, period: s.period })),
    },
    expiry: r.expiry,
  };
}

/** Rebuild the live Session for the agent. Throws if the derived key does not match the stored public key. */
export function liveSession(r: AgentSessionRecord): Session {
  const signer = signerFromPrivateKey(deriveSessionPrivateKey(r.wallet, r.keyNonce));
  return deserializeSession(serializedFromRecord(r), signer);
}

export interface OnChainSessionState {
  present: boolean;
  expiry: number | null;
  readable: boolean;
}

/** Ask the wallet's account contract whether it still holds this key. The source of truth for "active" and "revoked". */
export async function sessionOnChain(r: AgentSessionRecord): Promise<OnChainSessionState> {
  if (!r.keyHash) return { present: false, expiry: null, readable: true };
  const pc = publicClient() as PublicClient;
  try {
    const present = await accountHasKey(pc, r.wallet, r.keyHash);
    if (!present) return { present: false, expiry: null, readable: true };
    const { keys, keyHashes } = await getKeys(pc, r.wallet);
    const idx = keyHashes.findIndex((h) => h.toLowerCase() === r.keyHash!.toLowerCase());
    return { present: true, expiry: idx >= 0 ? (keys[idx]?.expiry ?? null) : null, readable: true };
  } catch {
    return { present: false, expiry: null, readable: false };
  }
}

export const SPEND_INFOS_ABI = [
  {
    type: "function",
    name: "spendInfos",
    stateMutability: "view",
    inputs: [{ name: "keyHash", type: "bytes32" }],
    outputs: [
      {
        name: "results",
        type: "tuple[]",
        components: [
          { name: "token", type: "address" },
          { name: "period", type: "uint8" },
          { name: "limit", type: "uint256" },
          { name: "spent", type: "uint256" },
          { name: "lastUpdated", type: "uint256" },
          { name: "currentSpent", type: "uint256" },
          { name: "current", type: "uint256" },
        ],
      },
    ],
  },
] as const;

const PERIOD_INDEX = { minute: 0, hour: 1, day: 2, week: 3, month: 4, year: 5 } as const;

/**
 * Remaining on-chain spend authority for USD₮, read from the account's own
 * GuardedExecutor state (spendInfos). Covers spending through execute
 * (swaps, approvals' fees). It does not see x402 payments, which are signed
 * rather than executed: those are tracked against the separate x402 budget.
 */
export async function remainingAuthority(r: AgentSessionRecord): Promise<{ limit: bigint; spent: bigint; remaining: bigint; readable: boolean }> {
  const limit = BigInt(r.spendCapAtomic);
  if (!r.keyHash) return { limit, spent: 0n, remaining: limit, readable: false };
  try {
    const infos = await publicClient().readContract({ address: r.wallet, abi: SPEND_INFOS_ABI, functionName: "spendInfos", args: [r.keyHash] });
    const nowS = Math.floor(Date.now() / 1000);
    const info = infos.find((i) => i.token.toLowerCase() === USDT_CELO.toLowerCase() && Number(i.period) === PERIOD_INDEX[r.spendPeriod]);
    let spent = 0n;
    if (info && Number(info.current) === startOfSpendPeriod(nowS, r.spendPeriod)) spent = info.currentSpent;
    return { limit, spent, remaining: limit > spent ? limit - spent : 0n, readable: true };
  } catch {
    return { limit, spent: 0n, remaining: 0n, readable: false };
  }
}

/** The on-chain spend limit the account recorded for this key on USD₮, or null when there is none / unreadable. */
export async function onChainSpendLimit(wallet: Address, keyHash: Hex, period: AgentSessionRecord["spendPeriod"]): Promise<bigint | null> {
  try {
    const infos = await publicClient().readContract({ address: wallet, abi: SPEND_INFOS_ABI, functionName: "spendInfos", args: [keyHash] });
    const info = infos.find((i) => i.token.toLowerCase() === USDT_CELO.toLowerCase() && Number(i.period) === PERIOD_INDEX[period]);
    return info ? info.limit : null;
  } catch {
    return null;
  }
}

export { USDT_CELO as FEE_TOKEN };
