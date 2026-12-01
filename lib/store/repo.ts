import "server-only";
import { randomUUID } from "node:crypto";
import type { Address } from "viem";
import { kv } from "./kv";
import type { ReceivingPreferences, WalletRecord } from "@/types/wallet";
import type { AgentSessionRecord } from "@/types/session";
import type { ConversionTask, TransactionRecord } from "@/types/transaction";
import type { ActivityEvent, AuditEvent } from "@/types/agent";
import { DEFAULT_CORRIDOR_ID } from "@/lib/corridors/registry";

/**
 * Typed repositories over the KV store. Keys are namespaced by wallet
 * (lower-cased). Nothing secret is written here: no admin keys (they live in
 * the user's passkey), no session keys (derived on demand from a server
 * secret), no Textile API key.
 */
const w = (a: string) => a.toLowerCase();
const now = () => new Date().toISOString();
export const newId = (prefix: string) => `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 20)}`;

export const wallets = {
  get: (a: Address) => kv().get<WalletRecord>(`wallet:${w(a)}`),
  put: async (r: WalletRecord) => {
    await kv().set(`wallet:${w(r.address)}`, r);
    await kv().sadd("wallets", w(r.address));
  },
  all: () => kv().smembers("wallets"),
};

export function defaultPreferences(wallet: Address): ReceivingPreferences {
  return {
    wallet,
    corridorId: DEFAULT_CORRIDOR_ID,
    rateFloor: "",
    autoConvert: true,
    minConvertAmount: "1",
    maxConvertAmount: "100",
    allowPartial: true,
    keepAmount: "0",
    notifyEmail: false,
    updatedAt: now(),
  };
}

export const preferences = {
  /** The saved preferences, or null when this wallet has never saved any (or the store lost them). */
  find: (a: Address) => kv().get<ReceivingPreferences>(`prefs:${w(a)}`),
  get: async (a: Address) => (await kv().get<ReceivingPreferences>(`prefs:${w(a)}`)) ?? defaultPreferences(a),
  put: (p: ReceivingPreferences) => kv().set(`prefs:${w(p.wallet)}`, { ...p, updatedAt: now() }),
};

export const sessions = {
  get: (id: string) => kv().get<AgentSessionRecord>(`session:${id}`),
  put: async (s: AgentSessionRecord) => {
    await kv().set(`session:${s.id}`, s);
  },
  /** The wallet's current session id (latest granted or pending). */
  currentId: (a: Address) => kv().get<string>(`session-current:${w(a)}`),
  setCurrent: (a: Address, id: string) => kv().set(`session-current:${w(a)}`, id),
  current: async (a: Address) => {
    const id = await sessions.currentId(a);
    return id ? sessions.get(id) : null;
  },
  history: (a: Address) => kv().lrange<string>(`session-history:${w(a)}`, 0, 50),
  pushHistory: (a: Address, id: string) => kv().lpush(`session-history:${w(a)}`, id, 100),
};

export const tasks = {
  get: (id: string) => kv().get<ConversionTask>(`task:${id}`),
  put: async (t: ConversionTask) => {
    const isNew = !(await kv().get(`task:${t.id}`));
    await kv().set(`task:${t.id}`, { ...t, updatedAt: now() });
    if (isNew) await kv().lpush(`tasks:${w(t.wallet)}`, t.id, 300);
  },
  list: async (a: Address, n = 50) => {
    const ids = await kv().lrange<string>(`tasks:${w(a)}`, 0, n - 1);
    const out = await Promise.all(ids.map((id) => tasks.get(id)));
    return out.filter((t): t is ConversionTask => Boolean(t));
  },
};

export const transactions = {
  put: async (t: TransactionRecord) => {
    const isNew = !(await kv().get(`tx:${t.id}`));
    await kv().set(`tx:${t.id}`, { ...t, updatedAt: now() });
    if (isNew) await kv().lpush(`txs:${w(t.wallet)}`, t.id, 500);
  },
  get: (id: string) => kv().get<TransactionRecord>(`tx:${id}`),
  list: async (a: Address, n = 50) => {
    const ids = await kv().lrange<string>(`txs:${w(a)}`, 0, n - 1);
    const out = await Promise.all(ids.map((id) => transactions.get(id)));
    return out.filter((t): t is TransactionRecord => Boolean(t)).sort((x, y) => (y.createdAt > x.createdAt ? 1 : y.createdAt < x.createdAt ? -1 : 0));
  },
  /** Dedupe key for incoming transfers (txHash:logIndex). */
  seen: (a: Address, key: string) => kv().setNX(`seen:${w(a)}:${key}`, 1, 60 * 60 * 24 * 90),
};

export const activity = {
  log: async (e: Omit<ActivityEvent, "id" | "at"> & { at?: string }) => {
    const ev: ActivityEvent = { id: newId("ev"), at: e.at ?? now(), ...e };
    await kv().lpush(`activity:${w(e.wallet)}`, ev, 500);
    return ev;
  },
  /** Newest first by when it happened (history rebuilt from the chain carries its block time). */
  list: async (a: Address, n = 100) => (await kv().lrange<ActivityEvent>(`activity:${w(a)}`, 0, 499)).sort((x, y) => (y.at > x.at ? 1 : y.at < x.at ? -1 : 0)).slice(0, n),
};

export const audit = {
  log: (e: Omit<AuditEvent, "id" | "at">) =>
    kv().lpush(`audit:${w(e.wallet)}`, { id: newId("au"), at: now(), ...e } satisfies AuditEvent, 1000),
  list: (a: Address, n = 100) => kv().lrange<AuditEvent>(`audit:${w(a)}`, 0, n - 1),
};

export interface X402PaymentRecord {
  id: string;
  wallet: Address;
  sessionId: string;
  url: string;
  amountAtomic: string;
  token: Address;
  payTo: Address;
  settlementTx?: string;
  settlement: "confirmed" | "pending" | "failed" | "refused";
  reason?: string;
  simulated: boolean;
  at: string;
}

export const x402Payments = {
  log: (p: X402PaymentRecord) => kv().lpush(`x402:${w(p.wallet)}`, p, 300),
  list: (a: Address, n = 50) => kv().lrange<X402PaymentRecord>(`x402:${w(a)}`, 0, n - 1),
};

/** Per-wallet, per-token scan cursors: `fwd` = highest block scanned, `back` = lowest block backfilled. */
export const cursors = {
  get: (a: Address, token: string, dir: "fwd" | "back") => kv().get<string>(`cursor:${dir}:${w(a)}:${token.toLowerCase()}`),
  set: (a: Address, token: string, dir: "fwd" | "back", block: bigint) => kv().set(`cursor:${dir}:${w(a)}:${token.toLowerCase()}`, block.toString()),
};

/** Short-lived lock so two agent runs never act on one wallet at once. */
export async function withWalletLock<T>(a: Address, ttlSeconds: number, fn: () => Promise<T>): Promise<T | "locked"> {
  const key = `lock:${w(a)}`;
  const token = randomUUID();
  if (!(await kv().setNX(key, token, ttlSeconds))) return "locked";
  try {
    return await fn();
  } finally {
    if ((await kv().get<string>(key)) === token) await kv().del(key);
  }
}
