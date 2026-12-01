import "server-only";
import type { Address } from "viem";
import { erc20Balance, hasCode, publicClient } from "@/lib/blockchain/client";
import { getKeys } from "@altananetwork/sdk";
import { USDT_CELO } from "@/lib/config/chain";
import { getCorridor } from "@/lib/corridors/registry";
import { preferences, sessions } from "@/lib/store/repo";
import { remainingAuthority } from "@/lib/altana/server";
import { reconcileSession } from "./run";
import { AGENT_ALLOWED_TARGETS } from "@/lib/altana/permissions";
import { automationState } from "./automation";

/** Everything the dashboard needs about one wallet, read live from Celo where it matters. */
export async function walletState(wallet: Address) {
  const saved = await preferences.find(wallet);
  const prefs = saved ?? (await preferences.get(wallet));
  const corridor = getCorridor(prefs.corridorId) ?? null;
  const current = await sessions.current(wallet);
  const reconciled = current ? await reconcileSession(current).catch(() => ({ record: current, onChainPresent: null })) : null;
  const record = reconciled?.record ?? null;
  const [usdt, local, native, authority, activated] = await Promise.all([
    erc20Balance(USDT_CELO, wallet).catch(() => null),
    corridor ? erc20Balance(corridor.tokenAddress, wallet).catch(() => null) : Promise.resolve(null),
    publicClient().getBalance({ address: wallet }).catch(() => null),
    record && record.status === "active" ? remainingAuthority(record) : Promise.resolve(null),
    walletActivated(wallet),
  ]);
  return {
    wallet,
    /** Whether the wallet has made its first transaction (Altana's one-time activation). null = couldn't check. */
    activation: { activated },
    prefs,
    /** False when the server holds no saved preferences (shown values are defaults). */
    prefsStored: Boolean(saved),
    corridor,
    balances: { usdtAtomic: usdt?.toString() ?? null, localAtomic: local?.toString() ?? null, celoWei: native?.toString() ?? null },
    session: record
      ? {
          id: record.id,
          /** Not secret: the key also needs the server's AGENT_MASTER_SECRET. Lets the browser keep a restorable copy. */
          keyNonce: record.keyNonce,
          createdAt: record.createdAt,
          status: record.status,
          paused: record.paused,
          expiry: record.expiry,
          spendCapAtomic: record.spendCapAtomic,
          spendPeriod: record.spendPeriod,
          x402BudgetAtomic: record.x402BudgetAtomic,
          x402SpentAtomic: record.x402SpentAtomic,
          sessionAddress: record.sessionAddress,
          keyHash: record.keyHash ?? null,
          grantTxHash: record.grantTxHash ?? null,
          revokeTxHash: record.revokeTxHash ?? null,
          sessionPublicKey: record.sessionPublicKey,
          onChainPresent: reconciled?.onChainPresent ?? null,
          lastVerifiedAt: record.lastVerifiedAt ?? null,
          authority: authority ? { limit: authority.limit.toString(), spent: authority.spent.toString(), remaining: authority.remaining.toString(), readable: authority.readable } : null,
          allowedTargets: AGENT_ALLOWED_TARGETS,
          /** The single status every screen shows, from the same gate the conversion engine uses. */
          automation: automationState({ exists: true, status: record.status, paused: record.paused, expiry: record.expiry, onChainPresent: reconciled?.onChainPresent ?? null }, Math.floor(Date.now() / 1000)),
        }
      : null,
  };
}

/**
 * A wallet is "activated" once its first transaction confirmed: that
 * transaction sets the account code on Celo and registers the passkey as the
 * wallet's admin key (plus Altana's one-time KeyStore registration, paid in
 * CELO). Read from the chain; null when the network can't be reached.
 */
async function walletActivated(wallet: Address): Promise<boolean | null> {
  try {
    if (!(await hasCode(wallet))) return false;
    const { keys } = await getKeys(publicClient() as never, wallet);
    return keys.some((k) => k.isSuperAdmin);
  } catch {
    return null;
  }
}
