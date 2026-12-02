// Regenerates src/fixtures.ts from fixtures/*.json (the source of truth).
// Run: npm run fixtures
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const entries = [
  ["newPools", "new_pools.json"],
  ["trendingPools", "trending_pools.json"],
  ["tokenInfo", "token_info.json"],
  ["topHolders", "top_holders.json"],
  ["ohlcv", "ohlcv.json"],
  ["tokenPrice", "token_price.json"],
  ["topGainersLosers", "top_gainers_losers.json"],
  ["searchTrending", "search_trending.json"],
];

const parts = entries.map(([name, file]) => {
  const data = JSON.parse(readFileSync(join(root, "fixtures", file), "utf8"));
  return `export const ${name} = ${JSON.stringify(data, null, 2)};`;
});

const out = `// GENERATED — do not edit by hand. Regenerate with: npm run fixtures
// Source of truth: fixtures/*.json. This module exists so the sample data is
// part of the compiled JS: Vercel's serverless bundle is flat (dist/ is
// stripped) and neither dynamic file reads nor static require() of the JSON
// resolve correctly in the lambda. Inlining the data here works identically
// in every environment (local, Render, Vercel).
${parts.join("\n\n")}
`;

writeFileSync(join(root, "src", "fixtures.ts"), out);
console.log("wrote src/fixtures.ts");
