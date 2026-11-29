import { decodeFunctionData, erc20Abi, getAddress, type Address, type Hex } from "viem";
import { ALLOWED_APPROVAL_SPENDERS, isAllowedTarget } from "@/lib/altana/permissions";
import { TEXTILE_CELO, CELO_CHAIN_ID } from "@/lib/config/chain";
import type { SerializedPermissions } from "@/types/session";

export interface TxCheck {
  ok: boolean;
  reason: string;
}

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const SETTLEMENT_TARGETS: readonly Address[] = [TEXTILE_CELO.limitOrderReactor, TEXTILE_CELO.vaultOrderExecutor];

/**
 * Check Textile's prepared approval before the agent signs it. Altana's call
 * allowlist matches target + selector but not arguments, so the spender and
 * amount are checked here.
 */
export function checkApproval(args: {
  tx: { to: string; data: string; value: string; chainId: number };
  sellToken: Address;
  expectedSpender: Address;
  requestedAtomic: bigint;
  takerPaysAtomic: bigint;
  perms: SerializedPermissions;
}): TxCheck & { amount?: bigint; spender?: Address } {
  const { tx } = args;
  if (tx.chainId !== CELO_CHAIN_ID) return { ok: false, reason: `approval is for chain ${tx.chainId}, not Celo` };
  if (!eq(tx.to, args.sellToken)) return { ok: false, reason: "approval targets a contract other than the sell token" };
  if (BigInt(tx.value || "0") !== 0n) return { ok: false, reason: "approval carries native value" };
  let decoded;
  try {
    decoded = decodeFunctionData({ abi: erc20Abi, data: tx.data as Hex });
  } catch {
    return { ok: false, reason: "approval calldata is not an ERC-20 call" };
  }
  if (decoded.functionName !== "approve") return { ok: false, reason: `approval calldata is ${decoded.functionName}, not approve` };
  const [spender, amount] = decoded.args as [Address, bigint];
  if (!ALLOWED_APPROVAL_SPENDERS.some((s) => eq(s, spender))) return { ok: false, reason: `approval spender ${spender} is not a Textile settlement contract` };
  if (!eq(spender, args.expectedSpender)) return { ok: false, reason: "approval spender differs from the quote's spender" };
  if (amount < args.takerPaysAtomic) return { ok: false, reason: "approval amount is below what the swap needs" };
  if (amount > args.requestedAtomic) return { ok: false, reason: "approval amount is larger than the requested conversion" };
  if (!isAllowedTarget(args.perms, getAddress(tx.to), tx.data.slice(0, 10))) return { ok: false, reason: "approval is outside the session's allowlist" };
  return { ok: true, reason: "approval checked", amount, spender };
}

export function checkSwap(args: { tx: { to: string; data: string; value: string; chainId: number }; quoteReactor: Address; quoteSpender?: Address; perms: SerializedPermissions }): TxCheck {
  const { tx } = args;
  if (tx.chainId !== CELO_CHAIN_ID) return { ok: false, reason: `swap is for chain ${tx.chainId}, not Celo` };
  if (BigInt(tx.value || "0") !== 0n) return { ok: false, reason: "swap carries native value; Textile swaps never do" };
  if (!SETTLEMENT_TARGETS.some((s) => eq(s, tx.to))) return { ok: false, reason: `swap target ${tx.to} is not a Textile settlement contract on Celo` };
  const expected = [args.quoteReactor, args.quoteSpender].filter(Boolean) as Address[];
  if (!expected.some((e) => eq(e, tx.to))) return { ok: false, reason: "swap target differs from the quote's reactor/spender" };
  if (!eq(args.quoteReactor, TEXTILE_CELO.limitOrderReactor)) return { ok: false, reason: "quote names a reactor that is not Textile's Celo LimitOrderReactor" };
  if (!isAllowedTarget(args.perms, getAddress(tx.to), tx.data.slice(0, 10))) return { ok: false, reason: "swap is outside the session's allowlist" };
  return { ok: true, reason: "swap checked" };
}

export function buildApprovalReset(token: Address, spender: Address): { to: Address; data: Hex; value: bigint } {
  // USD₮-style tokens refuse approve(nonzero -> nonzero); reset to zero first (Textile docs, "Executing it").
  const data = ("0x095ea7b3" + spender.slice(2).toLowerCase().padStart(64, "0") + "0".repeat(64)) as Hex;
  return { to: token, data, value: 0n };
}
