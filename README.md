# BlockchainIQ Market Brief for the Vercel AI SDK

A Vercel AI SDK integration that gives a language model a paid superpower: a
`get_market_brief` tool that **buys its own market data** — the BlockchainIQ
market brief — through the x402 protocol on Base, behind a payment guard that
verifies every term of the payment before anything is signed.

Built for the BlockchainIQ *Happy Holidays* build contest, **Vercel AI SDK
slot**. The brief costs **$0.01 USDC per call**. Everything else in this repo
is free to run: the tests never spend money, and a `--dry-run` mode verifies
the live payment challenge without a wallet or a signature.

## Listing Partner attribution

This integration is listed under BlockchainIQ's Listing Partner tag
**anabrous1**. Every request the code sends to the x402 API carries the
header `x-biq-partner: anabrous1`, so paid calls are credited to the
partner (10% of gross, settled monthly in USDC on Base). The full
endpoint catalog — 60 routes with live prices — is at
[blockchainiq.co/api/x402/v1?partner=anabrous1](https://www.blockchainiq.co/api/x402/v1?partner=anabrous1).

## What the assistant does with the data

The brief is more than four prices. Each purchase returns BTC, ETH, SOL and
XRP (price, 24h/7d/30d moves, market-cap rank), the scheduled market events of
the next 48 hours, and BlockchainIQ's risk flags. The tool also computes a
**digest** the model reasons over:

- a **momentum read per coin** from the alignment of the three horizons
  (aligned up/down, rebounding, cooling, mixed),
- **market breadth** (how many of the four coins are up vs down) and the
  biggest 24h mover,
- the **next market-moving event and how many hours away it is**, plus a
  count of high-importance events in the window.

So the assistant's answer visibly changes with the data it bought: it can say
*"SOL is rebounding against a weaker month, breadth is split 2–2, and PPI
lands in about six hours"* — and cite the figures — instead of reciting a
price list. After every answer, the program itself (not the model) prints a
**session cost ledger**: total spent, per-call amounts, and a Basescan link
for each settlement, so the spend is always accounted for outside the model's
narration.

## How a paid call works

```
GET /api/x402/v1            (free catalog — the recipient is anchored here)
GET /api/x402/v1/brief      → 402 + PAYMENT-REQUIRED challenge
payment guard               → verifies every term (below) or refuses
EIP-3009 authorization      → signed once, for exactly the approved terms
GET /api/x402/v1/brief      + PAYMENT-SIGNATURE → 200 + PAYMENT-RESPONSE (tx hash)
```

The payment itself is an x402 v2 `exact` payment on Base
(`eip155:8453`), settled in USDC by BlockchainIQ's facilitator. Payload
construction uses the official `@x402/evm` exact scheme; the guard is ours.

### The payment guard

Nothing is signed until all of these pass — first against the decoded
challenge plus the **live catalog**, then again against the exact EIP-712
typed data at the moment of signing:

1. The challenge must name **exactly the resource we requested**.
2. The catalog's Base payment rail must still point at the recipient this
   integration was built for (`0x617d…7C9e`). If the catalog ever moves, the
   program stops for a human instead of following it.
3. The catalog's listed price for the resource must fit the configured cap
   (default **$0.01**).
4. The challenge must offer the `exact` scheme on **Base**, for the
   **official USDC contract** (`0x8335…2913`), to the catalog's recipient,
   for **exactly the catalog price**, with a validity window of at most
   **300 seconds**, and the EIP-712 domain must be USDC's real one
   (`USD Coin`, version `2`).
5. At signing time, the authorization's recipient, amount, chain, contract
   and validity window are re-checked against the approved terms. Any drift
   aborts the signature.
6. **One authorization per purchase. No retries.** If the paid request fails
   after signing, the program reports it and stops — a second signature is
   never issued automatically, and redirects are never followed anywhere in
   the flow.

## Setup

Prerequisites: **Node.js ≥ 20** and npm.

```bash
git clone <this repo>
cd blockchainiq-vercel-ai-sdk
npm install
cp .env.example .env
```

Then fill in `.env`:

| Variable | What it is |
|---|---|
| `PRIVATE_KEY` | Private key of an EOA on **Base** holding a few cents of **USDC**. Use a throwaway wallet funded with pocket change — it pays $0.01 per brief. |
| `LLM_API_KEY` | API key for any OpenAI-compatible model endpoint. |
| `LLM_BASE_URL` | Endpoint base URL. Default `https://api.openai.com/v1`. Free options: Groq (`https://api.groq.com/openai/v1`) or a local Ollama (`http://localhost:11434/v1`, key can be `ollama`). |
| `LLM_MODEL` | Model id, e.g. `gpt-4o-mini`, `llama-3.3-70b-versatile`, `llama3.1`. |
| `MAX_PAYMENT_ATOMIC` | Optional per-call hard cap in USDC atomic units. Default `10000` ($0.01). The guard refuses any challenge above it. |

`.env` is git-ignored. There are no secrets anywhere in this repository.

## Run it

**1. Verify the live payment terms — spends nothing, needs no wallet:**

```bash
npm run dry-run
```

Expected output (abridged):

```
Payment guard: PASS. The live challenge matches every pinned expectation:
  resource   https://www.blockchainiq.co/api/x402/v1/brief
  catalog    $0.01 per call
  network    eip155:8453
  asset      0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913 (USDC on Base)
  amount     10000 atomic USDC ($0.01)
  payTo      0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e
  timeout    300s max validity
Nothing was signed and nothing was spent.
```

**2. Ask one question (makes one paid call, $0.01):**

```bash
npm start -- --once "How is the crypto market looking right now, and what should I watch in the next 48 hours?"
```

The assistant calls `get_market_brief`, answers from the brief it bought, and
the program then prints the session ledger with the settlement link:

```
Session spend: $0.01 across 1 paid call.
  1. https://www.blockchainiq.co/api/x402/v1/brief — $0.01 to 0x617d… — settlement https://basescan.org/tx/0x…
```

The settlement transaction hash in that ledger line is the on-chain proof of
the paid call.

**3. Or chat interactively:**

```bash
npm start
```

Ask market questions; type `exit` to quit. Each question that needs current
data triggers at most one paid call, and the ledger is printed after every
answer.

## Tests

```bash
npm test          # 31 tests, all offline, all payments mocked
npm run typecheck
npm run check     # both
```

The suite covers the guard (every refusal case: moved recipient, inflated
price, lookalike token, wrong resource, over-long validity window, foreign
EIP-712 domain, signing-time drift), the buying flow end to end with a mocked
fetch and a mocked payload creator (including *"paid request failed after
signing → exactly one payload was created, never two"*), the digest math, and
the tool + ledger wiring. **No test can spend money**: the production payload
creator is never imported by the tests, and there is no signer in the test
process at all.

## Project structure

```
src/
  chat.ts                  CLI demo: --dry-run, --once, interactive chat
  config.ts                pinned, live-verified API facts + env loading
  digest.ts                brief → momentum / breadth / next-event digest
  ledger.ts                session cost ledger with settlement receipts
  errors.ts                GuardError / PaymentError / NetworkError / ConfigError
  tools/
    market-brief.ts        the get_market_brief AI SDK tool
  x402/
    guard.ts               the payment guard (challenge + signing-time layers)
    pay.ts                 catalog → 402 → guard → sign once → paid request
    types.ts               x402 v2 wire types used here
test/                      vitest suites (fixtures mirror the live challenge)
```

## Safety notes

- Fund the payer wallet with pocket change only. At the default cap, the
  worst case per purchase is one cent.
- The wallet needs **USDC on Base**; gas for settlement is handled by the
  facilitator, so the $0.01 is the whole protocol cost of a call.
- If the program ever prints `Payment refused by the guard`, the live terms
  changed — that is the guard doing its job. Read the message; it says which
  term moved.

## Partner listing — the full BlockchainIQ x402 catalogue

This repo is maintained by **Anatha (anabrous1.ai)**, a BlockchainIQ Listing
Partner. Every paid call that carries our partner tag earns a 10% revenue
share, paid monthly in USDC on Base. The tag never changes the price: add
`?partner=anabrous1` to the URL, or send the header
`x-biq-partner: anabrous1`, on any call below. Verify the tag any time at
`GET https://www.blockchainiq.co/api/x402/v1/partner-check?partner=anabrous1`.

The free catalogue itself — every endpoint and price, live — is
`GET https://www.blockchainiq.co/api/x402/v1`. Highlights:

### BIQ Signed Oracle (live on Base mainnet)

- **Signed price — $0.03:**
  `GET https://www.blockchainiq.co/api/x402/v1/oracle/price/{symbol}?partner=anabrous1`
  (`cbBTC` or `WETH`). Returns a BlockchainIQ-signed price report a smart
  contract can verify on Base with the BIQ verifier contract
  (`0x1ab62916a7978d7d700930bc9176533ce16bd330`); each report is also
  co-signed with post-quantum signatures.
- **Public keys — free:** `GET https://www.blockchainiq.co/api/x402/v1/oracle/keys`
- **Daily signed log — free:** `GET https://www.blockchainiq.co/api/x402/v1/oracle/log/{YYYY-MM-DD}`
- **For agents:** the `get_signed_value` tool on the BlockchainIQ MCP server
  (`https://www.blockchainiq.co/api/mcp`), plus the npm packages
  `blockchainiq-x402-agentkit` (Coinbase AgentKit) and `plugin-blockchainiq`
  (ElizaOS).

### Also in the catalogue (tagged calls earn the same 10%)

Market brief ($0.01) · calendar of market-moving events ($0.03) · macro
indicators ($0.05) · event risk ($0.05) · per-chain activity ($0.03) and all
21 chains at once ($0.10) · stablecoin supply, events and history ($0.02) ·
market cap ($0.02) · x402 market index ($0.02) · Cardano data from their own
full node ($0.03–$99) · coin research briefs ($0.05) · reports and dispatches
($0.02–$0.50) · network dashboards ($0.03–$0.50) · membership passes
($25–$990). Free for everyone: the catalogue, a sample brief, the free
dashboards, the oracle keys and daily signed log, and the report, research
and dispatch indexes.

## License

MIT — see `LICENSE`.
