/* Long Tail Radar dashboard — vanilla JS, no build step.
 * Data: CoinGecko API (live) or bundled fixtures (sample mode).
 * Wallet: Phantom (window.solana) with sign-message verification.
 * No transaction is ever sent; the watchlist is local to the browser.
 */
"use strict";

const $ = (s) => document.querySelector(s);
const state = { tokens: [], alerts: [], mode: "sample", scannedAt: null, wallet: null, detail: null };

const fmtUsd = (n) => (n == null ? "—" : n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}K` : `$${n.toFixed(0)}`);
const fmtPct = (n) => `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;
const shortAddr = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "—");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* ---------- data ---------- */
async function loadAll() {
  const [radar, alerts, status] = await Promise.all([
    fetch("/api/radar").then((r) => r.json()),
    fetch("/api/alerts").then((r) => r.json()),
    fetch("/api/status").then((r) => r.json()),
  ]);
  state.tokens = radar.tokens || [];
  state.alerts = alerts.alerts || [];
  state.mode = radar.mode || status.mode || "sample";
  state.scannedAt = radar.scannedAt;
  renderStatus(status);
  renderBoard();
  renderAlerts();
  renderWatchlist();
}

function renderStatus(status) {
  const badge = $("#mode-badge");
  badge.textContent = state.mode === "live" ? "● Live · CoinGecko" : "◌ Sample data";
  badge.className = "badge " + (state.mode === "live" ? "live" : "sample");
  $("#status-dot").className = "dot" + (state.tokens.length ? "" : " off");
  $("#status-text").textContent = state.tokens.length
    ? `${state.tokens.length} tokens scored · ${state.alerts.length} alerts`
    : "No scan results yet";
  $("#last-scan").textContent = state.scannedAt ? `Last scan ${new Date(state.scannedAt).toLocaleTimeString()}` : "";
  if (state.mode === "sample") {
    $("#status-text").textContent += " — sample fixtures (set COINGECKO_API_KEY to go live)";
  }
}

/* ---------- board ---------- */
function filteredTokens() {
  const minLiq = parseFloat($("#f-minliq").value || "0");
  const verdict = $("#f-verdict").value;
  const dex = $("#f-dex").value;
  const hideRisk = $("#f-hide-risk").checked;
  return state.tokens.filter((t) =>
    t.liquidityUsd >= minLiq &&
    (!verdict || t.score.verdict === verdict) &&
    (!dex || t.dex === dex) &&
    (!hideRisk || t.score.riskFlags.length === 0));
}

function renderBoard() {
  const dexSel = $("#f-dex");
  const dexes = [...new Set(state.tokens.map((t) => t.dex))].sort();
  const cur = dexSel.value;
  dexSel.innerHTML = '<option value="">All</option>' + dexes.map((d) => `<option>${esc(d)}</option>`).join("");
  dexSel.value = cur;

  const list = filteredTokens();
  const board = $("#board");
  if (!list.length) { board.innerHTML = '<div class="empty card">No tokens match the filters.</div>'; return; }
  board.innerHTML = list.map((t, i) => `
    <article class="row card" data-addr="${esc(t.tokenAddress)}">
      <span class="rank">#${i + 1}</span>
      <div>
        <div class="tok-name">${esc(t.symbol)} <span class="tok-sub">· ${esc(t.name)} · ${esc(t.dex)}</span></div>
        <div class="tok-sub">${fmtUsd(t.liquidityUsd)} liq · ${fmtUsd(t.volume24hUsd)} vol 24h · ${fmtPct(t.priceChange24h)} · top-10 ${t.top10Share != null ? t.top10Share.toFixed(1) + "%" : "—"}</div>
      </div>
      <div class="score-wrap">
        <div class="score">${t.score.total}</div>
        <span class="verdict ${t.score.verdict}">${t.score.verdict}</span>
      </div>
    </article>`).join("");
  board.querySelectorAll(".row").forEach((el) => el.addEventListener("click", () => showDetail(el.dataset.addr)));
}

function renderAlerts() {
  $("#alert-count").textContent = String(state.alerts.length);
  const box = $("#alerts");
  if (!state.alerts.length) { box.innerHTML = '<div class="empty card">No alerts yet. New HOT tokens, score jumps and risk flags will appear here.</div>'; return; }
  box.innerHTML = state.alerts.map((a) => `
    <div class="alert card ${esc(a.type)}">
      <div><b>${esc(a.symbol)}</b> — ${esc(a.message)}</div>
      <time>${new Date(a.createdAt).toLocaleString()}</time>
    </div>`).join("");
}

/* ---------- detail + Evidence Drawer ---------- */
function scoreBar(label, value, max) {
  return `<div class="bars"><span>${label}</span><div class="bar-track"><div class="bar-fill" style="width:${Math.round((value / max) * 100)}%"></div></div><b>${value}</b></div>`;
}

