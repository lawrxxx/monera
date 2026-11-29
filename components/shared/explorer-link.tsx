import { ArrowUpRight } from "lucide-react";
import { shortAddress } from "@/lib/utils";

export function TxLink({ hash, label }: { hash?: string | null; label?: string }) {
  if (!hash) return <span className="text-ink-muted">—</span>;
  return (
    <a href={`https://celoscan.io/tx/${hash}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-xs text-petrol underline decoration-petrol/25 underline-offset-2 hover:decoration-petrol">
      {label ?? shortAddress(hash, 8, 6)}
      <ArrowUpRight className="size-3" />
    </a>
  );
}

export function AddressLink({ address, label }: { address: string; label?: string }) {
  return (
    <a href={`https://celoscan.io/address/${address}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-xs text-petrol underline decoration-petrol/25 underline-offset-2 hover:decoration-petrol">
      {label ?? shortAddress(address)}
      <ArrowUpRight className="size-3" />
    </a>
  );
}
