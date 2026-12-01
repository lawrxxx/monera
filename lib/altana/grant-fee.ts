/**
 * Read Altana's grant quote correctly. Each amount carries its own token and
 * decimals: the one-time KeyStore registration is native CELO (18 decimals,
 * `line.value`), the relay's network fee is in its fee token (USD₮: 6). Mixing
 * them up is what turned ~9.27 CELO into "9,273,270,640,403.64 USDT".
 */
export interface GrantQuoteLike {
  lines: { fee?: bigint | string; feeToken: string; value: bigint | string; reason?: string; deferred?: true }[];
  balances: { token: string; symbol: string; decimals: number; balance: bigint | string; needed: bigint | string; sufficient: boolean; reason?: string }[];
  complete?: boolean;
}

export interface GrantFeeSummary {
  /** One-time Altana registration, CELO wei. 0 when the wallet is already registered. */
  registrationWei: bigint;
  /** Network fee for this approval, in USDT atomic (6 dp). null when not quoted. */
  networkFeeUsdtAtomic: bigint | null;
  /** Balances the payer needs, each in its own token. */
  needs: { symbol: string; decimals: number; balance: bigint; needed: bigint; sufficient: boolean }[];
  ok: boolean;
  /** The relay's own shortfall message, if any. */
  problem: string | null;
}

const big = (x: bigint | string | undefined) => (x === undefined ? 0n : BigInt(x));

export function summarizeGrantQuote(q: GrantQuoteLike, usdt: string): GrantFeeSummary {
  let registrationWei = 0n;
  let fee: bigint | null = 0n;
  for (const l of q.lines) {
    registrationWei += big(l.value);
    if (l.fee === undefined) {
      if (!l.deferred) fee = null;
      continue;
    }
    if (l.feeToken.toLowerCase() === usdt.toLowerCase() && fee !== null) fee += big(l.fee);
  }
  const needs = q.balances.map((b) => ({ symbol: /usd/i.test(b.symbol) ? "USDT" : b.symbol, decimals: b.decimals, balance: big(b.balance), needed: big(b.needed), sufficient: b.sufficient }));
  const problem = q.lines.find((l) => l.reason)?.reason ?? q.balances.find((b) => b.reason)?.reason ?? null;
  return { registrationWei, networkFeeUsdtAtomic: fee, needs, ok: needs.length > 0 && needs.every((n) => n.sufficient), problem };
}

/** Format atomic units with the token's own decimals. */
export function fmtAtomic(a: bigint, decimals: number, max = 4): string {
  const neg = a < 0n;
  const v = neg ? -a : a;
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  const frac = (v % base).toString().padStart(decimals, "0").slice(0, max).replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole.toLocaleString("en-US")}${frac ? `.${frac}` : ""}`;
}