function drawChart(canvas, ohlcv) {
  const ctx = canvas.getContext("2d");
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = w * dpr; canvas.height = h * dpr; ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);
  if (!ohlcv || ohlcv.length < 2) { ctx.fillStyle = "#8b98ad"; ctx.font = "13px system-ui"; ctx.fillText("No OHLCV data available", 12, 24); return; }
  const closes = ohlcv.map((c) => c.close);
  const min = Math.min(...closes), max = Math.max(...closes);
  const pad = 10, span = max - min || 1;
  const x = (i) => pad + (i / (closes.length - 1)) * (w - pad * 2);
  const y = (v) => pad + (1 - (v - min) / span) * (h - pad * 2);
  ctx.strokeStyle = "#243145"; ctx.beginPath();
  for (let g = 0; g <= 3; g++) { const gy = pad + (g / 3) * (h - pad * 2); ctx.moveTo(pad, gy); ctx.lineTo(w - pad, gy); }
  ctx.stroke();
  const up = closes[closes.length - 1] >= closes[0];
  ctx.strokeStyle = up ? "#34d399" : "#f87171"; ctx.lineWidth = 2; ctx.beginPath();
  closes.forEach((v, i) => (i ? ctx.lineTo(x(i), y(v)) : ctx.moveTo(x(i), y(v))));
  ctx.stroke();
  ctx.fillStyle = "#8b98ad"; ctx.font = "12px system-ui";
  ctx.fillText(`$${max.toFixed(6)}`, pad, pad + 8);
  ctx.fillText(`$${min.toFixed(6)}`, pad, h - pad - 2);
  ctx.fillText("48h · hourly candles · Data by CoinGecko API", pad, h - pad - 18 > pad + 24 ? h - pad - 2 : h - pad - 2);
}

function showDetail(addr) {
  const t = state.tokens.find((x) => x.tokenAddress === addr);
  if (!t) return;
  state.detail = t;
  const inWatch = getWatchlist().includes(addr);
  const el = $("#detail");
  el.classList.remove("hidden");
  el.innerHTML = `
    <div class="card">
      <h2>${esc(t.symbol)} <span class="tok-sub">${esc(t.name)}</span></h2>
      <div class="tok-sub">${esc(t.dex)} · pool <span class="mono">${esc(t.poolAddress)}</span> · <span class="verdict ${t.score.verdict}">${t.score.verdict} ${t.score.total}/100</span></div>
      <section class="block"><h3>Radar Score — how it breaks down</h3>
        ${scoreBar("Liquidity", t.score.liquidity, 30)}
        ${scoreBar("Holders", t.score.holders, 25)}
        ${scoreBar("Momentum", t.score.momentum, 25)}
        ${scoreBar("Risk", t.score.risk, 20)}
      </section>
      <section class="block"><h3>Due-diligence memo</h3><p class="memo">${esc(t.memo)}</p>
        ${t.score.reasons.length ? `<p class="tok-sub">Why: ${t.score.reasons.map(esc).join(" · ")}</p>` : ""}
      </section>
      <section class="block"><h3>Price — 48h OHLCV</h3><canvas class="chart" id="chart"></canvas>
        <p class="tok-sub">Data by CoinGecko API · pool ${esc(t.poolAddress)}</p></section>
      <section class="block"><h3>Key numbers</h3>
        <div class="kv">
          <div><b>Price</b>${t.priceUsd != null ? "$" + t.priceUsd.toFixed(8) : "—"}</div>
          <div><b>Liquidity</b>${fmtUsd(t.liquidityUsd)}</div>
          <div><b>Volume 24h</b>${fmtUsd(t.volume24hUsd)}</div>
          <div><b>24h change</b>${fmtPct(t.priceChange24h)}</div>
          <div><b>FDV</b>${fmtUsd(t.fdvUsd)}</div>
          <div><b>Market cap</b>${fmtUsd(t.marketCapUsd)}</div>
          <div><b>Top-10 holders</b>${t.top10Share != null ? t.top10Share.toFixed(1) + "%" : "—"}</div>
          <div><b>Holders</b>${t.holderCount != null ? t.holderCount.toLocaleString() : "—"}</div>
        </div></section>
      <section class="block"><h3>Top holders</h3>
        ${t.topHolders.length ? `<table class="holders"><tr><th>Wallet</th><th>Share</th></tr>${t.topHolders.map((h) => `<tr><td class="mono">${shortAddr(h.address)}</td><td>${h.percentage.toFixed(2)}%</td></tr>`).join("")}</table>` : '<p class="tok-sub">No holder data.</p>'}
        <p class="tok-sub">Source: CoinGecko token top_holders</p></section>
      <section class="block"><h3>🧾 Evidence Drawer — every number, traceable</h3>
        <ul class="evidence">${t.evidence.map((e) => `<li><span class="tag">${esc(e.kind)}</span><a href="${esc(e.url)}" target="_blank" rel="noopener">${esc(e.label)}</a></li>`).join("")}</ul>
        <p class="tok-sub">Mint: <span class="mono">${esc(t.tokenAddress)}</span></p></section>
      <section class="block">
        <button class="btn" id="watch-toggle">${inWatch ? "★ Remove from watchlist" : "☆ Add to watchlist"}</button>
        <button class="btn btn-ghost" id="detail-close">Close</button>
      </section>
    </div>`;
  drawChart($("#chart"), t.ohlcv);
  $("#watch-toggle").addEventListener("click", () => { toggleWatch(addr); showDetail(addr); });
  $("#detail-close").addEventListener("click", () => { el.classList.add("hidden"); el.innerHTML = ""; state.detail = null; });
  el.scrollIntoView({ behavior: "smooth", block: "start" });
}

