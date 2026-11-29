import "server-only";
import { createPublicClient, erc20Abi, http, parseAbiItem, type Address, type Hex, type PublicClient } from "viem";
import { celo } from "viem/chains";
import { CELO_RPC_URL } from "@/lib/config/chain";

let pc: PublicClient | null = null;
export function publicClient(): PublicClient {
  pc ??= createPublicClient({ chain: celo, transport: http(CELO_RPC_URL, { timeout: 20_000, retryCount: 2 }) }) as PublicClient;
  return pc;
}

export async function erc20Decimals(token: Address): Promise<number> {
  return publicClient().readContract({ address: token, abi: erc20Abi, functionName: "decimals" });
}
export async function erc20Balance(token: Address, owner: Address): Promise<bigint> {
  return publicClient().readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [owner] });
}
export async function erc20Allowance(token: Address, owner: Address, spender: Address): Promise<bigint> {
  return publicClient().readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [owner, spender] });
}

const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");

export interface IncomingTransfer {
  hash: Hex;
  logIndex: number;
  from: Address;
  value: bigint;
  blockNumber: bigint;
}

/**
 * Incoming ERC-20 transfers to `to` since `fromBlock`. Bounded to a window
 * public RPCs serve; the caller persists the cursor so nothing is double-counted.
 */
export async function incomingTransfers(token: Address, to: Address, fromBlock: bigint, toBlock: bigint): Promise<IncomingTransfer[]> {
  const logs = await publicClient().getLogs({ address: token, event: TRANSFER, args: { to }, fromBlock, toBlock });
  return logs.map((l) => ({
    hash: l.transactionHash as Hex,
    logIndex: Number(l.logIndex),
    from: l.args.from as Address,
    value: l.args.value as bigint,
    blockNumber: l.blockNumber as bigint,
  }));
}

/** Confirmed only when the receipt says success. Pending is never treated as success. */
export async function receiptStatus(hash: Hex): Promise<"confirmed" | "failed" | "pending"> {
  try {
    const r = await publicClient().getTransactionReceipt({ hash });
    return r.status === "success" ? "confirmed" : "failed";
  } catch {
    return "pending";
  }
}

export async function hasCode(address: Address): Promise<boolean> {
  const code = await publicClient().getCode({ address });
  return Boolean(code && code !== "0x");
}
