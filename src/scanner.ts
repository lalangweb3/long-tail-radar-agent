import { CoinGeckoClient } from "./coingecko";
import { config } from "./config";
import { buildMemo, fmt, hasHolderData, isStablecoin, scoreToken } from "./scoring";
import { store } from "./store";
import type { Alert, EvidenceLink, Pool, ScanResult, ScoredToken } from "./types";

const client = new CoinGeckoClient();

function evidenceFor(token: ScoredToken, pool: Pool): EvidenceLink[] {
  const mint = token.tokenAddress;
  const links: EvidenceLink[] = [
    { label: "Pool on GeckoTerminal", url: `https://www.geckoterminal.com/solana/pools/${pool.attributes.address}`, kind: "pool" },
    { label: "Token on Solscan", url: `https://solscan.io/token/${mint}`, kind: "external" },
    { label: "Swap on Jupiter", url: `https://jup.ag/swap/SOL-${mint}`, kind: "external" },
    { label: "Liquidity source: CoinGecko new_pools / trending_pools", url: "https://www.coingecko.com/en/api", kind: "price" },
    { label: "Holders source: CoinGecko token top_holders", url: "https://www.coingecko.com/en/api", kind: "holder" },
    { label: "Security source: CoinGecko token info (mint/freeze authority)", url: "https://www.coingecko.com/en/api", kind: "security" },
  ];
  return links;
}

function mintOf(pool: Pool): string {
  return pool.relationships.base_token.data.id.replace(/^solana_/, "");
}

async function enrich(pool: Pool): Promise<ScoredToken> {
  const mint = mintOf(pool);
  const [info, topHolders, ohlcv] = await Promise.all([
    client.tokenInfo(mint),
    client.topHolders(mint),
    client.poolOhlcv(pool.attributes.address, "hour", 48),
  ]);

  const score = scoreToken({ pool, info, topHolders });
  const top10Share =
    topHolders.length > 0
      ? Math.round(topHolders.slice(0, 10).reduce((s, h) => s + (h.percentage || 0), 0) * 10) / 10
      : (info?.attributes.top10_share ?? null);
  const a = pool.attributes;
  const liquidityUsd = parseFloat(a.reserve_in_usd || "0");
  const volume24hUsd = parseFloat(a.volume_usd?.h24 || "0");
  const priceChange24h = parseFloat(a.price_change_percentage?.h24 || "0");
  const poolAgeHours = Math.max(0, (Date.now() - new Date(a.pool_created_at).getTime()) / 3600000);
  const symbol = info?.attributes.symbol ?? a.name.split("/")[0].trim();
  const name = info?.attributes.name ?? a.name;

  // Filter flags: stablecoins rank last; tokens without holder data are
  // provisional — never HOT/WATCH at the top. Score total is left untouched
  // for transparency; only the verdict is capped and a flag is added.
  const stablecoin = isStablecoin(symbol, name);
  const dataIncomplete = !hasHolderData(topHolders, info?.attributes.holder_count ?? null);
  if (dataIncomplete) {
    if (!score.riskFlags.includes("incomplete-data")) score.riskFlags.push("incomplete-data");
    score.reasons.push("Holder data unavailable — score is provisional");
    if (score.verdict === "HOT" || score.verdict === "WATCH") score.verdict = "CAUTION";
  }

  const token: ScoredToken = {
    tokenAddress: mint,
    symbol,
    name,
    poolAddress: a.address,
    dex: pool.relationships.dex.data.id,
    priceUsd: a.base_token_price_usd ? parseFloat(a.base_token_price_usd) : null,
    liquidityUsd,
    volume24hUsd,
    fdvUsd: a.fdv_usd ? parseFloat(a.fdv_usd) : null,
    marketCapUsd: a.market_cap_usd ? parseFloat(a.market_cap_usd) : null,
    priceChange24h,
    poolCreatedAt: a.pool_created_at,
    score,
    topHolders: topHolders.slice(0, 10),
    top10Share,
    holderCount: info?.attributes.holder_count ?? null,
    ohlcv,
    memo: "",
    evidence: [],
    scannedAt: new Date().toISOString(),
    stablecoin,
    dataIncomplete,
  };
  token.memo = buildMemo({
    symbol,
    name,
    score,
    liquidityUsd,
    volume24hUsd,
    priceChange24h,
    top10Share,
    holderCount: token.holderCount,
    poolAgeHours,
    dex: token.dex,
  });
  token.evidence = evidenceFor(token, pool);
  return token;
}

