import { requireWallet } from "@/lib/security/auth";
import { erc20Balance, publicClient } from "@/lib/blockchain/client";
import { SENDABLE_TOKENS } from "@/lib/send/tokens";
import { json, serverError } from "@/lib/validation/http";

export const dynamic = "force-dynamic";

/** Live balances of every stablecoin monera can send, read from Celo. null = couldn't read (never a guessed 0). */
export async function GET() {
  const a = await requireWallet();
  if ("response" in a) return a.response;
  try {
    const [tokens, celo] = await Promise.all([
      Promise.all(SENDABLE_TOKENS.map(async (t) => ({ ...t, balanceAtomic: (await erc20Balance(t.address, a.wallet).catch(() => null))?.toString() ?? null }))),
      publicClient().getBalance({ address: a.wallet }).then((b) => b.toString()).catch(() => null),
    ]);
    return json({ wallet: a.wallet, tokens, celoWei: celo });
  } catch (e) {
    return serverError(e, "Couldn't read your balances.");
  }
}
