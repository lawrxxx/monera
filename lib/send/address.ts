import { getAddress, isAddress } from "viem";
import type { Address } from "viem";
import { NOT_A_WALLET } from "./tokens";

export type RecipientCheck =
  | { ok: true; address: Address }
  | { ok: false; code: "empty" | "invalid" | "checksum" | "unsupported_network" | "self" | "zero" | "contract"; message: string };

const INVALID = "Please check this wallet address. It should start with 0x followed by 40 letters and numbers.";

/** Checks a pasted recipient address before anything is sent. Pure: runs in the browser and on the server. */
export function checkRecipient(input: string, self?: string): RecipientCheck {
  const raw = input.trim();
  if (!raw) return { ok: false, code: "empty", message: "Enter the recipient's wallet address." };
  // Addresses from other networks: refuse with a plain explanation instead of "invalid".
  if (/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(raw)) return { ok: false, code: "unsupported_network", message: "This looks like a TRON address. This network is not supported by monera. monera sends on the Celo network only." };
  if (/^([13][a-km-zA-HJ-NP-Z1-9]{25,33}|bc1[a-z0-9]{25,62})$/.test(raw)) return { ok: false, code: "unsupported_network", message: "This looks like a Bitcoin address. This network is not supported by monera. monera sends on the Celo network only." };
  if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(raw)) return { ok: false, code: "unsupported_network", message: "This looks like a Solana address. This network is not supported by monera. monera sends on the Celo network only." };
  if (/\.(eth|celo|sol|tron)$/i.test(raw)) return { ok: false, code: "invalid", message: "Wallet names aren't supported yet. Paste the full wallet address that starts with 0x." };
  if (!/^0x[0-9a-fA-F]{40}$/.test(raw)) return { ok: false, code: "invalid", message: INVALID };
  // Mixed case carries a checksum; a typo usually breaks it.
  if (raw !== raw.toLowerCase() && raw.slice(2) !== raw.slice(2).toUpperCase() && !isAddress(raw, { strict: true }))
    return { ok: false, code: "checksum", message: "Please check this wallet address. One or more characters look wrong (it failed its built-in typo check)." };
  const address = getAddress(raw.toLowerCase());
  if (/^0x0{40}$/i.test(address)) return { ok: false, code: "zero", message: INVALID };
  if (self && address.toLowerCase() === self.toLowerCase()) return { ok: false, code: "self", message: "This is your own monera wallet. Enter the address of the person you want to send money to." };
  if (NOT_A_WALLET.some((a) => a.toLowerCase() === address.toLowerCase()))
    return { ok: false, code: "contract", message: "This is a token or exchange contract, not a person's wallet. Money sent here would most likely be lost." };
  return { ok: true, address };
}

/** Decimal string → base units, refusing more decimals than the token has. */
export function parseAmount(input: string, decimals: number): bigint | null {
  const s = input.trim();
  const m = /^(\d{1,15})(?:\.(\d+))?$/.exec(s);
  if (!m) return null;
  const frac = m[2] ?? "";
  if (frac.length > decimals) return null;
  return BigInt(m[1]!) * 10n ** BigInt(decimals) + BigInt((frac + "0".repeat(decimals)).slice(0, decimals) || "0");
}

export function formatAmount(atomic: bigint, decimals: number, maxFraction = 6): string {
  const base = 10n ** BigInt(decimals);
  const whole = atomic / base;
  let frac = (atomic % base).toString().padStart(decimals, "0").slice(0, Math.min(decimals, maxFraction)).replace(/0+$/, "");
  if (!frac && atomic > 0n && whole === 0n) frac = "";
  return `${whole.toLocaleString("en-US")}${frac ? `.${frac}` : ""}`;
}
