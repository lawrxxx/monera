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

/** forno.celo.org refuses eth_getLogs ranges over 5,000 blocks ("max block range 5000"). */
export const LOG_CHUNK = 5_000n;

async function transferLogs(token: Address, to: Address, fromBlock: bigint, toBlock: bigint) {
  return publicClient().getLogs({ address: token, event: TRANSFER, args: { to }, fromBlock, toBlock });
}

/**
 * Incoming ERC-20 transfers to `to` in [fromBlock, toBlock], scanned in
 * 5,000-block chunks (the RPC's limit), a few chunks at a time. Throws if any
 * chunk fails, so the caller never advances its cursor past unread blocks.
 */
export function chunkRanges(fromBlock: bigint, toBlock: bigint, size = LOG_CHUNK): [bigint, bigint][] {
  const ranges: [bigint, bigint][] = [];
  for (let a = fromBlock; a <= toBlock; a += size) ranges.push([a, a + size - 1n > toBlock ? toBlock : a + size - 1n]);
  return ranges;
}

export async function incomingTransfers(token: Address, to: Address, fromBlock: bigint, toBlock: bigint): Promise<IncomingTransfer[]> {
  const ranges = chunkRanges(fromBlock, toBlock);
  const logs = [];
  for (let i = 0; i < ranges.length; i += 4) {
    const batch = await Promise.all(ranges.slice(i, i + 4).map(([a, b]) => transferLogs(token, to, a, b)));
    logs.push(...batch.flat());
  }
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
