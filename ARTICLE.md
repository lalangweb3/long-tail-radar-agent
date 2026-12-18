# Building Long Tail Radar Agent: an AI scout for Solana's long tail

*By lalangweb3 — built for the CoinGecko "Long Tail" Hackathon (AI Agents track)*

**Live demo:** https://long-tail-radar-agent.vercel.app
**Code:** https://github.com/lalangweb3/long-tail-radar-agent

## The problem

Every day, hundreds of new tokens launch on Solana. Most die within hours. A few run. The hard part is not finding new tokens — it is knowing, fast, which ones deserve a second look and which ones are traps: honeypots, live mint authority, a top-10 holder set that owns everything.

Doing that due diligence by hand for every new pool is impossible. So I built an agent that does it continuously and, more importantly, shows its work.

## What I built

**Long Tail Radar Agent** scans Solana long-tail tokens 24/7 using the CoinGecko API, scores each token transparently, and surfaces evidence-backed memos and alerts. Every 15 minutes it:

1. **Discovers** new and trending Solana pools via CoinGecko's Onchain API (`new_pools`, `trending_pools`, and the `megafilter` screener).
2. **Enriches** the top pools with token security signals (mint/freeze authority, taxes, honeypot flags), top-holder concentration, and 48h OHLCV.
3. **Scores** each token 0–100 across four auditable pillars: Liquidity (30), Holders (25), Momentum (25), and Risk (20). Verdicts run from HOT (≥75) down to AVOID (<25).
4. **Alerts** on new HOT tokens, score jumps of 15+ points, and risk flags.
5. **Serves** a dark, mobile-first dashboard: Radar Board, token detail, watchlist, and alerts feed.

The feature I care about most is the **Evidence Drawer**: click any token and every number in its memo links back to its source — the pool on GeckoTerminal, the token on Solscan, the swap on Jupiter, and the exact CoinGecko endpoint the figure came from. A score you cannot audit is just an opinion with decimals.

Solana is woven in, not bolted on: the scanned data is Solana onchain data, every token links to Solscan and a Jupiter swap, and you can connect a Phantom wallet to keep a personal watchlist — verified by signing a message only, never a transaction.

## Lessons from building it

**Live data changes everything.** The first version ran on bundled sample fixtures. The moment the real CoinGecko key went in, the radar filled with 60 real pools, 12 tokens, and 23 alerts — and immediately exposed a flaw: a stablecoin flagged as a honeypot sat at the top of the board. Real data finds your bugs faster than any test suite. I added spoof/stablecoin filtering before the demo.

**Respect the rate limit, design for it.** CoinGecko's limits (Demo 30 calls/min, Analyst 500/min) shaped the architecture: a token-bucket queue with exponential backoff on 429/5xx, batch price refresh, and enrichment only for the top-N pools. The agent degrades gracefully instead of hammering the API.

**Transparency is the product.** Traders do not need another black-box "AI score." They need to see *why*. Publishing the exact scoring formula and linking every input to its source turned the memo from marketing into evidence.

**Ship the fallback.** With no API key, the app runs in SAMPLE_MODE on fixtures, so anyone can clone, run, and evaluate it in minutes. Keys live only in environment variables — never in the repo.

## What I would tell the next builder

Start from the data, not the dashboard. Pick the endpoints that answer your user's real question, design around their rate limits, and make every output traceable to a source. If your agent's reasoning cannot be audited, it will not be trusted — and in crypto, trust is the whole game.

*Data by CoinGecko API. Built solo for the Long Tail Hackathon; demo video and full scoring details are in the repo.*
