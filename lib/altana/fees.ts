/**
 * How fees work for an Altana wallet on Celo, in words for the UI.
 *
 * The wallet never sends Celo transactions itself: Altana's relay submits
 * them and pays the gas, and the wallet pays the relay back in USDT (the
 * relay accepts USD₮ on Celo). So no CELO is needed for network fees, and
 * Celo's own fee-currency transaction type (CIP-64) doesn't apply.
 *
 * The one exception is the wallet's first action: Altana registers the
 * wallet's key in its KeyStore contract, and that contract charges a
 * one-time registration fee that it accepts only as CELO sent with the call.
 * The relay reports it as "Not enough CELO for the registration: needs about
 * X CELO". There is no supported way to pay that part in USDT.
 */
export const USDT_FEE_TOKEN = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e" as const;

export function explainFeeShortfall(message: string): string | null {
  const reg = /not enough ([\w-]+) for the registration[^]*?needs about ([\d.]+)/i.exec(message);
  if (reg) {
    const amt = Number(reg[2]).toLocaleString("en-US", { maximumFractionDigits: 2 });
    const coin = reg[1] === "S-CELO" ? "test CELO" : "CELO";
    return `This is your wallet's first transaction, which includes Altana's one-time wallet registration. The registration contract only accepts ${coin}, so your wallet needs about ${amt} ${coin} once. After that, network fees are paid in USDT.`;
  }
  const need = /needs about ([\d.]+) ([\w₮-]+)/i.exec(message);
  if (need) {
    const sym = /usd/i.test(need[2]!) ? "USDT" : need[2] === "S-CELO" ? "test CELO" : need[2];
    return `Your wallet needs about ${Number(need[1]).toLocaleString("en-US", { maximumFractionDigits: 4 })} ${sym} more to cover the network fee.`;
  }
  return null;
}
