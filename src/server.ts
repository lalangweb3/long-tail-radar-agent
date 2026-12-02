import * as fs from "fs";
import * as http from "http";
import * as path from "path";
import { config } from "./config";
import { CoinGeckoClient } from "./coingecko";
import { runScan } from "./scanner";
import { store } from "./store";

const PUBLIC_DIR = path.join(__dirname, "..", "public");
const client = new CoinGeckoClient();

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

function sendJson(res: http.ServerResponse, status: number, obj: unknown): void {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(body);
}

function serveStatic(req: http.IncomingMessage, res: http.ServerResponse): boolean {
  const urlPath = (req.url || "/").split("?")[0];
  const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return false;
  const ext = path.extname(file);
  res.writeHead(200, { "content-type": MIME[ext] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
  return true;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    // On Vercel /api/* is rewritten to /api/index?path=:path*, so the
    // original endpoint arrives as a query param; use it as the effective path.
    const qpath = url.searchParams.get("path");
    const p = qpath ? "/api/" + qpath.replace(/^\/+/, "") : url.pathname;

    if (p === "/api/health") {
      return sendJson(res, 200, { ok: true, mode: client.mode, apiType: config.apiType, time: new Date().toISOString() });
    }
    if (p === "/api/status") {
      const latest = store.latest;
      return sendJson(res, 200, {
        mode: client.mode,
        apiType: config.apiType,
        sampleMode: config.sampleMode,
        scanIntervalMinutes: config.scanIntervalMinutes,
        lastScan: latest ? { id: latest.id, finishedAt: latest.finishedAt, tokens: latest.tokens.length, poolsSeen: latest.poolsSeen } : null,
        nextScanInMs: lastScanEta(),
      });
    }
    if (p === "/api/radar") {
      // In serverless the boot scan may not have finished on first hit;
      // run one now so the board is populated on first load.
      if (!store.latest) await runScan();
      if (!store.latest) return sendJson(res, 200, { tokens: [], mode: client.mode, scannedAt: null, note: "No scan yet — starting one now." });
      return sendJson(res, 200, { tokens: store.latest.tokens, mode: store.latest.mode, scannedAt: store.latest.finishedAt, poolsSeen: store.latest.poolsSeen });
    }
    if (p === "/api/alerts") {
      return sendJson(res, 200, { alerts: store.allAlerts() });
    }
    if (p.startsWith("/api/token/")) {
      const addr = decodeURIComponent(p.slice("/api/token/".length));
      const token = store.tokenByAddress(addr);
      if (!token) return sendJson(res, 404, { error: "token not in latest scan" });
      return sendJson(res, 200, { token });
    }
    if (p === "/api/scan" && req.method === "POST") {
      const result = await runScan();
      return sendJson(res, 200, { ok: true, scanId: result.id, tokens: result.tokens.length, alerts: result.alerts.length });
    }
    if (p === "/api/market") {
      const [gainers, trending] = await Promise.all([client.topGainersLosers(), client.searchTrending()]);
      return sendJson(res, 200, { gainers, trending });
    }

    if (req.method === "GET" && serveStatic(req, res)) return;
    return sendJson(res, 404, { error: "not found" });
  } catch (e) {
    console.error("request failed:", e);
    return sendJson(res, 500, { error: (e as Error).message });
  }
});

let lastScanAt = 0;
function lastScanEta(): number | null {
  if (!store.latest) return null;
  const next = new Date(store.latest.finishedAt).getTime() + config.scanIntervalMinutes * 60000;
  return Math.max(0, next - Date.now());
}

async function boot(): Promise<void> {
  const scanOnce = process.argv.includes("--scan-once");
  console.log(`Long Tail Radar Agent — mode=${client.mode} api=${config.apiType} port=${config.port}`);
  if (config.sampleMode) {
    console.log("SAMPLE_MODE: no COINGECKO_API_KEY — serving bundled fixtures. Set .env to go live.");
  }
  // Initial scan so the board is populated on first load.
  try {
    await runScan();
    lastScanAt = Date.now();
  } catch (e) {
    console.error("initial scan failed:", (e as Error).message);
  }
  if (scanOnce) {
    console.log("scan-once done, exiting.");
    process.exit(0);
  }
  setInterval(async () => {
    try {
      await runScan();
      lastScanAt = Date.now();
    } catch (e) {
      console.error("scheduled scan failed:", (e as Error).message);
    }
  }, config.scanIntervalMinutes * 60000);
  server.listen(config.port, config.host, () => {
    console.log(`Dashboard: http://${config.host === "0.0.0.0" ? "localhost" : config.host}:${config.port}`);
  });
}

void boot();
