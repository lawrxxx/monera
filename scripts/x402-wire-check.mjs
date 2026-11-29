// Wire-compatibility probe: Altana SDK buyer -> monera x402 merchant.
// Signs a real permit2-exact payment from a throwaway session, offline. The
// merchant must decode and validate it; settlement then cannot succeed
// (no funds, no approvals, unfunded settler), so nothing can move.
import { signX402Payment, selectX402Requirement, signerFromPrivateKey } from "@altananetwork/sdk";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const url = process.argv[2] ?? "http://localhost:3000/api/services/verify";
const wallet = privateKeyToAccount(generatePrivateKey()).address;
const body = JSON.stringify({ kind: "pre_trade", wallet, sellToken: "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e", buyToken: "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f", reactor: "0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3" });
const init = { method: "POST", headers: { "content-type": "application/json" }, body };
const first = await fetch(url, init);
console.log("challenge HTTP", first.status);
const ch = await first.json();
const req = selectX402Requirement(ch.accepts, { chainId: 42220 });
console.log("selected rail", req?.extra?.assetTransferMethod, "amount", req?.amount);
const session = { walletAddress: wallet, signer: signerFromPrivateKey(generatePrivateKey()), publicKey: "0x", permissions: {}, expiry: Math.floor(Date.now() / 1000) + 600 };
session.publicKey = session.signer.publicKey;
const { header, payload } = await signX402Payment(session, { ...req, resource: ch.resource, x402Version: ch.x402Version });
console.log("signed payload scheme", payload.scheme, "network", payload.network, "header bytes", header.length);
const paid = await fetch(url, { ...init, headers: { ...init.headers, "X-PAYMENT": header } });
const out = await paid.json().catch(() => null);
console.log("paid HTTP", paid.status, JSON.stringify(out).slice(0, 400));
