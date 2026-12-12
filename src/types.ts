// Shared types for the Long Tail Radar Agent.
// Shapes mirror the CoinGecko Onchain API (GeckoTerminal) responses so the
// bundled fixtures are drop-in stand-ins for live data.

export type Verdict = "HOT" | "WATCH" | "CAUTION" | "AVOID";

export interface PoolAttributes {
  address: string;
  name: string;
  base_token_price_usd: string | null;
  quote_token_price_usd: string | null;
  base_token_price_native_currency: string | null;
  pool_created_at: string; // ISO
  reserve_in_usd: string;
  fdv_usd: string | null;
  market_cap_usd: string | null;
  price_change_percentage: { h1?: string; h24: string; h6?: string };
  transactions: {
    h1: { buys: number; sells: number; buyers: number; sellers: number };
    h24: { buys: number; sells: number; buyers: number; sellers: number };
  };
  volume_usd: { h1: string; h24: string };
}

export interface TokenRef {
  id: string; // e.g. "solana_<mint>"
  type: string;
}

export interface Pool {
  id: string;
  type: "pool";
  attributes: PoolAttributes;
  relationships: {
    base_token: { data: TokenRef };
    quote_token: { data: TokenRef };
    dex: { data: { id: string; type: string } };
  };
}

export interface TokenInfoAttributes {
  address: string;
  name: string;
  symbol: string;
  image_url?: string;
  coingecko_coin_id?: string | null;
  decimals: number;
  total_supply: string;
  price_usd: string | null;
  fdv_usd: string | null;
  total_reserve_in_usd: string | null;
  volume_24h: string | null;
  market_cap_usd: string | null;
  // Security signals (CoinGecko token info / GT score surface).
  // All optional: live responses vary, fixtures fill them in.
  gt_score?: number | null;
  mint_authority?: string | null; // null = revoked (good)
  freeze_authority?: string | null; // null = revoked (good)
  is_honeypot?: boolean | null;
  buy_tax?: number | null; // percent
  sell_tax?: number | null; // percent
  holder_count?: number | null;
  // Live API nests holder stats; normalized in coingecko.ts.
  holders?: { count?: number; distribution_percentage?: { top_10?: string } } | null;
  top10_share?: number | null;
  websites?: string[];
  twitter_handle?: string | null;
  telegram_handle?: string | null;
}

export interface TokenInfo {
  id: string;
  type: "token";
  attributes: TokenInfoAttributes;
}

export interface TopHolder {
  address: string;
  balance: string;
  percentage: number; // share of supply, 0-100
  is_contract?: boolean;
}

export interface OhlcvPoint {
  timestamp: number; // unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ScoreBreakdown {
  liquidity: number; // 0-30
  holders: number; // 0-25
  momentum: number; // 0-25
  risk: number; // 0-20
  total: number; // 0-100
  verdict: Verdict;
  reasons: string[];
  riskFlags: string[];
}

export interface EvidenceLink {
  label: string;
  url: string;
  kind: "pool" | "holder" | "security" | "price" | "external";
}

export interface ScoredToken {
  tokenAddress: string;
  symbol: string;
  name: string;
  poolAddress: string;
  dex: string;
  priceUsd: number | null;
  liquidityUsd: number;
  volume24hUsd: number;
  fdvUsd: number | null;
  marketCapUsd: number | null;
  priceChange24h: number;
  poolCreatedAt: string;
  score: ScoreBreakdown;
  topHolders: TopHolder[];
  top10Share: number | null;
  holderCount: number | null;
  ohlcv: OhlcvPoint[];
  memo: string;
  evidence: EvidenceLink[];
  scannedAt: string; // ISO
  // Filter flags (see scoring.ts / scanner.ts): stablecoins rank last and
  // tokens without holder data are marked provisional, never HOT/WATCH.
  stablecoin?: boolean;
  dataIncomplete?: boolean;
}

export interface Alert {
  id: string;
  type: "new_hot" | "score_jump" | "risk_flag" | "new_watch";
  tokenAddress: string;
  symbol: string;
  message: string;
  score: number;
  createdAt: string; // ISO
}

export interface ScanResult {
  id: string;
  startedAt: string;
  finishedAt: string;
  mode: "sample" | "live";
  tokens: ScoredToken[];
  alerts: Alert[];
  poolsSeen: number;
}
