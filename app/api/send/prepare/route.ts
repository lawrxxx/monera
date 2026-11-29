import { z } from "zod";
import { encodeFunctionData, erc20Abi } from "viem";
import { rateLimit } from "@/lib/security/ratelimit";
import { requireWallet } from "@/lib/security/auth";
import { erc20Balance, publicClient } from "@/lib/blockchain/client";
import { checkRecipient, parseAmount } from "@/lib/send/address";
import { SEND_NETWORK, sendableToken } from "@/lib/send/tokens";
import { audit } from "@/lib/store/repo";
import { json, parseJson, serverError } from "@/lib/validation/http";

const body = z.object({
  token: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  to: z.string().max(120),
  amount: z.string().max(40),
  chainId: z.number().int(),
});

/**
 * Builds and checks a transfer for the user to approve with their own
 * passkey. monera never sends it: the browser asks the user's Altana wallet
 * to sign, so the automatic-conversion permission is not involved (and can't
 * be: its allowlist has no transfer).
 */
export async function POST(req: Request) {
  const a = await requireWallet();
  if ("response" in a) return a.response;
  const limited = await rateLimit(req, "send-prepare", 30, 60, a.wallet);
  if (limited) return limited;
  const p = await parseJson(req, body);
  if ("response" in p) return p.response;
  try {
    if (p.data.chainId !== SEND_NETWORK.chainId) return json({ error: "This network is not supported by monera. monera sends on the Celo network only.", code: "unsupported_network" }, { status: 400 });
    const token = sendableToken(p.data.token);
    if (!token) return json({ error: "monera can't send this token.", code: "unsupported_token" }, { status: 400 });
    const r = checkRecipient(p.data.to, a.wallet);
    if (!r.ok) return json({ error: r.message, code: r.code }, { status: 400 });
    const amount = parseAmount(p.data.amount, token.decimals);
    if (amount === null || amount <= 0n) return json({ error: `Enter an amount of ${token.symbol}, using at most ${token.decimals} decimal places.`, code: "bad_amount" }, { status: 400 });
    const balance = await erc20Balance(token.address, a.wallet).catch(() => null);
    if (balance === null) return json({ error: "We couldn't read your balance from the Celo network. Please try again.", code: "rpc" }, { status: 503 });
    if (amount > balance) return json({ error: "You don't have enough funds for this transfer and its network fee.", code: "insufficient", balanceAtomic: balance.toString() }, { status: 400 });

    // A plain wallet has no code; an Altana or other EIP-7702 wallet carries a 0xef0100 delegation marker.
    const code = await publicClient().getCode({ address: r.address }).catch(() => undefined);
    const warnings: string[] = [];
    if (code && code !== "0x" && !code.toLowerCase().startsWith("0xef0100"))
      warnings.push("This address belongs to a smart contract, not a regular wallet. Only continue if you're sure it can receive " + token.symbol + " on Celo, for example an exchange deposit address that told you to use Celo.");

    const data = encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [r.address, amount] });
    await audit.log({ wallet: a.wallet, actor: "user", action: "send_prepared", detail: `${amount} ${token.symbol} to ${r.address}` });
    return json({
      token,
      to: r.address,
      amountAtomic: amount.toString(),
      balanceAtomic: balance.toString(),
      call: { to: token.address, data, value: "0" },
      network: SEND_NETWORK,
      warnings,
    });
  } catch (e) {
    return serverError(e, "Couldn't prepare this transfer.");
  }
}
