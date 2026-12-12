import { COINGECKO_BASE, COINGECKO_HEADER, RATE_LIMIT_PER_MIN, config } from "./config";
import type { OhlcvPoint, Pool, TokenInfo, TopHolder } from "./types";

/**
 * CoinGecko client.
 *
 * - Live mode: real HTTP calls to the CoinGecko Onchain API with a
 *   token-bucket rate limiter (Demo 30/min, Analyst 500/min) and
 *   exponential backoff on 429 / 5xx.
 * - Sample mode (no COINGECKO_API_KEY): serves the bundled fixtures in
 *   fixtures/ so the agent + dashboard run end-to-end with zero setup.
 *   Flip to live by filling .env — no code change needed.
 */

// Sample data lives in ./fixtures (generated from fixtures/*.json by
// `npm run fixtures`) so it is part of the compiled JS. Loading the JSON
// from disk does not work on Vercel: the serverless bundle is flat
// (dist/ is stripped) and neither dynamic file reads nor static require()
// of the JSON resolve correctly in the lambda.
import {
  newPools as newPoolsData,
  ohlcv as ohlcvData,
  searchTrending as searchTrendingData,
  tokenInfo as tokenInfoData,
  tokenPrice as tokenPriceData,
  topGainersLosers as topGainersLosersData,
  topHolders as topHoldersData,
  trendingPools as trendingPoolsData,
} from "./fixtures";

const newPoolsFixture = newPoolsData as unknown as PoolListResponse;
const trendingPoolsFixture = trendingPoolsData as unknown as PoolListResponse;
const tokenInfoFixture = tokenInfoData as unknown as { data: TokenInfo[] };
const topHoldersFixture = topHoldersData as unknown as Record<string, TopHolder[]>;
const ohlcvFixture = ohlcvData as unknown as Record<string, Array<[number, number, number, number, number, number]>>;
const tokenPriceFixture = tokenPriceData as unknown as Record<string, string>;
const topGainersLosersFixture = topGainersLosersData as unknown;
const searchTrendingFixture = searchTrendingData as unknown;

/** Simple token-bucket limiter: at most RATE_LIMIT_PER_MIN calls per minute. */
class RateLimiter {
  private tokens: number;
  private lastRefill = Date.now();
  private readonly perMin: number;

  constructor(perMin: number) {
    this.perMin = perMin;
    this.tokens = perMin;
  }

  async acquire(): Promise<void> {
    for (;;) {
      const now = Date.now();
      const elapsedMin = (now - this.lastRefill) / 60000;
      if (elapsedMin > 0) {
        this.tokens = Math.min(this.perMin, this.tokens + elapsedMin * this.perMin);
        this.lastRefill = now;
      }
      if (this.tokens >= 1) {
        this.tokens -= 1;
        return;
      }
      const waitMs = Math.ceil(((1 - this.tokens) / this.perMin) * 60000);
      await new Promise((r) => setTimeout(r, Math.min(waitMs, 5000)));
    }
  }
}

const limiter = new RateLimiter(RATE_LIMIT_PER_MIN);

async function httpGet<T>(pathSuffix: string): Promise<T> {
  const url = `${COINGECKO_BASE}${pathSuffix}`;
  let attempt = 0;
  for (;;) {
    await limiter.acquire();
    const res = await fetch(url, { headers: { [COINGECKO_HEADER]: config.apiKey, accept: "application/json" } });
    if (res.status === 429 || res.status >= 500) {
      attempt += 1;
      if (attempt > 5) throw new Error(`CoinGecko ${res.status} after ${attempt} attempts on ${pathSuffix}`);
      const backoff = Math.min(1000 * 2 ** attempt, 30000);
      await new Promise((r) => setTimeout(r, backoff));
      continue;
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`CoinGecko ${res.status} on ${pathSuffix}: ${body.slice(0, 200)}`);
    }
    return (await res.json()) as T;
  }
}

// --- Response envelopes (CoinGecko Onchain API) ---

interface PoolListResponse {
  data: Pool[];
}
interface TokenInfoResponse {
  data: TokenInfo;
}
interface TopHoldersResponse {
  data: Array<{ id: string; type: string; attributes: TopHolder }>;
}
interface OhlcvResponse {
  data: { attributes: { ohlcv_list: Array<[number, number, number, number, number, number]> } };
}

export class CoinGeckoClient {
  readonly mode: "sample" | "live" = config.sampleMode ? "sample" : "live";

  /** New pools on Solana, most recent first. */
  async newPools(): Promise<Pool[]> {
    if (this.mode === "sample") return newPoolsFixture.data;
    return (await httpGet<PoolListResponse>("/onchain/networks/solana/new_pools")).data;
  }

