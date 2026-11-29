# Integration status

Last updated 2026-11-29 (second pass: plain-English product, manual conversion, safer execution). Legend: **verified** = checked against an official source or the live system · **implemented** = code exists · **tested** = exercised by a test or live probe · **awaiting credentials** · **blocked** · **simulated**.

## Sources used

| Integration | Source |
|---|---|
| Altana | `@altananetwork/sdk@1.2.0` types + source, `github.com/altananetwork/altana-sdk` docs (`docs/pages/**`) |
| Altana x402 seller | `@altananetwork/x402-server@0.4.0` README + types |
| Textile | `fx-docs.textilecredit.com`: RFQ v2, authentication, errors, address book; `textile-protocol/textile-contracts-v3` (`addresses/addresses.celo.json`); `textile-protocol/textile-stitch` corridor templates |
| Celo | Celo mainnet via `forno.celo.org` (all token `symbol()`/`decimals()` read 2026-11-29) |

## Altana: wallet and agent authority

| Capability | Status | Notes |
|---|---|---|
| Celo mainnet (42220) support | verified, tested | `CELO` network config. The relay answered `feeCurrencies` and `quoteGrantSession` live |
| Smart wallet creation (passkey) | implemented, **tested** | E2E: a virtual WebAuthn authenticator created a real counterfactual wallet through `relay.altana.network` |
| Wallet connection / recovery | implemented | `recoverFromPasskey`. Not exercised in E2E (needs a passkey that already exists) |
| Wallet ownership verification | implemented, **tested** | WebAuthn assertion verified server-side (ox `WebAuthnP256.verify`), then checked against the account's on-chain super-admin key once the account exists |
| Balance retrieval | implemented, tested | ERC-20 `balanceOf` via viem, plus the SDK `balances` probe |
| Incoming payment detection | **fixed**, implemented, **tested live** | The first version asked forno for 9,000 blocks; forno caps `eth_getLogs` at 5,000 and the error was swallowed, so nothing was detected. Now scanned in 5,000-block chunks (live test: 28 transfers found over 20,000 blocks). History for USDT and the local stablecoin is rebuilt from Celo: forward from a checkpoint plus a 7-day backfill, so it survives a database reset |
| Session key creation | implemented, tested (unit) | HKDF-derived per wallet + nonce. **No session private key is stored anywhere**; only the public half reaches the browser |
| Permissions: spend cap, contract allowlist, expiry | implemented | USD₮ `approve` only + Textile reactor + VaultOrderExecutor; USD₮ cap per period; expiry |
| Grant cost quote | implemented, **tested** | Live relay quote: about 18.7 CELO for a wallet's first grant (two KeyStore registrations) |
| Session grant (signed by passkey) | implemented, **awaiting funded wallet** | Needs about 19 CELO in the wallet. Must be run with real funds after approval |
| Session status verification | implemented | `accountHasKey` + `getKeys`; the stored status is reconciled to the chain on every read |
| Remaining authority | implemented | Read from the account's own `spendInfos(keyHash)` |
| Authorised execution | implemented, awaiting funded wallet | `client.execute({ session, feeToken: USD₮ })` |
| Unauthorised call rejected on-chain | implemented, awaiting funded wallet | Enforcement test bypasses monera's own guard (cNGN.approve 0) |
| One-transaction revocation | implemented, awaiting funded wallet | `revokeSession`. Revocation is confirmed by reading the account, not trusted from the browser |
| Revoked agent cannot act | implemented, awaiting funded wallet | Post-revoke test sends a previously allowed call |

**Assumption to verify on first live grant:** the browser hands `grantSession` a public-only `sessionSigner` (address + public key, no private key). The SDK code paths read only `publicKey`/`address` for the session signer during a grant (checked in `grantSession.js`, `relay.js`, `erc1271.js`), and the live `quoteGrantSession` succeeded with it. The signed grant itself has not run yet.

## Textile FX: conversion

