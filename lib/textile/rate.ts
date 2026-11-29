/**
 * Pure rate maths. Rates are always computed from the atomic amounts Textile
 * returned, never invented or cached as constants.
 */
export function atomicToNumber(atomic: string | bigint, decimals: number): number {
  const v = typeof atomic === "bigint" ? atomic : BigInt(atomic);
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  const frac = v % base;
  return Number(whole) + Number(frac) / Number(base);
}

/** Local units received per 1 unit of the sell token, using what actually leaves the wallet (takerPays). */
export function effectiveRate(args: { takerPays: string; buyAmount: string; sellDecimals: number; buyDecimals: number }): number {
  const sell = atomicToNumber(args.takerPays, args.sellDecimals);
  if (sell <= 0) return 0;
  return atomicToNumber(args.buyAmount, args.buyDecimals) / sell;
}

export function toAtomic(decimal: string, decimals: number): bigint {
  const s = decimal.trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error(`Not a positive decimal: ${decimal}`);
  const [w, f = ""] = s.split(".");
  if (f.length > decimals) throw new Error(`Too many decimal places for a ${decimals}-decimal token`);
  return BigInt(w!) * 10n ** BigInt(decimals) + BigInt(f.padEnd(decimals, "0") || "0");
}

export function formatAtomic(atomic: string | bigint, decimals: number, maxFraction = 2): string {
  const n = atomicToNumber(atomic, decimals);
  return n.toLocaleString("en-US", { maximumFractionDigits: maxFraction, minimumFractionDigits: 0 });
}
