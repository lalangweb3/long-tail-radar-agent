# Long Tail Radar Agent

An AI agent that scans Solana **long-tail tokens 24/7** via the [CoinGecko API](https://www.coingecko.com/en/api), scores each token transparently, and surfaces **evidence-backed due-diligence memos + alerts** — so a trader can see *why* a token scores the way it does, and trace every number back to its source.

Built for the **CoinGecko "Long Tail" Hackathon** (AI Agents track, Superteam Earn). The live demo runs on **real CoinGecko data**: https://long-tail-radar-agent.vercel.app — SAMPLE_MODE with bundled fixtures is only the no-key fallback for local runs.

> **Data by CoinGecko API** — attribution appears on every screen that shows data.

## Live demo

**https://long-tail-radar-agent.vercel.app** — Radar Board, token detail with Evidence Drawer, and the alerts feed, all on live CoinGecko data.

![Radar Board](docs/screenshots/board.png)
![Token detail with Evidence Drawer](docs/screenshots/detail.png)
![Alerts feed](docs/screenshots/alerts.png)

## How it works

Every 15 minutes the agent:

1. **Discovers** — pulls new Solana pools (`new_pools`) + trending pools (`trending_pools`), plus the `megafilter` screener when running on an Analyst key.
2. **Enriches** — for the top-N pools, fetches token info (security signals: mint/freeze authority, taxes, honeypot), top holders, and 48h OHLCV.
3. **Scores** — computes a transparent **Radar Score 0–100** (see below) + verdict + a plain-language memo.
4. **Alerts** — new HOT tokens, score jumps ≥ 15 points, and risk flags (e.g. honeypot) are stored and optionally pushed to a webhook / Telegram.
5. **Serves** — a dark-mode, mobile-first dashboard (Radar Board, token detail, watchlist, alerts feed).

### Radar Score (transparent, auditable)

| Pillar | Max | What it measures |
|---|---|---|
| Liquidity | 30 | Log-scale of pool reserves (60%) + 24h volume (40%) |
| Holders | 25 | Inverse top-10 concentration (70%) + holder count (30%) |
| Momentum | 25 | 24h price change (60%) + volume strength vs liquidity (40%) |
| Risk | 20 | Starts at 20, subtracts for live mint/freeze authority, honeypot flag, transfer tax, young pool |

**Verdicts:** ≥ 75 **HOT** · 50–74 **WATCH** · 25–49 **CAUTION** · < 25 **AVOID**.

### Evidence Drawer (the unique feature)

Click any token → the memo's **every number links to its source**: the pool on GeckoTerminal, the token on Solscan, the swap on Jupiter, and the exact CoinGecko endpoint the figure came from (liquidity, top-10 holders, mint/freeze status). *Every number traceable to data* — exactly what the judges ask for.

## How CoinGecko API is used

CoinGecko data is the core of the product — every score, memo and alert is derived from it:

| Endpoint | Use |
|---|---|
| `GET /onchain/networks/solana/new_pools` | Discovery: freshly created Solana pools |
| `GET /onchain/networks/solana/trending_pools` | Discovery: pools gaining traction |
| `GET /onchain/pools/megafilter` | Screener (Analyst): min liquidity / age filters |
| `GET /onchain/networks/solana/tokens/{address}/info` | Token security: mint/freeze authority, taxes, honeypot, GT score |
| `GET /onchain/networks/solana/tokens/{address}/top_holders` | Holder concentration (top-10 share) |
| `GET /onchain/networks/solana/pools/{address}/ohlcv/{timeframe}` | 48h price chart in token detail |
| `GET /onchain/simple/networks/solana/token_price/{addresses}` | Batch price refresh |
| `GET /coins/top_gainers_losers` | Market context |
| `GET /search/trending` | Market context |

Rate limits are respected with a token-bucket queue + exponential backoff on 429/5xx (Demo 30 calls/min, Analyst 500/min). No key is ever committed — keys live only in `.env` / host env vars.

## How Solana is used

- **Onchain data is the product's core**: every scanned pool/token is Solana onchain data from CoinGecko's Onchain API.
- **Wallet connect**: Phantom (injected provider) — connect to keep a **personal watchlist per wallet**. Ownership is verified by **signing a message only — no transaction, no mainnet spend, ever**.
- **Explorer + swap links**: every token links to Solscan and to a Jupiter swap (`jup.ag/swap/SOL-<mint>`).

## Run it

```bash
git clone https://github.com/lalangweb3/long-tail-radar-agent
cd long-tail-radar-agent
cp .env.example .env   # fill COINGECKO_API_KEY to go live; leave empty for SAMPLE_MODE
npm install
npm run build
npm start              # http://localhost:3000
```

- `npm run scan` — run one scan and exit.
- `npm test` — (placeholder) unit checks for the scorer run via `node --test`.

### Environment

| Variable | Default | Meaning |
|---|---|---|
| `COINGECKO_API_KEY` | *(empty → SAMPLE_MODE)* | Demo or Analyst key |
| `COINGECKO_API_TYPE` | `demo` | `demo` → `api.coingecko.com`, `pro` → `pro-api.coingecko.com` |
| `PORT` / `HOST` | `3000` / `0.0.0.0` | Server bind |
| `SCAN_INTERVAL_MINUTES` | `15` | Scan loop interval |
| `SCAN_TOP_N` | `12` | Pools enriched per scan |
| `ALERT_WEBHOOK_URL` | — | Generic webhook for alerts (optional) |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` | — | Telegram alerts (optional) |

### API

| Endpoint | Description |
|---|---|
| `GET /api/health` | Liveness + mode |
| `GET /api/status` | Mode, last scan, next scan ETA |
| `GET /api/radar` | Latest ranked tokens |
| `GET /api/token/:address` | Full scored token (memo, OHLCV, holders, evidence) |
| `GET /api/alerts` | Alert feed |
| `POST /api/scan` | Trigger a scan now |
| `GET /api/market` | Top gainers/losers + trending (CoinGecko) |

## Architecture

```
src/
  server.ts    — single Node http server: static dashboard + JSON API + scheduler
  scanner.ts   — 15-min loop: discover → enrich → score → alerts → store
  scoring.ts   — Radar Score + verdicts + memo builder (pure, testable)
  coingecko.ts — CoinGecko client: rate-limit queue, backoff, SAMPLE_MODE fixtures
  store.ts     — JSON-on-disk scan store (data/scans.json) + in-memory cache
  config.ts    — env loading (never commits secrets)
public/        — dashboard (vanilla JS, dark mode, mobile-first)
fixtures/      — sample CoinGecko-shaped responses for keyless demo/testing
```

Single server, no heavy framework, no database — designed for the Render free tier (cold start ~50s is acceptable for the demo). State is plain JSON on disk.

## Deploy

**Render (recommended):** create a free Web Service from this repo — `render.yaml` is included (Node, `npm install && npm run build`, `npm start`). No card required on the free tier.

**Vercel (fallback):** `vercel.json` maps `/api/*` to the serverless entry and serves `public/` statically.

## What was built during the hackathon (since 1 Dec 2026)

This project was built from scratch for the CoinGecko Long Tail Hackathon (2 Dec 2026): CoinGecko client + scoring engine + scan loop + dashboard + Evidence Drawer + Phantom watchlist + sample-mode fixtures. No pre-existing code was reused.

## Disclaimer

Scores and memos are informational only, based on public API data at scan time. Not financial advice. Always verify the evidence links before any decision.

## License

MIT — see [LICENSE](LICENSE).
