import * as fs from "fs";
import * as path from "path";

export interface Config {
  apiKey: string;
  apiType: "demo" | "pro";
  port: number;
  host: string;
  scanIntervalMinutes: number;
  scanTopN: number;
  alertWebhookUrl: string;
  telegramBotToken: string;
  telegramChatId: string;
  sampleMode: boolean;
}

function loadDotEnv(): void {
  const envPath = path.join(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const key = m[1];
    let val = m[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

loadDotEnv();

const apiKey = (process.env.COINGECKO_API_KEY || "").trim();
const apiType = (process.env.COINGECKO_API_TYPE || "demo").trim().toLowerCase() === "pro" ? "pro" : "demo";

export const config: Config = {
  apiKey,
  apiType,
  port: parseInt(process.env.PORT || "3000", 10),
  host: process.env.HOST || "0.0.0.0",
  scanIntervalMinutes: parseInt(process.env.SCAN_INTERVAL_MINUTES || "15", 10),
  scanTopN: parseInt(process.env.SCAN_TOP_N || "12", 10),
  alertWebhookUrl: (process.env.ALERT_WEBHOOK_URL || "").trim(),
  telegramBotToken: (process.env.TELEGRAM_BOT_TOKEN || "").trim(),
  telegramChatId: (process.env.TELEGRAM_CHAT_ID || "").trim(),
  // No key -> SAMPLE_MODE: serve the bundled fixtures so the agent and the
  // dashboard can be tested end-to-end without any CoinGecko key.
  sampleMode: apiKey.length === 0,
};

export const COINGECKO_BASE =
  apiType === "pro" ? "https://pro-api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3";

export const COINGECKO_HEADER = apiType === "pro" ? "x-cg-pro-api-key" : "x-cg-demo-api-key";

// Rate limits (calls/minute): Demo 30, Analyst (pro) 500.
export const RATE_LIMIT_PER_MIN = apiType === "pro" ? 500 : 30;
