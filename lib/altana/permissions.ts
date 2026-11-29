import type { Address } from "viem";
import { TEXTILE_CELO, USDT_CELO } from "@/lib/config/chain";
import type { SerializedPermissions } from "@/types/session";

/**
 * The exact on-chain scope a monera agent session gets. Enforced by the
 * Altana account contract at validation time:
 *  - USD₮.approve(...) — so it can approve the Textile reactor/executor
 *  - Textile LimitOrderReactor — any function (execute / executeBatch)
 *  - Textile VaultOrderExecutor — fills from an Operator Vault name it as spender
 *  - a spend cap on USD₮ per period (relay fees are also paid from this cap)
 *
 * Note: an Altana call permission matches target (and optionally selector),
 * not arguments. It does NOT restrict who `approve` names as spender; monera's
 * server checks that separately (lib/agent/validate.ts) before signing.
 */
export const AGENT_ALLOWED_TARGETS: readonly { to: Address; signature?: string; label: string }[] = [
  { to: USDT_CELO, signature: "approve(address,uint256)", label: "USD₮ — approve only" },
  { to: TEXTILE_CELO.limitOrderReactor, label: "Textile LimitOrderReactor (settlement)" },
  { to: TEXTILE_CELO.vaultOrderExecutor, label: "Textile VaultOrderExecutor (vault fills)" },
];

/** Spenders the agent may approve USD₮ to. */
export const ALLOWED_APPROVAL_SPENDERS: readonly Address[] = [TEXTILE_CELO.limitOrderReactor, TEXTILE_CELO.vaultOrderExecutor];

export type SpendPeriod = SerializedPermissions["spend"][number]["period"];

export function buildPermissions(capAtomic: bigint, period: SpendPeriod): SerializedPermissions {
  if (capAtomic <= 0n) throw new Error("Spend cap must be positive (relay fees are paid from it)");
  return {
    calls: AGENT_ALLOWED_TARGETS.map(({ to, signature }) => (signature ? { to, signature } : { to })),
    spend: [{ token: USDT_CELO, limit: capAtomic.toString(), period }],
  };
}

export function isAllowedTarget(perms: SerializedPermissions, to: Address, selector: string | undefined): boolean {
  const t = to.toLowerCase();
  return perms.calls.some((c) => {
    if (!("to" in c) || c.to.toLowerCase() !== t) return false;
    if (!c.signature) return true;
    return selector !== undefined && signatureSelector(c.signature) === selector.toLowerCase();
  });
}

// Selectors for the signatures we grant; computed once, verified in tests.
const KNOWN: Record<string, string> = { "approve(address,uint256)": "0x095ea7b3" };
function signatureSelector(sig: string): string | undefined {
  return KNOWN[sig];
}