/** Derive alerts by comparing this scan with the previous one. */
function deriveAlerts(tokens: ScoredToken[], prevScores: Map<string, number>): Alert[] {
  const alerts: Alert[] = [];
  const now = new Date().toISOString();
  for (const t of tokens) {
    const prev = prevScores.get(t.tokenAddress);
    if (prev === undefined) {
      // No new_hot/new_watch for stablecoins or tokens without holder data —
      // their scores are provisional. risk_flag alerts still fire for all.
      if (!t.stablecoin && !t.dataIncomplete) {
        if (t.score.total >= 75) {
          alerts.push({ id: `a-${Date.now()}-${t.tokenAddress.slice(0, 8)}`, type: "new_hot", tokenAddress: t.tokenAddress, symbol: t.symbol, message: `New HOT token: ${t.symbol} scored ${t.score.total}/100 on first sighting.`, score: t.score.total, createdAt: now });
        } else if (t.score.total >= 50) {
          alerts.push({ id: `a-${Date.now()}-${t.tokenAddress.slice(0, 8)}`, type: "new_watch", tokenAddress: t.tokenAddress, symbol: t.symbol, message: `New token on watch: ${t.symbol} scored ${t.score.total}/100 (${t.score.verdict}).`, score: t.score.total, createdAt: now });
        }
      }
    } else if (t.score.total - prev >= 15) {
      alerts.push({ id: `a-${Date.now()}-${t.tokenAddress.slice(0, 8)}`, type: "score_jump", tokenAddress: t.tokenAddress, symbol: t.symbol, message: `${t.symbol} jumped ${prev} → ${t.score.total} (+${(t.score.total - prev).toFixed(0)}).`, score: t.score.total, createdAt: now });
    }
    if (t.score.riskFlags.includes("honeypot")) {
      alerts.push({ id: `a-${Date.now()}-hp-${t.tokenAddress.slice(0, 8)}`, type: "risk_flag", tokenAddress: t.tokenAddress, symbol: t.symbol, message: `Risk flag: ${t.symbol} flagged as a possible honeypot.`, score: t.score.total, createdAt: now });
    }
  }
  return alerts;
}

async function sendAlertWebhooks(alerts: Alert[]): Promise<void> {
  if (alerts.length === 0) return;
  const text = alerts.map((a) => `🚨 ${a.message}`).join("\n");
  try {
    if (config.alertWebhookUrl) {
      await fetch(config.alertWebhookUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text, alerts }),
      });
    }
    if (config.telegramBotToken && config.telegramChatId) {
      await fetch(`https://api.telegram.org/bot${config.telegramBotToken}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: config.telegramChatId, text: `Long Tail Radar\n${text}` }),
      });
    }
  } catch (e) {
    console.warn("alert webhook failed:", (e as Error).message);
  }
}

/** One full scan: discover pools -> enrich top-N -> score -> store + alerts. */
export async function runScan(): Promise<ScanResult> {
  const startedAt = new Date().toISOString();
  const id = `scan-${Date.now()}`;
  console.log(`[${startedAt}] scan ${id} starting (mode=${client.mode})`);

  // 1. Discovery: new pools + trending pools (+ megafilter when Analyst).
  const [fresh, trending] = await Promise.all([client.newPools(), client.trendingPools()]);
  let screened: Pool[] = fresh;
  if (client.mode === "live" && config.apiType === "pro") {
    try {
      screened = await client.megafilter(10_000);
    } catch (e) {
      console.warn("megafilter failed, falling back to new_pools:", (e as Error).message);
    }
  }
  const seen = new Map<string, Pool>();
  for (const p of [...trending, ...screened, ...fresh]) {
    if (!seen.has(p.attributes.address)) seen.set(p.attributes.address, p);
  }
  // Plausibility screen: spoof pools advertise trillion-dollar reserves
  // (fake BTC/OPENAI clones) and would top a reserve-sorted board. A real
  // long-tail pool has sane reserves/FDV and actual trading activity.
  const plausible = [...seen.values()].filter((p) => {
    const reserve = parseFloat(p.attributes.reserve_in_usd || "0");
    const fdv = p.attributes.fdv_usd ? parseFloat(p.attributes.fdv_usd) : null;
    const vol24 = parseFloat(p.attributes.volume_usd?.h24 || "0");
    const tx24 = (p.attributes.transactions?.h24?.buys ?? 0) + (p.attributes.transactions?.h24?.sells ?? 0);
    return reserve >= 5_000 && reserve <= 20_000_000 && (fdv == null || fdv <= 2_000_000_000) && vol24 >= 1_000 && tx24 >= 10;
  });
  const pools = (plausible.length >= 4 ? plausible : [...seen.values()])
    .sort((a, b) => parseFloat(b.attributes.volume_usd?.h24 || "0") - parseFloat(a.attributes.volume_usd?.h24 || "0"))
    .slice(0, config.scanTopN);

  // 2. Enrich + score (sequential to stay polite on Demo rate limits).
  const tokens: ScoredToken[] = [];
  for (const pool of pools) {
    try {
      tokens.push(await enrich(pool));
    } catch (e) {
      console.warn(`enrich ${pool.attributes.address} failed:`, (e as Error).message);
    }
  }
  // Tiered ranking: (0) non-stablecoin with holder data, (1) non-stablecoin
  // without holder data, (2) stablecoins last — each tier by score desc.
  // Stablecoins and data-incomplete tokens never sit at the top of the board.
  const tier = (t: ScoredToken) =>
    t.stablecoin ? 3 : t.score.riskFlags.includes("honeypot") ? 2 : t.dataIncomplete ? 1 : 0;
  tokens.sort((a, b) => tier(a) - tier(b) || b.score.total - a.score.total);

  // 3. Alerts vs previous scan.
  const prevScores = store.previousScores();
  const alerts = deriveAlerts(tokens, prevScores);
  await sendAlertWebhooks(alerts);

  const result: ScanResult = {
    id,
    startedAt,
    finishedAt: new Date().toISOString(),
    mode: client.mode,
    tokens,
    alerts,
    poolsSeen: seen.size,
  };
  store.save(result);
  console.log(`[${result.finishedAt}] scan ${id} done: ${tokens.length} scored, ${alerts.length} alerts, pools seen ${seen.size}`);
  return result;
}

export function fmtUsd(n: number | null): string {
  if (n == null) return "—";
  return `$${fmt(n)}`;
}
