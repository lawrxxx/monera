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
| Wallet connection / recovery | implemented, **tested (E2E)** | Altana `recoverFromPasskey` (discoverable passkey → address from its userHandle → admin key from the on-chain KeyStore), with monera's sign-in challenge signed in the same prompt. Altana's recovery needs the key on-chain (after the wallet's first transaction); before that, the address still comes from the passkey and the server checks it against the key recorded at first sign-in. Never creates a wallet. E2E: logout/login, refresh, browser restart, cleared browser data, and a new device with the synced passkey all return the same address; a device without the passkey is refused |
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
| Persistent storage | See *Where data lives* below. The optional Upstash Redis driver is kept only because background automation needs a durable server store; **production has none connected**, so automatic conversion only runs while monera is open |
| Rate limiting | implemented, tested | Fixed-window per IP / wallet on auth, quotes, conversion, session and paid-service routes |
| Vercel Cron (`/api/agent/tick`) | implemented; daily on Hobby. The open dashboard also checks every 60 s |
| Demo mode | **simulated**, clearly labelled, runs the real decision engine |
| Unit tests | 109 passing (+1 live Celo test, run with `LIVE=1`) |
| Browser E2E | `flow` 28/28 and `identity` 16/16 passing locally (virtual passkey, real Altana relay) |
| Plain-English UI | done across every page, status, error and server-written activity message; technical terms only in "Technical details" sections |

## Where data lives

| Data | Where | Why |
|---|---|---|
| Balances, incoming payments, confirmed conversions | **Celo** (read live; history rebuilt from Transfer logs, 7 days back) | the chain is the source of truth; server copies are a cache |
| Wallet identity | **Passkey** (OS keychain / password manager) carries the private key and the wallet address (userHandle); **Celo KeyStore** holds the admin public key once the wallet has transacted | Altana's own mechanism |
| Wallet saved in this browser | **localStorage** `monera:wallets:v1` / `monera:wallet:v1`: address, credential id, passkey *public* key, rpId | public data only; restored from the server record if cleared while signed in |
| Wallet association (address ↔ passkey public key) | **server store** | needed to recover a wallet that hasn't transacted yet (nothing on-chain), and by the background job to know which wallets exist |
| Conversion preferences | **server store** (read by automatic conversion) + **localStorage** copy | the browser copy is pushed back automatically if the server lost it; background runs never act on defaults |
| Automatic conversion permission | **Celo** (key, spend limit, expiry on the wallet's account) + server record + **localStorage** copy (id, derivation nonce, limits; no key) | if the server lost its record, it is restored only after the key and exact limit are re-verified on Celo |
| Conversion tasks in progress, x402 budget used, agent decisions log | **server store** | needed so a pending conversion is never repeated and the x402 budget holds |
| UI settings (activity filter) | **localStorage** | browser-only |
| Sign-in challenges | **stateless** (HMAC + expiry); reuse blocked best-effort | works across server instances without shared storage |
| Session cookie | httpOnly HMAC cookie, 12 h | |
| Private keys, recovery secrets | **nowhere in monera** | passkey stays in the OS; agent keys are derived on demand from `AGENT_MASTER_SECRET` |

**Background conversion with the browser closed** works only with a durable server store (the Upstash Redis driver, when connected) plus a scheduler. `vercel.json` runs `/api/agent/tick` once a day (Hobby limit). With no durable store (production today), the cron instance generally can't see any wallets, so conversion runs only while monera is open (the overview checks every 60 s).

## Assessment: background conversion without a database (not implemented)

| Question | Today | Database-free option |
|---|---|---|
| Where are preferences stored? | Server store (on Vercel without Redis: per-instance `/tmp`, not durable) + a browser copy (localStorage) | On Celo: the user's wallet emits them once (encrypted with a key derived from `AGENT_MASTER_SECRET`, since chain data is public) in a passkey-signed transaction to a tiny event-only contract |
| How does a scheduled job find enabled users? | `wallets` set in the server store | Scan Altana KeyStore `KeyRegistered(user, keyId, …)` logs (or the preferences events) and keep the ones whose `keyId` matches a key monera derives for that `user` |
| How does it get preferences without the browser? | It can't (store only) | Read and decrypt the wallet's latest preferences event |
| How does it verify permissions? | Already on-chain: `accountHasKey`, `getKeys` expiry, `spendInfos` remaining | Same, but the session key's derivation nonce is random and stored only server-side; it must become deterministic (or be included in the event) |
| How are duplicates prevented? | Server-stored pending task + wallet lock | One scheduler with a GitHub Actions `concurrency` group, wait for each receipt within the run, re-read the balance every run, Textile never part-fills, and the on-chain spend limit bounds any mistake. A transaction still pending after a run ends can't be tracked across runs |
| Does Altana support it? | Yes: `execute({ session })` signs on the server, the account enforces limit/allowlist/expiry, relay fees paid in USD₮ | Same |

Limits: GitHub scheduled workflows run at most every 5 minutes, are often delayed, may be skipped under load, and stop after 60 days without repo activity on public repos. Log scans on forno are capped at 5,000 blocks per call, so discovery needs a bounded window (sessions last at most 90 days) or a block-explorer logs API. The x402 budget counter would have to be rebuilt from on-chain transfers to the merchant.

## Send (stablecoins to an external wallet)

| Capability | Status | Notes |
|---|---|---|
| Tokens and network | implemented, tested (unit) | USD₮ + the verified local stablecoins in the registry, Celo only. Other chains and unknown tokens are refused by the server |
| Recipient checks | implemented, tested (unit + E2E) | Format, checksum typo check, zero address, own wallet, token/exchange contracts refused; TRON/Bitcoin/Solana addresses named as "not supported"; warning for non-wallet smart contracts |
| Balance + fee checks | implemented, tested (unit + E2E for the zero-balance case) | Live on-chain balance on the server; network fee from Altana `quoteExecute` (no passkey prompt); first transaction's one-time wallet setup shown separately |
| Execution | implemented | The user's own passkey approves each transfer through their Altana wallet (`execute` with the admin passkey). The automatic-conversion key can't send: its allowlist has no `transfer` (boundaries test) |
| Status | implemented, tested (unit) | "Complete" only when the receipt succeeded AND contains the exact Transfer; otherwise processing / failed. Never resent |
| Testnet run | **awaiting testnet funds** | `tests/live/send.testnet.test.ts` runs the same transfer, quote, execute and receipt check on Celo Sepolia with a headless passkey. The Altana testnet relay's faucet can't mint USD₮ or test CELO, and faucet.celo.org needs a GitHub login + captcha |
| Mainnet send from the browser | not run | Needs a funded wallet and your approval |
