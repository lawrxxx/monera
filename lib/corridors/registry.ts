import type { Corridor } from "@/types/corridor";
import { CELO_CHAIN_ID, CELO_NETWORK_NAME, TEXTILE_CELO, USDT_CELO, USDT_DECIMALS } from "@/lib/config/chain";

/**
 * The corridor registry. Data, not code: the UI and the agent read from here,
 * and adding a corridor is one entry. Each entry is checked again at runtime
 * (Textile preview + on-chain decimals()) before it is shown as available.
 *
 * Source for every token address and decimals value below:
 * Textile FX address book, Celo (42220) section, read 2026-11-29.
 * cNGN, wARS and wBRL are also in textile-protocol/textile-stitch's maker
 * corridor templates (src/setup/templates/*-usdt-celo.toml).
 * Every symbol() and decimals() was read from Celo mainnet on 2026-11-29.
 * VGBP and VCHF are stored in correct EIP-55 form; the address book prints
 * them with an invalid checksum casing (same address, verified on-chain).
 */
const SOURCE = "https://fx-docs.textilecredit.com/protocol/address-book.html";
const VERIFIED_AT = "2026-11-29T00:00:00.000Z";

type Entry = Pick<
  Corridor,
  "id" | "country" | "countryCode" | "currencyName" | "currencyCode" | "tokenSymbol" | "tokenAddress" | "tokenDecimals"
>;

const celoUsdt = (e: Entry): Corridor => ({
  ...e,
  networkName: CELO_NETWORK_NAME,
  chainId: CELO_CHAIN_ID,
  sourceToken: USDT_CELO,
  sourceSymbol: "USD₮",
  sourceDecimals: USDT_DECIMALS,
  direction: "both",
  settlementContract: TEXTILE_CELO.limitOrderReactor,
  verification: "verified_official",
  verificationSource: SOURCE,
  verifiedAt: VERIFIED_AT,
  enabled: true,
});

export const CORRIDORS: readonly Corridor[] = [
  celoUsdt({ id: "celo-usdt-cngn", country: "Nigeria", countryCode: "NG", currencyName: "Nigerian naira", currencyCode: "NGN", tokenSymbol: "cNGN", tokenAddress: "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f", tokenDecimals: 6 }),
  celoUsdt({ id: "celo-usdt-idrx", country: "Indonesia", countryCode: "ID", currencyName: "Indonesian rupiah", currencyCode: "IDR", tokenSymbol: "IDRX", tokenAddress: "0x18Bc5bcC660cf2B9cE3cd51a404aFe1a0cBD3C22", tokenDecimals: 2 }),
  celoUsdt({ id: "celo-usdt-wars", country: "Argentina", countryCode: "AR", currencyName: "Argentine peso", currencyCode: "ARS", tokenSymbol: "wARS", tokenAddress: "0x0DC4F92879B7670e5f4e4e6e3c801D229129D90D", tokenDecimals: 18 }),
  celoUsdt({ id: "celo-usdt-wbrl", country: "Brazil", countryCode: "BR", currencyName: "Brazilian real", currencyCode: "BRL", tokenSymbol: "wBRL", tokenAddress: "0xD76f5Faf6888e24D9F04Bf92a0c8B921FE4390e0", tokenDecimals: 18 }),
  celoUsdt({ id: "celo-usdt-wmxn", country: "Mexico", countryCode: "MX", currencyName: "Mexican peso", currencyCode: "MXN", tokenSymbol: "wMXN", tokenAddress: "0x337E7456B420bD3481e7FA61fA9850343d610d34", tokenDecimals: 18 }),
  celoUsdt({ id: "celo-usdt-wcop", country: "Colombia", countryCode: "CO", currencyName: "Colombian peso", currencyCode: "COP", tokenSymbol: "wCOP", tokenAddress: "0x8a1D45e102e886510e891d2Ec656a708991e2D76", tokenDecimals: 18 }),
  celoUsdt({ id: "celo-usdt-copm", country: "Colombia", countryCode: "CO", currencyName: "Colombian peso", currencyCode: "COP", tokenSymbol: "COPM", tokenAddress: "0xC92E8Fc2947E32F2B574CCA9F2F12097A71d5606", tokenDecimals: 18 }),
  celoUsdt({ id: "celo-usdt-vgbp", country: "United Kingdom", countryCode: "GB", currencyName: "British pound", currencyCode: "GBP", tokenSymbol: "VGBP", tokenAddress: "0x7aE4265eCFC1F31bc0E112DfCFe3D78E01f4BB7f", tokenDecimals: 18 }),
  celoUsdt({ id: "celo-usdt-vchf", country: "Switzerland", countryCode: "CH", currencyName: "Swiss franc", currencyCode: "CHF", tokenSymbol: "VCHF", tokenAddress: "0xC5ebEa9984C485EC5D58cA5a2D376620d93aF871", tokenDecimals: 18 }),
];

export function getCorridor(id: string): Corridor | undefined {
  return CORRIDORS.find((c) => c.id === id && c.enabled);
}

export function corridorForToken(token: string): Corridor | undefined {
  const t = token.toLowerCase();
  return CORRIDORS.find((c) => c.enabled && c.tokenAddress.toLowerCase() === t);
}

export const DEFAULT_CORRIDOR_ID = "celo-usdt-cngn";
