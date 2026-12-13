# Exit Radar — Can you actually sell it?

**Paste any Solana wallet. See what its holdings are really worth if you tried to sell.**

**Live demo: https://exit-radar.netlify.app** — click "Active trader wallet" for an instant example report.

Portfolio trackers show *paper value*: amount × last price. For long-tail Solana tokens that number can be fiction — the pool may hold less liquidity than your position. Exit Radar reads a wallet's real on-chain holdings, prices every token with CoinGecko onchain pool data, and estimates the *exit value*: what you would actually receive after slippage, plus a 0–100 **Exit Score** per holding and for the whole wallet.

![Exit Radar report](docs/screenshot-1.png)
![Holdings table](docs/screenshot-2.png)

## What it does

- **Paper value vs exit value** for the whole wallet, and the "paper premium" that evaporates on exit.
- **Exit Score (0–100)** per holding from four CoinGecko onchain signals: aggregate pool reserve depth, position size relative to reserve, 24h volume coverage, and simulated full-exit price impact. Grades: Liquid / OK / Thin / Risky / Trapped.
- **Slippage simulation** for selling 10% / 50% / 100% of each position (constant-product x·y=k estimate against aggregate pool reserves — labelled as a model, not a quote).
- **Verdict + exit watchlist**: a plain-English verdict, the riskiest holdings, and a staged-exit plan per token (largest tranche keeping model impact ≤2%, tranche count, days to exit at ≤10% of daily volume).
- **Compare two wallets** side by side (score, paper premium, illiquid share).
- **Share card**: one-click PNG report card, copyable report link (`?wallet=…`), and a ready-to-post X summary. The live demo auto-scans an example wallet so the full report is visible immediately.
- **Trending Solana pools** live module, same CoinGecko data.
- Read-only by design: no wallet connection, no signature, funds never move. Spam-airdrop wallets (thousands of mints) are capped and labelled.

## How Coingecko API is used

CoinGecko is the data core — every number on the page comes from it:

- `GET /onchain/networks/solana/tokens/multi/{addresses}` — per-token USD price, aggregate pool reserve (`total_reserve_in_usd`), 24h volume, FDV/market cap, name/symbol/image. Batched 30 mints per call, 60s server cache, rate-limit aware retries.
- `GET /onchain/networks/solana/trending_pools` — trending pools module (reserve, volume, 24h change).
- Auth: free Demo plan key via `x-cg-demo-api-key` header, read from the `COINGECKO_DEMO_API_KEY` environment variable only — never in the repo or frontend. A key is required for the onchain endpoints (keyless calls return 401); the free Demo plan is enough — 60s caching keeps a busy demo well inside 10k calls/month.
- Attribution: "Data: CoinGecko API" in the footer, share card, and API responses.

## How Solana is used

- Real on-chain holdings for any address via Solana JSON-RPC: `getBalance` (native SOL) and `getTokenAccountsByOwner` for both the SPL Token and Token-2022 programs, parsed and merged by mint.
- Wrapped SOL mint is used to price native SOL through the same CoinGecko onchain path as every other holding.
- Public RPC endpoints with failover; `SOLANA_RPC_URL` can point to a dedicated endpoint.

## Why this is different

Trackers (Zapper, Birdeye portfolio, explorers) answer "what is it worth?" Exit Radar answers "what would I actually get?" — per-token exitability from pool reserve depth vs position size, a staged-exit plan, and a shareable verdict. It is built for the long tail, where the gap between paper and exit value is the whole story.

## Architecture

```mermaid
flowchart LR
  A[Browser UI<br/>public/index.html] -->|/api/analyze?wallet=| B[Serverless function<br/>Netlify / Vercel / Node]
  B --> C[Solana JSON-RPC<br/>getBalance + getTokenAccountsByOwner<br/>SPL + Token-2022]
  B --> D[CoinGecko Onchain API<br/>tokens/multi + trending_pools<br/>60s cache, Demo key in env]
  B --> E[Exit Score + slippage sim<br/>+ staged-exit plan]
  E --> A
```

Zero dependencies; the same `lib/exit-radar.js` core runs locally, on Netlify Functions, and on Vercel.

## Run it

```bash
cp .env.example .env   # add your free CoinGecko Demo key (optional but recommended)
npm start              # http://localhost:3000
```

No dependencies. Node ≥ 18. On Netlify, deploy as-is (`netlify.toml` + `netlify/functions/`); on Vercel, `public/` is the frontend and `api/` are serverless functions. Either way set `COINGECKO_DEMO_API_KEY` in project environment variables.

## Honest limits

- Slippage is a constant-product estimate against *aggregate* reserves across pools, not a routed DEX quote; concentrated-liquidity pools behave differently.
- Tokens with no CoinGecko market are shown as "no market" and excluded from totals rather than guessed.
- Analysis caps at 240 mints per wallet to respect free-tier quotas; truncation is reported in the summary.

## License

MIT. Built for the CoinGecko Long Tail Hackathon — Analytics, Data & Media track — by [@JackSterling22](https://x.com/JackSterling22). Exit values are model estimates, not financial advice.
