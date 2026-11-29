/**
 * Send flow on Celo Sepolia (testnet) with real testnet assets. Run:
 *   LIVE_TESTNET=1 TESTNET_WALLET_FILE=/path/to/wallet.json npx vitest run tests/live/send.testnet.test.ts
 * The wallet file holds a throwaway TESTNET headless passkey (P-256, signs like a browser passkey).
 * It is created on first run; fund it from https://faucet.celo.org/celo-sepolia.
 * Uses the same code the app uses: checkRecipient, parseAmount, the ERC-20 transfer call,
 * Altana quoteExecute/execute with a passkey admin signer, and transferInReceipt.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { createPublicClient, encodeFunctionData, erc20Abi, http, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import * as sdk from "@altananetwork/sdk";
import { checkRecipient, formatAmount, parseAmount } from "@/lib/send/address";
import { transferInReceipt } from "@/lib/send/verify";

const RUN = process.env.LIVE_TESTNET === "1";
const FILE = process.env.TESTNET_WALLET_FILE ?? "";
const N = sdk.CELO_SEPOLIA;

describe.skipIf(!RUN)("send on Celo Sepolia (testnet)", () => {
  it("sends a testnet stablecoin with the passkey and confirms it from the receipt", async () => {
    const client = sdk.createClient({ chains: [N], appCode: "monera", agentIdentity: false });
    const pc = createPublicClient({ chain: N.chain, transport: http(N.publicRpcUrl) });
    let saved: { address: Address; credential: { kind: "headless"; privateKey: Hex; publicKey: Hex } };
    if (FILE && fs.existsSync(FILE)) saved = JSON.parse(fs.readFileSync(FILE, "utf8"));
    else {
      const signer = sdk.createHeadlessPasskey();
      const w = await client.createWallet({ signer });
      saved = { address: w.address, credential: signer.credential as never };
      if (FILE) fs.writeFileSync(FILE, JSON.stringify(saved));
    }
    const signer = sdk.signerFromPasskey(saved.credential as never);
    const wallet = { address: saved.address };
    console.log("testnet wallet", wallet.address);

    // Stablecoins the testnet relay knows; send whichever one the wallet holds.
    const fc = await sdk.feeCurrencies({ network: N });
    const coins = fc.currencies.filter((c) => !c.isNative);
    const held = [];
    for (const c of coins) {
      const b = await pc.readContract({ address: c.address as Address, abi: erc20Abi, functionName: "balanceOf", args: [wallet.address] });
      if (b > 0n) held.push({ ...c, balance: b });
    }
    const native = await pc.getBalance({ address: wallet.address });
    console.log("balances", held.map((h) => `${formatAmount(h.balance, h.decimals)} ${h.symbol}`).join(", ") || "no stablecoins", `| ${formatAmount(native, 18, 4)} S-CELO`);
    expect(held.length, `fund ${wallet.address} with a Celo Sepolia stablecoin and test CELO`).toBeGreaterThan(0);
    const token = held[0]!;

    const to = privateKeyToAddress(generatePrivateKey());
    const rc = checkRecipient(to, wallet.address);
    expect(rc.ok).toBe(true);
    const amount = parseAmount("0.01", token.decimals)!;
    expect(amount <= token.balance).toBe(true);
    const call = { to: token.address as Address, data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] }), value: 0n };

    const feeToken = [token.address as Address, sdk.NATIVE_TOKEN];
    const q = await client.quoteExecute({ wallet, signer, calls: [call], feeToken, chainId: N.chainId });
    console.log("quote", { feeToken: q.feeToken, fee: q.fee.toString(), setupValue: q.value.toString(), deficit: q.feeTokenDeficit.toString() });
    expect(q.feeTokenDeficit).toBe(0n);

    const res = await client.execute({ wallet, signer, calls: [call], feeToken: q.feeToken, chainId: N.chainId });
    console.log("execute", res.status, res.transactionHash);
    expect(res.status).not.toBe("FAILED");
    expect(res.transactionHash).toBeTruthy();
    const receipt = await pc.waitForTransactionReceipt({ hash: res.transactionHash as Hex, timeout: 90_000 });
    expect(transferInReceipt(receipt, token.address as Address, wallet.address, to, amount)).toBe("confirmed");
    const got = await pc.readContract({ address: token.address as Address, abi: erc20Abi, functionName: "balanceOf", args: [to] });
    expect(got).toBe(amount);
    console.log(`confirmed: ${formatAmount(amount, token.decimals)} ${token.symbol} → ${to} in block ${receipt.blockNumber}; ${N.explorer}/tx/${res.transactionHash}`);
  }, 180_000);
});
