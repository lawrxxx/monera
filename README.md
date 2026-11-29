# monera

**receive globally. settle locally.**

monera lets anyone receive USD₮ on Celo and have an agent convert it into the local stablecoin they prefer (cNGN, IDRX, wARS, wBRL, …), within limits the user signs and can revoke at any time.

- **Altana**: the user's wallet is an Altana smart agentic wallet secured by a passkey. The agent acts through a separate session key with an on-chain spend cap, contract allowlist and expiry.
- **Textile FX**: prices and settlement. RFQ v2 against Textile's LimitOrderReactor on Celo.
- **x402**: before converting, the assistant can buy monera's on-chain pre-trade safety check over x402, out of a separate budget.

Users can convert in two ways: **manually**, by approving each conversion with their passkey (needs `TEXTILE_API_KEY`), or **automatically**, within limits they approve once.

See [`docs/INTEGRATION_STATUS.md`](docs/INTEGRATION_STATUS.md) for what is verified, tested, and waiting on credentials.

## How it fits together

```
browser (passkey = wallet owner)          Vercel functions (Next.js)                 external
──────────────────────────────            ────────────────────────────               ────────
create wallet / sign in  ───────────────▶ /api/auth/*  (WebAuthn verify, cookie)
grant / revoke session (passkey signs) ─▶ /api/session/* (verify on-chain) ───────▶ Altana relay, Celo
                                          /api/agent/run, cron /api/agent/tick
                                            ├ scan incoming USD₮ (Transfer logs) ──▶ Celo RPC
                                            ├ decide (lib/agent/decide.ts, pure)
                                            ├ x402 pre-trade check (budgeted) ─────▶ /api/services/verify
                                            ├ Textile preview / firm RFQ ──────────▶ api.textilecredit.com
                                            ├ validate approval + swap calldata
                                            └ execute via session key ─────────────▶ Altana relay → Celo
```

Key decisions:

- **No private keys at rest.** The admin key is the user's passkey. Each agent session key is derived on demand: `HKDF(AGENT_MASTER_SECRET, wallet, nonce)`. Only its public half is stored or sent to the browser.
- **The chain decides status.** "Active" and "revoked" are read from the wallet's account contract (`accountHasKey`), and remaining authority from its `spendInfos`.
- **Deterministic decisions.** `lib/agent/decide.ts` is pure and unit-tested. No LLM sits in the execution path.
- **Defence in depth.** Altana's allowlist matches target + selector, not arguments. monera therefore also decodes Textile's approval (spender, amount) and swap (target, value, chain) before signing.

## Run locally

```bash
npm install
```

```bash
cp .env.example .env.local
```

Set `AGENT_MASTER_SECRET` (for example `openssl rand -base64 48`), then:

```bash
npm run dev
```

The site needs outbound access to `api.textilecredit.com`, `forno.celo.org`, `celo-rpc.publicnode.com`, `ethereum-rpc.publicnode.com` and `relay.altana.network`. Passkeys require `localhost` or HTTPS.

## Checks

```bash
npm run typecheck
```

```bash
npm run lint
```

```bash
npm test
```

```bash
npm run build && npm start
```

With the server running on port 3000:

```bash
npm run e2e
```

```bash
npm run x402:wire
```

`npm run e2e:identity` checks that the same wallet comes back after logout, refresh, a browser restart, cleared browser data and on a new device with the synced passkey, and that logging in never creates a wallet.

`e2e` drives a virtual passkey through wallet creation, sign-in, settings, live Textile previews and the live Altana grant quote, on desktop and mobile. `x402:wire` checks that an SDK-signed payment is accepted by monera's merchant on the wire. It needs `MERCHANT_*` set and cannot move funds.

## Deploy to Vercel

1. Import the repo into Vercel (framework: Next.js).
2. **Storage (optional, needed only for background conversion):** Project → Storage → Marketplace → *Upstash Redis* → connect, then redeploy (injects `KV_REST_API_URL` / `KV_REST_API_TOKEN`). Without it, wallet identity, preferences and permissions still survive (passkey + Celo + browser copy, re-verified on Celo), but automatic conversion runs only while monera is open. See *Where data lives* in `docs/INTEGRATION_STATUS.md`.
3. **Environment variables** (Project → Settings → Environment Variables), see `.env.example`:
   - `AGENT_MASTER_SECRET` (required, sensitive)
   - `CRON_SECRET` (required for the cron route)
   - `TEXTILE_API_KEY` (recommended, sensitive)
   - `MERCHANT_SETTLER_KEY` (sensitive) and `MERCHANT_PAY_TO` for the x402 service
4. Deploy. `vercel.json` schedules `/api/agent/tick` once a day (Hobby limit). On Pro you can make it every few minutes.

## Demo script (live)

1. `/start`: create a passkey wallet and pick Nigeria → cNGN.
2. Fund the wallet with ~19 CELO (one-time key registration) and a few USD₮ on Celo.
3. `/agent`: set limits, review the relay's cost quote, then sign with the passkey. The grant tx appears.
4. The permissions panel shows the spend cap, allowlist and expiry, read back from the chain.
5. `/convert` → *Convert now with the agent*. The activity timeline shows the paid x402 check, firm quote, evaluation, approval and swap, each with a Celoscan link.
6. `/agent` → *Run enforcement test*: the account rejects a non-allowlisted call.
7. *Revoke permission* (one passkey-signed tx), then *Prove the revoked agent cannot act*.

`/demo` (not linked from the product) runs the decision engine against scripted responses. Every step there is labelled **Simulated** and has no hash.

## Layout

```
app/                 pages (landing, (app)/dashboard|receive|convert|agent|activity|settings|start, demo) + api/
components/          ui (shadcn-style), layout, wallet, agent, conversion, receiving, activity, landing
lib/altana           server.ts (client, key derivation, on-chain reads) · browser.ts (passkey, grant, revoke) · permissions.ts
lib/textile          RFQ v2 client, zod schemas, rate maths
lib/corridors        registry (data) + live availability
lib/agent            decide.ts (pure engine) · run.ts (orchestrator) · validate.ts (calldata guards) · simulate.ts
lib/x402             merchant (seller), buyer (budgeted), verification service
lib/store            KV (Upstash Redis / file) + typed repositories
lib/security         passkey-based wallet auth
tests/               vitest unit tests · e2e/flow.mjs (Playwright)
```
