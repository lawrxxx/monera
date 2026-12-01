import "server-only";
import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import type { Address } from "viem";
import { sign } from "@/lib/security/auth";
import { preferences, sessions } from "@/lib/store/repo";
import { prefsSchema } from "@/lib/validation/prefs";
import { localSessionSchema, restoreSessionRecord } from "@/lib/agent/restore";
import type { AgentSessionRecord } from "@/types/session";
import type { ReceivingPreferences } from "@/types/wallet";

/**
 * Why this exists: on Vercel without Redis, each serverless instance has its
 * own /tmp store. A request can land on an instance that never saw the user's
 * settings or automatic-conversion record, and then the agent refuses to run
 * (or the page shows a status the server can't act on).
 *
 * The fix keeps the two small records the agent needs in an httpOnly cookie
 * signed with the server secret, so every request carries them and any
 * instance can rebuild its state, inside that same request:
 *  - p: the user's saved conversion settings (written only by the server when the user saves them);
 *  - s: the public half of the automatic-conversion permission (no secret; the key also needs
 *    AGENT_MASTER_SECRET). It is accepted only after it is verified on Celo (restoreSessionRecord).
 * The browser can't forge or edit it. The KV copy always wins when it exists.
 */
const COOKIE = "monera_state";
const MAX_AGE_S = 60 * 60 * 24 * 90;

type Prefs = ReturnType<typeof prefsSchema.parse>;
type LocalSession = ReturnType<typeof localSessionSchema.parse>;
interface State { v: 1; w: string; p?: Prefs; s?: LocalSession | null }

function encode(st: State): string {
  const body = Buffer.from(JSON.stringify(st)).toString("base64url");
  return `${body}.${sign(`state.${body}`)}`;
}

export function decodeState(raw: string | undefined, wallet: Address): State | null {
  if (!raw) return null;
  const i = raw.lastIndexOf(".");
  if (i < 0) return null;
  const body = raw.slice(0, i), mac = raw.slice(i + 1);
  const want = sign(`state.${body}`);
  if (mac.length !== want.length || !timingSafeEqual(Buffer.from(mac), Buffer.from(want))) return null;
  try {
    const st = JSON.parse(Buffer.from(body, "base64url").toString()) as State;
    return st.v === 1 && st.w === wallet.toLowerCase() ? st : null;
  } catch {
    return null;
  }
}

async function read(wallet: Address): Promise<State> {
  let raw: string | undefined;
  try {
    raw = (await cookies()).get(COOKIE)?.value;
  } catch {
    raw = undefined; // outside a request (scripts, tests)
  }
  return decodeState(raw, wallet) ?? { v: 1, w: wallet.toLowerCase() };
}

async function write(st: State) {
  try {
    (await cookies()).set(COOKIE, encode(st), { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/", maxAge: MAX_AGE_S });
  } catch {
    /* not in a route handler (read-only cookies): nothing to update */
  }
}

/** Record the user's saved settings. Call wherever the server stores them. */
export async function rememberPrefs(wallet: Address, p: ReceivingPreferences) {
  const parsed = prefsSchema.safeParse(p);
  if (!parsed.success) return;
  await write({ ...(await read(wallet)), p: parsed.data });
}

/** Record (or clear, with null) the automatic-conversion permission's public record. */
export async function rememberSession(wallet: Address, r: AgentSessionRecord | null) {
  const s = r && r.status === "active" ? { id: r.id, keyNonce: r.keyNonce, spendCapAtomic: r.spendCapAtomic, spendPeriod: r.spendPeriod, expiry: r.expiry, x402BudgetAtomic: r.x402BudgetAtomic, x402SpentAtomic: r.x402SpentAtomic, grantTxHash: r.grantTxHash, createdAt: r.createdAt, paused: r.paused } : null;
  await write({ ...(await read(wallet)), s: s ? localSessionSchema.parse(s) : null });
}

/** Rebuild what this instance is missing. KV wins when it has a record. */
export async function hydrateFromStateCookie(wallet: Address) {
  const st = await read(wallet);
  if (st.p && !(await preferences.find(wallet))) await preferences.put({ wallet, ...st.p, updatedAt: new Date().toISOString() });
  if (st.s) {
    const cur = await sessions.current(wallet);
    if (!cur || (cur.status !== "active" && cur.id !== st.s.id)) {
      const out = await restoreSessionRecord(wallet, st.s);
      // The chain says it's gone, expired or different: stop carrying it.
      if (!out.ok && out.code) await write({ ...st, s: null });
    }
  }
}
