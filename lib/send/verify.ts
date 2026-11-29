import { decodeEventLog, erc20Abi, type Address, type TransactionReceipt } from "viem";

/** Did this receipt succeed AND move exactly `amount` of `token` from `from` to `to`? Anything else is not a completed transfer. */
export function transferInReceipt(receipt: Pick<TransactionReceipt, "status" | "logs">, token: Address, from: Address, to: Address, amount: bigint): "confirmed" | "reverted" | "missing" {
  if (receipt.status !== "success") return "reverted";
  const found = receipt.logs.some((l) => {
    if (l.address.toLowerCase() !== token.toLowerCase()) return false;
    try {
      const ev = decodeEventLog({ abi: erc20Abi, data: l.data, topics: l.topics });
      return ev.eventName === "Transfer" && ev.args.from.toLowerCase() === from.toLowerCase() && ev.args.to.toLowerCase() === to.toLowerCase() && ev.args.value === amount;
    } catch {
      return false;
    }
  });
  return found ? "confirmed" : "missing";
}
