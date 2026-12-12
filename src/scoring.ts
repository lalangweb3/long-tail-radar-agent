import type { Pool, ScoreBreakdown, TokenInfo, TopHolder, Verdict } from "./types";

/**
 * Radar Score — transparent, documented scoring (see README).
 *
 *  - Liquidity  30 pts — log scale of pool reserves + 24h volume.
 *  - Holders    25 pts — inverse top-10 concentration + holder count.
 *  - Momentum   25 pts — 24h price change + volume strength.
 *  - Risk       20 pts — mint/freeze authority, taxes/honeypot, pool age.
 *
 * Verdicts: >=75 HOT · 50-74 WATCH · 25-49 CAUTION · <25 AVOID.
 */

export function verdictFor(total: number): Verdict {
  if (total >= 75) return "HOT";
  if (total >= 50) return "WATCH";
  if (total >= 25) return "CAUTION";
  return "AVOID";
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/** Log-scale helper: maps value in [min, max] (log10) to [0, 1]. */
function logScale(value: number, min: number, max: number): number {
  if (value <= 0) return 0;
  return clamp((Math.log10(value) - Math.log10(min)) / (Math.log10(max) - Math.log10(min)), 0, 1);
}

export interface ScoreInputs {
  pool: Pool;
  info: TokenInfo | null;
  topHolders: TopHolder[];
}

export function scoreToken({ pool, info, topHolders }: ScoreInputs): ScoreBreakdown {
  const reasons: string[] = [];
  const riskFlags: string[] = [];
  const a = pool.attributes;
  const liquidityUsd = parseFloat(a.reserve_in_usd || "0");
  const volume24h = parseFloat(a.volume_usd?.h24 || "0");
  const priceChange24h = parseFloat(a.price_change_percentage?.h24 || "0");
  const poolAgeHours = Math.max(0, (Date.now() - new Date(a.pool_created_at).getTime()) / 3600000);

  // --- Liquidity (30): reserves count 60%, volume 40% ---
  const liqPart = logScale(liquidityUsd, 1_000, 5_000_000) * 18;
  const volPart = logScale(volume24h, 500, 2_000_000) * 12;
  const liquidity = Math.round((liqPart + volPart) * 10) / 10;
  if (liquidityUsd >= 500_000) reasons.push(`Deep liquidity $${fmt(liquidityUsd)}`);
  else if (liquidityUsd < 10_000) {
    reasons.push(`Thin liquidity $${fmt(liquidityUsd)} — easy to move`);
    riskFlags.push("low-liquidity");
  }

  // --- Holders (25): top-10 concentration (70%) + holder count (30%) ---
  const top10 = topHolders.length > 0
    ? topHolders.slice(0, 10).reduce((s, h) => s + (h.percentage || 0), 0)
    : (info?.attributes.top10_share ?? 0);
  const concentrationPart = (1 - clamp(top10 / 100, 0, 1)) * 17.5;
  const holderCount = info?.attributes.holder_count ?? null;
  const countPart = holderCount == null ? 3.75 : logScale(holderCount, 10, 50_000) * 7.5;
  const holders = Math.round((concentrationPart + countPart) * 10) / 10;
  if (top10 > 0) {
    if (top10 >= 60) {
      reasons.push(`Top-10 holders control ${top10.toFixed(1)}% — concentrated`);
      riskFlags.push("holder-concentration");
    } else if (top10 <= 25) reasons.push(`Well spread: top-10 hold ${top10.toFixed(1)}%`);
  }

  // --- Momentum (25): price move (60%) + volume strength (40%) ---
  const pricePart = clamp((priceChange24h + 30) / 130, 0, 1) * 15; // -30% -> 0, +100% -> 15
  const volStrength = volume24h > 0 && liquidityUsd > 0 ? volume24h / liquidityUsd : 0;
  const volPart2 = logScale(Math.max(volStrength, 0.001), 0.01, 3) * 10;
  const momentum = Math.round((pricePart + volPart2) * 10) / 10;
  if (priceChange24h >= 50) reasons.push(`Strong 24h momentum +${priceChange24h.toFixed(1)}%`);
  else if (priceChange24h <= -20) {
    reasons.push(`Down ${priceChange24h.toFixed(1)}% in 24h`);
    riskFlags.push("downtrend");
  }

  // --- Risk (20): start full, subtract for each live risk ---
  let risk = 20;
  const sec = info?.attributes;
  if (sec?.mint_authority) {
    risk -= 6;
    riskFlags.push("mint-authority-live");
    reasons.push("Mint authority still live — supply can inflate");
  }
  if (sec?.freeze_authority) {
    risk -= 5;
    riskFlags.push("freeze-authority-live");
    reasons.push("Freeze authority still live — holders can be frozen");
  }
  if (sec?.is_honeypot) {
    risk -= 8;
    riskFlags.push("honeypot");
    reasons.push("Honeypot flag raised by token security data");
  }
  const buyTax = sec?.buy_tax ?? 0;
  const sellTax = sec?.sell_tax ?? 0;
  if (buyTax > 0 || sellTax > 0) {
    risk -= Math.min(4, (buyTax + sellTax) / 2);
    riskFlags.push("transfer-tax");
    reasons.push(`Transfer tax buy ${buyTax}% / sell ${sellTax}%`);
  }
  if (poolAgeHours < 6) {
    risk -= 4;
    riskFlags.push("very-new-pool");
    reasons.push(`Pool only ${poolAgeHours.toFixed(1)}h old — unproven`);
  } else if (poolAgeHours < 24) {
    risk -= 2;
    riskFlags.push("new-pool");
    reasons.push(`Pool ${poolAgeHours.toFixed(1)}h old`);
  }
  risk = Math.max(0, Math.round(risk * 10) / 10);
  if (riskFlags.length === 0) reasons.push("No major risk flags: authorities revoked, no tax");

  const total = Math.round((liquidity + holders + momentum + risk) * 10) / 10;
  return { liquidity, holders, momentum, risk, total, verdict: verdictFor(total), reasons, riskFlags };
}

/**
 * Stablecoin detection — by symbol/name ONLY, never by price.
 * A price-based check would false-positive on tokens that happen to trade
 * near $1 (e.g. a token priced $1.0002 that is not a stablecoin).
 */
const STABLECOIN_SYMBOLS = new Set([
  "USD", "USDC", "USDT", "DAI", "USDS", "USD1", "USDE", "USDD", "PYUSD",
  "FDUSD", "TUSD", "EURC", "EURS", "SLUSD", "GUSD", "USDP", "USDJ", "FRAX",
  "LUSD", "MIM", "OUSD", "BUSD", "UST", "USTC", "SUSD", "USDN", "USDB",
  "USDX", "AUSD", "XUSD", "ZUSD", "USDK", "USDA", "USDO", "USDG", "EUSD",
  "CUSD", "DUSD", "HUSD", "PAX", "USDP",
]);

export function isStablecoin(symbol: string, name: string): boolean {
  const sym = (symbol || "").trim().toUpperCase();
  if (STABLECOIN_SYMBOLS.has(sym)) return true;
  const n = (name || "").toUpperCase();
  // "… USD" / "… STABLECOIN" as whole words in the token name.
  return /\bUSD\b/.test(n) || /\bSTABLECOIN\b/.test(n) || /\bUS DOLLAR\b/.test(n);
}

/** Holder data counts as present when the top-holders list is non-empty
 *  or a holder count was returned. Empty top_holders + null count = no data. */
export function hasHolderData(topHolders: TopHolder[], holderCount: number | null): boolean {
  return (topHolders?.length ?? 0) > 0 || holderCount != null;
}

export function fmt(n: number): string {  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return n.toFixed(0);
}

/** One-paragraph due-diligence memo, grounded in the scored numbers. */
export function buildMemo(args: {
  symbol: string;
  name: string;
  score: ScoreBreakdown;
  liquidityUsd: number;
  volume24hUsd: number;
  priceChange24h: number;
  top10Share: number | null;
  holderCount: number | null;
  poolAgeHours: number;
  dex: string;
}): string {
  const s = args;
  const lines = [
    `${s.name} (${s.symbol}) scores ${s.score.total}/100 — ${s.score.verdict} — on ${s.dex}, ` +
      `with $${fmt(s.liquidityUsd)} liquidity and $${fmt(s.volume24hUsd)} 24h volume ` +
      `(${s.priceChange24h >= 0 ? "+" : ""}${s.priceChange24h.toFixed(1)}% in 24h).`,
  ];
  if (s.top10Share != null) {
    lines.push(
      s.top10Share >= 60
        ? `Holder risk is the main concern: the top 10 wallets hold ${s.top10Share.toFixed(1)}% of supply.`
        : `Distribution looks reasonable: the top 10 wallets hold ${s.top10Share.toFixed(1)}% of supply.`,
    );
  }
  if (s.holderCount != null) lines.push(`Roughly ${fmt(s.holderCount)} holders.`);
  lines.push(
    s.poolAgeHours < 24
      ? `The pool is young (${s.poolAgeHours.toFixed(1)}h), so treat the score as provisional.`
      : `The pool is ${Math.round(s.poolAgeHours / 24)} days old.`,
  );
  if (s.score.riskFlags.length > 0) {
    lines.push(`Risk flags: ${s.score.riskFlags.join(", ")}.`);
  } else {
    lines.push("No major risk flags detected in the available security data.");
  }
  lines.push(
    s.score.verdict === "HOT"
      ? "Worth a closer look — but verify the evidence links before any decision."
      : s.score.verdict === "WATCH"
        ? "Worth watching; re-check after the next scan for score movement."
        : s.score.verdict === "CAUTION"
          ? "Proceed only with extra diligence; the evidence drawer shows why."
          : "Avoid for now — the data does not support this token.",
  );
  return lines.join(" ");
}
