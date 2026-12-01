import type { Address, Hex } from "viem";
import { AGENT_ALLOWED_TARGETS } from "./permissions";
import type { AgentSessionRecord } from "@/types/session";

/** What the wallet contract reported, read with eth_call only. */
export interface ChainRestrictions {
  readable: boolean;
  present: boolean;
  expiry?: number | null;
  superAdmin?: boolean;
  /** canExecutePackedInfos: each entry is target (20 bytes) + 8 zero bytes + selector (4 bytes; 0x32323232 = any function). */
  packed?: readonly Hex[];
  spendLimit?: bigint | null;
  probes?: { usdtApproveAllowed: boolean; cngnApproveAllowed: boolean; usdtTransferAllowed: boolean };
}

export type CheckResult = "pass" | "fail" | "unknown";
export interface RestrictionCheck { id: string; label: string; result: CheckResult; detail: string }
export interface AllowedCall { to: Address; selector: Hex | "any"; requestedByMonera: boolean; label: string }

export interface RestrictionReport {
  checkedAt: string;
  /** "verified": every check passed. "warning": something differs. "revoked": key gone. "unreadable": network. */
  verdict: "verified" | "warning" | "revoked" | "unreadable";
  keyPresent: boolean | null;
  expiry: number | null;
  spendLimitAtomic: string | null;
  allowed: AllowedCall[];
  checks: RestrictionCheck[];
}

const ANY = "0x32323232";

export function decodePacked(packed: readonly Hex[]): { to: Address; selector: Hex | "any" }[] {
  return packed.map((p) => {
    const h = p.toLowerCase().replace(/^0x/, "").padStart(64, "0");
    const to = `0x${h.slice(0, 40)}` as Address;
    const sel = `0x${h.slice(56, 64)}` as Hex;
    return { to, selector: sel === ANY ? "any" : sel };
  });
}

const APPROVE = "0x095ea7b3";

/**
 * Turn the wallet contract's answers into pass/fail checks. Pure: tests feed
 * it fixtures. A check that couldn't be read is "unknown", never "pass".
 */
export function evaluateRestrictions(c: ChainRestrictions, r: Pick<AgentSessionRecord, "spendCapAtomic" | "expiry">, checkedAt: string): RestrictionReport {
  const base = { checkedAt, expiry: null, spendLimitAtomic: null, allowed: [] as AllowedCall[] };
  if (!c.readable) return { ...base, verdict: "unreadable", keyPresent: null, checks: [{ id: "read", label: "Read your wallet's rules", result: "unknown", detail: "We couldn't reach the Celo network. Nothing is assumed; try again." }] };
  if (!c.present) return { ...base, verdict: "revoked", keyPresent: false, checks: [{ id: "key", label: "monera's access key is gone from your wallet", result: "pass", detail: "Your wallet no longer holds monera's key, so monera can't act for you." }] };

  const allowed: AllowedCall[] = decodePacked(c.packed ?? []).map((a) => {
    const match = AGENT_ALLOWED_TARGETS.find((t) => t.to.toLowerCase() === a.to.toLowerCase() && (t.signature ? a.selector === APPROVE : a.selector === "any"));
    return { ...a, requestedByMonera: Boolean(match), label: match?.label ?? "Not requested by monera" };
  });
  const checks: RestrictionCheck[] = [];
  const p = c.probes;
  checks.push({ id: "not_admin", label: "monera's key can't manage your wallet", result: c.superAdmin === false ? "pass" : c.superAdmin ? "fail" : "unknown", detail: c.superAdmin ? "The key is an admin key. Stop automatic conversion." : "It's a limited session key, not an admin key." });
  checks.push({ id: "no_transfer", label: "monera can't send your USDT to anyone", result: p ? (p.usdtTransferAllowed ? "fail" : "pass") : "unknown", detail: p ? (p.usdtTransferAllowed ? "Your wallet would allow a USDT transfer by monera's key." : "Your wallet refuses a USDT transfer by monera's key.") : "Not checked." });
  checks.push({ id: "other_token", label: "monera can't touch other tokens", result: p ? (p.cngnApproveAllowed ? "fail" : "pass") : "unknown", detail: p ? (p.cngnApproveAllowed ? "Your wallet would allow monera to approve cNGN." : "Your wallet refuses a cNGN approval by monera's key.") : "Not checked." });
  checks.push({ id: "exchange_ok", label: "monera can prepare a USDT exchange", result: p ? (p.usdtApproveAllowed ? "pass" : "fail") : "unknown", detail: p ? (p.usdtApproveAllowed ? "USDT approval to Textile's exchange is allowed, as you approved." : "Your wallet refuses the approval monera needs, so conversions can't run.") : "Not checked." });
  const extra = allowed.filter((a) => !a.requestedByMonera);
  checks.push({ id: "allowlist", label: "Only the contracts you approved", result: extra.length ? "fail" : allowed.length ? "pass" : "unknown", detail: extra.length ? `Your wallet also allows ${extra.length === 1 ? "a contract" : `${extra.length} contracts`} monera didn't ask for: ${extra.map((e) => e.to).join(", ")}.` : `${allowed.length} allowed contract${allowed.length === 1 ? "" : "s"}, all requested by monera.` });
  const lim = c.spendLimit ?? null;
  checks.push({ id: "spend_cap", label: "Spending cap is set in your wallet", result: lim === null ? "unknown" : lim.toString() === r.spendCapAtomic ? "pass" : "fail", detail: lim === null ? "Couldn't read the cap." : lim.toString() === r.spendCapAtomic ? "The cap in your wallet matches what you approved." : `The cap in your wallet (${lim}) differs from what you approved (${r.spendCapAtomic}).` });
  const exp = c.expiry ?? null;
  checks.push({ id: "expiry", label: "Access expires on its own", result: exp && exp > 0 ? (exp <= r.expiry + 60 ? "pass" : "fail") : "fail", detail: exp && exp > 0 ? `Your wallet ends monera's access at ${new Date(exp * 1000).toISOString()}.` : "Your wallet shows no expiry for monera's key." });

  const verdict = checks.some((x) => x.result === "fail") ? "warning" : checks.some((x) => x.result === "unknown") ? "warning" : "verified";
  return { checkedAt, verdict, keyPresent: true, expiry: exp, spendLimitAtomic: lim?.toString() ?? null, allowed, checks };
}
