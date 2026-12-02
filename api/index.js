// Vercel serverless entry (fallback deploy target).
// Reuses the compiled dist/ modules; serves the same /api/* routes as
// src/server.ts plus the static dashboard from public/.
// NOTE: on Vercel the filesystem is ephemeral — scans live in memory
// (data/scans.json persists only while the function instance is warm).
"use strict";

const fs = require("fs");
const path = require("path");

const { store } = require("../dist/store");
const { runScan } = require("../dist/scanner");
const { CoinGeckoClient } = require("../dist/coingecko");
const { config } = require("../dist/config");

const client = new CoinGeckoClient();
const PUBLIC_DIR = path.join(__dirname, "..", "public");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

let scanInFlight = null;
async function ensureScan() {
  if (store.latest) return;
  if (!scanInFlight) scanInFlight = runScan().finally(() => { scanInFlight = null; });
  await scanInFlight;
}

module.exports = async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  // Vercel rewrites /api/* to /api/index?path=:path*, so the original
  // endpoint arrives as a query param; use it as the effective path.
  const qpath = url.searchParams.get("path");
  const p = qpath ? "/api/" + qpath.replace(/^\/+/, "") : url.pathname;
  try {
    if (p === "/api/health") return res.status(200).json({ ok: true, mode: client.mode, apiType: config.apiType, time: new Date().toISOString() });
    if (p === "/api/status") {
      await ensureScan();
      const latest = store.latest;
      return res.status(200).json({ mode: client.mode, apiType: config.apiType, sampleMode: config.sampleMode, scanIntervalMinutes: config.scanIntervalMinutes, lastScan: latest ? { id: latest.id, finishedAt: latest.finishedAt, tokens: latest.tokens.length, poolsSeen: latest.poolsSeen } : null, nextScanInMs: null });
    }
    if (p === "/api/radar") {
      await ensureScan();
      if (!store.latest) return res.status(200).json({ tokens: [], mode: client.mode, scannedAt: null });
      return res.status(200).json({ tokens: store.latest.tokens, mode: store.latest.mode, scannedAt: store.latest.finishedAt, poolsSeen: store.latest.poolsSeen });
    }
    if (p === "/api/alerts") { await ensureScan(); return res.status(200).json({ alerts: store.allAlerts() }); }
    if (p.startsWith("/api/token/")) {
      await ensureScan();
      const token = store.tokenByAddress(decodeURIComponent(p.slice("/api/token/".length)));
      if (!token) return res.status(404).json({ error: "token not in latest scan" });
      return res.status(200).json({ token });
    }
    if (p === "/api/scan" && req.method === "POST") {
      const result = await runScan();
      return res.status(200).json({ ok: true, scanId: result.id, tokens: result.tokens.length, alerts: result.alerts.length });
    }
    if (p === "/api/market") {
      const [gainers, trending] = await Promise.all([client.topGainersLosers(), client.searchTrending()]);
      return res.status(200).json({ gainers, trending });
    }
    // Static dashboard
    const rel = p === "/" ? "index.html" : p.replace(/^\/+/, "");
    const file = path.normalize(path.join(PUBLIC_DIR, rel));
    if (file.startsWith(PUBLIC_DIR) && fs.existsSync(file) && fs.statSync(file).isFile()) {
      res.setHeader("content-type", MIME[path.extname(file)] || "application/octet-stream");
      return res.status(200).send(fs.readFileSync(file));
    }
    return res.status(404).json({ error: "not found" });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
