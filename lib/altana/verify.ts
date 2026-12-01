import "server-only";
import { encodeFunctionData, erc20Abi, parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { getKeys } from "@altananetwork/sdk";
import { publicClient } from "@/lib/blockchain/client";
import { USDT_CELO } from "@/lib/config/chain";
import { AGENT_ALLOWED_TARGETS } from "./permissions";
import { onChainSpendLimit } from "./server";
import { evaluateRestrictions, type ChainRestrictions, type RestrictionReport } from "./restrictions";
import type { AgentSessionRecord } from "@/types/session";

export type { RestrictionReport } from "./restrictions";

/** The wallet contract's own permission view functions (Altana / Ithaca GuardedExecutor). Reads only. */
const GUARD_ABI = parseAbi([
  "function canExecute(bytes32 keyHash, address target, bytes data) view returns (bool)",
  "function canExecutePackedInfos(bytes32 keyHash) view returns (bytes32[])",
]);

const PROBE_SPENDER: Address = "0x000000000000000000000000000000000000dEaD";
const CNGN: Address = "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f";

/**
 * Ask the wallet contract itself what monera's session key may do. Every
 * check is an eth_call: nothing is signed, sent or broadcast, and no fee is
 * paid. The answers are the contract's, not monera's own rules.
 */
export async function readRestrictions(r: AgentSessionRecord): Promise<RestrictionReport> {
  const checkedAt = new Date().toISOString();
  if (!r.keyHash) return evaluateRestrictions({ readable: true, present: false }, r, checkedAt);
  const pc = publicClient() as PublicClient;
  try {
    const { keys, keyHashes } = await getKeys(pc as never, r.wallet);
    const idx = keyHashes.findIndex((h) => h.toLowerCase() === r.keyHash!.toLowerCase());
    if (idx < 0) return evaluateRestrictions({ readable: true, present: false }, r, checkedAt);
    const can = (target: Address, data: Hex) => pc.readContract({ address: r.wallet, abi: GUARD_ABI, functionName: "canExecute", args: [r.keyHash!, target, data] });
    const approveData = (spender: Address) => encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, 0n] });
    const [packed, limit, usdtApprove, cngnApprove, usdtTransfer] = await Promise.all([
      pc.readContract({ address: r.wallet, abi: GUARD_ABI, functionName: "canExecutePackedInfos", args: [r.keyHash] }),
      onChainSpendLimit(r.wallet, r.keyHash, r.spendPeriod),
      can(USDT_CELO, approveData(AGENT_ALLOWED_TARGETS[1]!.to)),
      can(CNGN, approveData(PROBE_SPENDER)),
      can(USDT_CELO, encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [PROBE_SPENDER, 1n] })),
    ]);
    const read: ChainRestrictions = {
      readable: true,
      present: true,
      expiry: keys[idx]?.expiry ?? null,
      superAdmin: Boolean(keys[idx]?.isSuperAdmin),
      packed: packed as readonly Hex[],
      spendLimit: limit,
      probes: { usdtApproveAllowed: usdtApprove, cngnApproveAllowed: cngnApprove, usdtTransferAllowed: usdtTransfer },
    };
    return evaluateRestrictions(read, r, checkedAt);
  } catch {
    return evaluateRestrictions({ readable: false, present: false }, r, checkedAt);
  }
}