  /** Trending pools on Solana. */
  async trendingPools(): Promise<Pool[]> {
    if (this.mode === "sample") return trendingPoolsFixture.data;
    return (await httpGet<PoolListResponse>("/onchain/networks/solana/trending_pools")).data;
  }

  /**
   * Megafilter screener (Analyst-only endpoint). In sample mode it returns
   * the same fixture pool set filtered by the same rules, so the code path
   * is exercised identically.
   */
  async megafilter(minLiquidityUsd = 10000): Promise<Pool[]> {
    if (this.mode === "sample") {
      const all = newPoolsFixture.data;
      return all.filter((p) => parseFloat(p.attributes.reserve_in_usd || "0") >= minLiquidityUsd);
    }
    const qs = new URLSearchParams({
      networks: "solana",
      reserve_in_usd_min: String(minLiquidityUsd),
      sort: "reserve_in_usd_desc",
    });
    return (await httpGet<PoolListResponse>(`/onchain/pools/megafilter?${qs}`)).data;
  }

  /** Token info (incl. security signals: mint/freeze authority, taxes). */
  async tokenInfo(address: string): Promise<TokenInfo | null> {
    if (this.mode === "sample") {
      const all = tokenInfoFixture.data;
      return all.find((t) => t.attributes.address === address) ?? null;
    }
    try {
      const info = (await httpGet<TokenInfoResponse>(`/onchain/networks/solana/tokens/${address}/info`)).data;
      // Live API encodes security fields as "yes"/"no"/"unknown" strings —
      // "unknown" is truthy, so normalize before scoring ever sees them.
      const a = info.attributes as unknown as Record<string, unknown>;
      const yesNo = (v: unknown) => (v === true || v === "yes" ? true : v === false || v === "no" ? false : null);
      a.is_honeypot = yesNo(a.is_honeypot);
      a.mint_authority = yesNo(a.mint_authority) ? "live" : null;
      a.freeze_authority = yesNo(a.freeze_authority) ? "live" : null;
      const holders = a.holders as { count?: number; distribution_percentage?: { top_10?: string } } | undefined;
      if (holders?.count != null) a.holder_count = holders.count;
      const top10 = holders?.distribution_percentage?.top_10;
      if (top10 != null) a.top10_share = parseFloat(top10);
      return info;
    } catch (e) {
      console.warn(`tokenInfo ${address} failed:`, (e as Error).message);
      return null;
    }
  }

  /** Top holders of a token. */
  async topHolders(address: string): Promise<TopHolder[]> {
    if (this.mode === "sample") {
      const all = topHoldersFixture;
      return all[address] ?? [];
    }
    try {
      const res = await httpGet<TopHoldersResponse>(`/onchain/networks/solana/tokens/${address}/top_holders`);
      return res.data.map((d) => d.attributes);
    } catch (e) {
      console.warn(`topHolders ${address} failed:`, (e as Error).message);
      return [];
    }
  }

  /** OHLCV candles for a pool. timeframe: minute|hour|day (e.g. "hour"). */
  async poolOhlcv(poolAddress: string, timeframe = "hour", limit = 48): Promise<OhlcvPoint[]> {
    if (this.mode === "sample") {
      const all = ohlcvFixture;
      const list = all[poolAddress] ?? [];
      return list.slice(-limit).map(([timestamp, open, high, low, close, volume]) => ({ timestamp, open, high, low, close, volume }));
    }
    try {
      const res = await httpGet<OhlcvResponse>(
        `/onchain/networks/solana/pools/${poolAddress}/ohlcv/${timeframe}?limit=${limit}`,
      );
      return res.data.attributes.ohlcv_list.map(([timestamp, open, high, low, close, volume]) => ({
        timestamp,
        open,
        high,
        low,
        close,
        volume,
      }));
    } catch (e) {
      console.warn(`poolOhlcv ${poolAddress} failed:`, (e as Error).message);
      return [];
    }
  }

  /** Batch token prices (up to 30 Demo / 50 Analyst per request). */
  async tokenPrices(addresses: string[]): Promise<Record<string, string>> {
    if (this.mode === "sample") {
      return tokenPriceFixture;
    }
    const joined = addresses.join("%2C");
    const res = await httpGet<{ data: { attributes: { token_prices: Record<string, string> } } }>(
      `/onchain/simple/networks/solana/token_price/${joined}`,
    );
    return res.data.attributes.token_prices;
  }

  /** Top gainers / losers across CoinGecko (market context). */
  async topGainersLosers(): Promise<unknown> {
    if (this.mode === "sample") return topGainersLosersFixture;
    return httpGet("/coins/top_gainers_losers?vs_currency=usd&duration=24h");
  }

  /** Trending search terms / coins (market context). */
  async searchTrending(): Promise<unknown> {
    if (this.mode === "sample") return searchTrendingFixture;
    return httpGet("/search/trending");
  }
}