| Capability | Status | Notes |
|---|---|---|
| Live corridor registry | verified, implemented, tested | 9 Celo corridors from the official address book; symbol and decimals read on-chain. VGBP/VCHF are printed in the docs with a bad EIP-55 checksum; the correct form is stored |
| Runtime availability | implemented, **tested live** | At test time cNGN, IDRX, wARS and wBRL were live; wMXN, COPM, VGBP and VCHF had no makers online; wCOP had thin liquidity |
| Indicative quote (`/rfq/preview`) | implemented, **tested live** | |
| Firm RFQ (`/rfq/request`) | implemented, tested (mocked) | Not called live: a firm quote reserves maker inventory and requires the taker to hold the sell token |
| Quote evaluation, expiry, rate floor | implemented, tested (unit) | |
| `no_quote` handling + retry + split | implemented, tested (unit) | Split = retry at Textile's `availableSellAmount` (Textile never fills partials, and splits across makers itself) |
| Approval target / calldata inspection | implemented, tested (unit) | The spender must be the reactor or VaultOrderExecutor; the amount must sit between `takerPays` and the requested size; USD₮ zero-reset handled |
| Swap tx inspection | implemented, tested (unit) | Target must be a Textile settlement contract; value 0; chain 42220 |
| Altana smart wallet as taker | implemented, **awaiting funded wallet** | Textile verifies EIP-1271 smart-account proofs on-chain |
| Keyless TakerControl from session key | implemented, **unverified** | Altana session keys answer `isValidSignature` only to approved checkers. If Textile's `eth_call` isn't one, the proof fails. **Fix: set `TEXTILE_API_KEY`** (a partner key needs no proof) |
| Submit / reconcile | implemented | `/submit` with the claim token. Received amount is read from the swap receipt's Transfer logs |
| Manual conversion (user's passkey) | implemented, **awaiting `TEXTILE_API_KEY` + funded wallet** | Firm quote bound to the user's wallet; approval + swap executed as ONE batched passkey-signed wallet action, so the approval can't land after the swap. Without a partner key Textile needs a TakerControl signature a passkey can't produce through the SDK, so the UI says manual conversion is unavailable |
| Uncertain transaction outcomes | implemented, tested (logic) | A relay `PENDING` is recorded as *waiting for confirmation*, never as failed or settled, and is never resent. The next run checks the receipt (or Textile's RFQ status) before starting anything new |
| Real USD₮ → cNGN swap | **awaiting funded wallet + your approval** | |

## x402: agent service payments

| Capability | Status | Notes |
|---|---|---|
| Paid service (pre-trade verification) | implemented, **tested** | `@altananetwork/x402-server` on Celo. A live v2 challenge was produced (permit2-exact + eip3009, USD₮) |
| Buyer (`fetchWithX402`) | implemented, **wire-tested** | SDK-signed permit2 payload was decoded and validated by the merchant; signature correctly rejected for an undeployed wallet (`npm run x402:wire`) |
| Budget checks | implemented, tested (unit) | App budget + per-call ceiling + asset check before signing; budget reserved under the wallet lock |
| ERC-1271 / Permit2 approvals | implemented | Granted in the same intent via `x402Tokens: [USD₮]` |
| Settlement | **awaiting credentials** | `MERCHANT_SETTLER_KEY` (gas-only EOA with ~1 CELO) + `MERCHANT_PAY_TO` |
| Celo hosted facilitator | not used | `api.x402.celo.org` needs an API key; the merchant settles from its own key instead |
| Enforcement distinction | documented | x402 payments are signed, not executed. The Altana account does **not** enforce their amount; the SDK cap check and monera's budget do |

## Platform

| Item | Status |
|---|---|
| Next.js 16 app router, TS strict, Tailwind 4, shadcn-style UI | implemented, builds |
| Persistent storage | implemented (Upstash Redis via Vercel Marketplace); **production is NOT durable until Upstash Redis is connected** (Vercel KV no longer exists for new projects; Marketplace Redis is Vercel's documented path). The site shows an honest warning until then |
| Rate limiting | implemented, tested | Fixed-window per IP / wallet on auth, quotes, conversion, session and paid-service routes |
| Vercel Cron (`/api/agent/tick`) | implemented; daily on Hobby. The open dashboard also checks every 60 s |
| Demo mode | **simulated**, clearly labelled, runs the real decision engine |
| Unit tests | 89 passing (+1 live Celo test, run with `LIVE=1`) |
| Browser E2E | 28/28 passing locally **and against production** (virtual passkey, desktop + mobile) |
| Plain-English UI | done across every page, status, error and server-written activity message; technical terms only in "Technical details" sections |