/* ---------- watchlist (per-wallet, local) ---------- */
function watchKey() { return state.wallet ? `ltr-watchlist-${state.wallet}` : "ltr-watchlist-anon"; }
function getWatchlist() { try { return JSON.parse(localStorage.getItem(watchKey()) || "[]"); } catch { return []; } }
function toggleWatch(addr) {
  const list = getWatchlist();
  const i = list.indexOf(addr);
  if (i >= 0) list.splice(i, 1); else list.push(addr);
  localStorage.setItem(watchKey(), JSON.stringify(list));
  renderWatchlist();
}
function renderWatchlist() {
  const list = getWatchlist();
  $("#watch-count").textContent = String(list.length);
  const box = $("#watchlist");
  const items = list.map((a) => state.tokens.find((t) => t.tokenAddress === a)).filter(Boolean);
  if (!items.length) { box.innerHTML = '<div class="empty card">Watchlist is empty. Tap a token, then “Add to watchlist”.</div>'; return; }
  box.innerHTML = items.map((t, i) => `
    <article class="row card" data-addr="${esc(t.tokenAddress)}">
      <span class="rank">#${i + 1}</span>
      <div><div class="tok-name">${esc(t.symbol)} <span class="tok-sub">· ${esc(t.name)}</span></div>
      <div class="tok-sub">${fmtUsd(t.liquidityUsd)} liq · ${fmtPct(t.priceChange24h)}</div></div>
      <div class="score-wrap"><div class="score">${t.score.total}</div><span class="verdict ${t.score.verdict}">${t.score.verdict}</span></div>
    </article>`).join("");
  box.querySelectorAll(".row").forEach((el) => el.addEventListener("click", () => showDetail(el.dataset.addr)));
}

/* ---------- wallet (Phantom, sign-message only) ---------- */
async function connectWallet() {
  const btn = $("#wallet-btn");
  try {
    const provider = window.solana;
    if (!provider || !provider.isPhantom) {
      alert("Phantom wallet not found. Install Phantom, then try again.");
      return;
    }
    const { publicKey } = await provider.connect();
    const address = publicKey.toString();
    const message = `Long Tail Radar — watchlist verification\nWallet: ${address}\nTime: ${new Date().toISOString()}\nThis signature only proves you own this wallet. No transaction is sent.`;
    const encoded = new TextEncoder().encode(message);
    await provider.signMessage(encoded, "utf8");
    state.wallet = address;
    btn.textContent = `${shortAddr(address)} ✓`;
    $("#watch-hint").textContent = `Watchlist saved for wallet ${address} (verified by signed message, no transaction).`;
    renderWatchlist();
  } catch (e) {
    console.warn("wallet connect failed:", e);
    if (e && e.code !== 4001) alert("Wallet connection failed: " + (e.message || e));
  }
}

/* ---------- wire up ---------- */
document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
    tab.classList.add("active");
    document.querySelectorAll(".tabpane").forEach((p) => p.classList.add("hidden"));
    $("#tab-" + tab.dataset.tab).classList.remove("hidden");
  });
});
["f-minliq", "f-verdict", "f-dex", "f-hide-risk"].forEach((id) => document.getElementById(id).addEventListener("input", renderBoard));
$("#rescan-btn").addEventListener("click", async () => {
  const btn = $("#rescan-btn");
  btn.disabled = true; btn.textContent = "Scanning…";
  try { await fetch("/api/scan", { method: "POST" }); await loadAll(); }
  finally { btn.disabled = false; btn.textContent = "↻ Scan now"; }
});
$("#wallet-btn").addEventListener("click", connectWallet);
loadAll().catch((e) => { $("#status-text").textContent = "Failed to load: " + e.message; });
setInterval(loadAll, 60000);
