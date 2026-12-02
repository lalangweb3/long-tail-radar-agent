import * as fs from "fs";
import * as path from "path";
import type { Alert, ScanResult, ScoredToken } from "./types";

/**
 * Scan store: latest scan + history kept in memory, persisted to JSON on
 * disk (data/scans.json) so a restart keeps the board. Free-tier friendly:
 * plain files, no database.
 */

const DATA_DIR = path.join(__dirname, "..", "data");
const SCANS_FILE = path.join(DATA_DIR, "scans.json");
const MAX_HISTORY = 48; // 48 x 15 min = 12h of scans

export interface StoreState {
  latest: ScanResult | null;
  history: ScanResult[];
}

class Store {
  latest: ScanResult | null = null;
  history: ScanResult[] = [];

  constructor() {
    try {
      if (fs.existsSync(SCANS_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(SCANS_FILE, "utf8")) as StoreState;
        this.latest = parsed.latest;
        this.history = parsed.history || [];
      }
    } catch (e) {
      console.warn("store load failed, starting empty:", (e as Error).message);
    }
  }

  save(result: ScanResult): void {
    this.latest = result;
    this.history.unshift(result);
    if (this.history.length > MAX_HISTORY) this.history = this.history.slice(0, MAX_HISTORY);
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(SCANS_FILE, JSON.stringify({ latest: this.latest, history: this.history }, null, 2));
    } catch (e) {
      console.warn("store persist failed:", (e as Error).message);
    }
  }

  previousScores(): Map<string, number> {
    const map = new Map<string, number>();
    const prev = this.history[1];
    if (prev) for (const t of prev.tokens) map.set(t.tokenAddress, t.score.total);
    return map;
  }

  allAlerts(): Alert[] {
    const out: Alert[] = [];
    for (const scan of this.history) out.push(...scan.alerts);
    return out.slice(0, 100);
  }

  tokenByAddress(address: string): ScoredToken | undefined {
    return this.latest?.tokens.find((t) => t.tokenAddress === address);
  }
}

export const store = new Store();
