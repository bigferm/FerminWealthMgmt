// Fermin Terminal front end. Plain JS, no build step.
const $ = (s, r = document) => r.querySelector(s);
const api = async (path, opts) => { const r = await fetch(path, opts); if (!r.ok) throw new Error(`${r.status} ${path}`); return r.json(); };
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const usd = (v, d = 0) => (v < 0 ? "-" : "") + "$" + Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = v => `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
const cls = v => (v >= 0 ? "up" : "down");
const ago = ts => { const s = (Date.now() - ts) / 1000; return s < 3600 ? `${Math.max(1, Math.round(s / 60))}m` : s < 86400 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86400)}d`; };
const AGENT_COLORS = { investing: "#5aa9ff", hustle: "#2bd486", brief: "#ffb224" };

const state = { view: "nexus", summary: null, researchFilter: "", screener: { sort: "change_pct", desc: true } };

// ---------- chrome: clock, tape, nav, command bar ----------
function tickClock() {
  const now = new Date(), et = new Date(now.toLocaleString("en-US", { timeZone: "America/New_York" }));
  $("#clock").textContent = et.toTimeString().slice(0, 8);
  const mins = et.getHours() * 60 + et.getMinutes(), wd = et.getDay();
  const open = wd > 0 && wd < 6 && mins >= 570 && mins < 960;
  const pre = wd > 0 && wd < 6 && mins >= 240 && mins < 570;
  const pill = $("#mkt-status");
  pill.textContent = open ? "NYSE OPEN" : pre ? "PRE-MARKET" : "NYSE CLOSED";
  pill.className = "pill " + (open ? "open" : "closed");
}

async function loadTape() {
  try {
    const [idx, wl] = await Promise.all([api("/api/market/indices"), api("/api/market/watchlist")]);
    const items = [...idx, ...wl].map(q => `<span><b>${esc(q.name || q.symbol)}</b><span class="num">${q.price.toLocaleString()}</span> <span class="num ${cls(q.change_pct)}">${pct(q.change_pct)}</span></span>`).join("");
    $("#tape").innerHTML = items + items;
  } catch (e) { console.warn(e); }
}

function go(view) {
  if (!views[view]) return;
  state.view = view;
  document.querySelectorAll("#rail a").forEach(a => a.classList.toggle("active", a.dataset.view === view));
  if (location.hash.slice(1) !== view) history.replaceState(null, "", "#" + view);
  World.setFocus(view === "nexus");
  render();
}

const COMMANDS = { NEWS: "news", N: "news", SCREEN: "screener", EQS: "screener", PORT: "portfolio", PF: "portfolio",
  MKT: "markets", WEI: "markets", NEXUS: "nexus", TREE: "nexus", RES: "research", AI: "research", CASH: "cashflow", HOME: "overview", CONN: "settings" };

$("#cmd").addEventListener("submit", e => {
  e.preventDefault();
  const v = $("#cmd-input").value.trim().toUpperCase().replace(/\s+GO$/, "");
  if (!v) return;
  $("#cmd-input").value = ""; $("#cmd-input").blur();
  if (COMMANDS[v]) go(COMMANDS[v]); else openQuote(v);
});
document.addEventListener("keydown", e => {
  if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") { if (e.key === "Escape") e.target.blur(); return; }
  if (e.key === "/") { e.preventDefault(); $("#cmd-input").focus(); }
  if (e.key === "Escape") closeDrawer();
  const n = parseInt(e.key, 10); const links = [...document.querySelectorAll("#rail a")];
  if (n >= 1 && n <= links.length) go(links[n - 1].dataset.view);
});
$("#rail").addEventListener("click", e => { const a = e.target.closest("a[data-view]"); if (a) go(a.dataset.view); });
$("#refresh").addEventListener("click", async () => { $("#refresh").textContent = "…"; await api("/api/refresh", { method: "POST" }); state.summary = null; await Promise.all([render(), loadTape()]); $("#refresh").textContent = "↻ Refresh"; });
$("#drawer-close").addEventListener("click", closeDrawer);
function closeDrawer() { $("#drawer").classList.add("hidden"); }

async function summary(force) {
  if (!state.summary || force) state.summary = await api("/api/summary");
  return state.summary;
}

// ---------- quote drawer ----------
async function openQuote(sym) {
  $("#drawer").classList.remove("hidden");
  $("#drawer-title").innerHTML = `<span class="sym" style="font-size:16px">${esc(sym)}</span>`;
  $("#drawer-body").innerHTML = '<div class="empty">Loading…</div>';
  try {
    const { quote: q } = await api(`/api/market/quote/${encodeURIComponent(sym)}`);
    const s = state.summary?.top_holdings.find(h => h.symbol === sym);
    $("#drawer-body").innerHTML = `
      <div class="kpi"><div class="value">${q.price.toLocaleString(undefined, { minimumFractionDigits: 2 })}</div>
      <div class="sub ${cls(q.change_pct)}">${q.change >= 0 ? "+" : ""}${q.change.toFixed(2)} (${pct(q.change_pct)}) <span class="dim">· vol ${q.volume.toLocaleString()} · ${esc(q.source)}</span></div></div>
      <div style="margin:14px 0 6px" class="seg" id="periods">${["1mo", "3mo", "6mo", "1y", "5y"].map(p => `<button data-p="${p}" class="${p === "6mo" ? "on" : ""}">${p.toUpperCase()}</button>`).join("")}</div>
      <div id="q-chart"></div>
      ${s ? `<div class="panel" style="margin-top:14px"><div class="panel-h">Your position</div>
        <div class="list-row"><span class="dim">Shares</span><span class="num">${s.quantity.toLocaleString()}</span></div>
        <div class="list-row"><span class="dim">Market value</span><span class="num">${usd(s.value, 2)}</span></div>
        <div class="list-row"><span class="dim">Total gain</span><span class="num ${cls(s.gain)}">${usd(s.gain, 2)} (${pct(s.gain_pct)})</span></div>
        <div class="list-row"><span class="dim">Weight</span><span class="num">${s.weight.toFixed(1)}%</span></div>
        <div class="list-row"><span class="dim">Held at</span><span>${s.accounts.map(esc).join(", ")}</span></div></div>` : ""}
      <div style="margin-top:14px" class="dim small">Links: <a class="amber" target="_blank" rel="noopener" href="https://finviz.com/quote.ashx?t=${encodeURIComponent(sym)}">Finviz</a> ·
        <a class="amber" target="_blank" rel="noopener" href="https://finance.yahoo.com/quote/${encodeURIComponent(sym)}">Yahoo</a> ·
        <a class="amber" target="_blank" rel="noopener" href="https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${encodeURIComponent(sym)}">SEC filings</a></div>`;
    const draw = async p => {
      const h = await api(`/api/market/history/${encodeURIComponent(sym)}?period=${p}`);
      Charts.line($("#q-chart"), h.map(r => ({ x: r.date, y: r.close })), { height: 240, yFormat: v => v.toFixed(2) });
    };
    $("#periods").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; document.querySelectorAll("#periods button").forEach(x => x.classList.toggle("on", x === b)); draw(b.dataset.p); });
    draw("6mo");
  } catch (e) { $("#drawer-body").innerHTML = `<div class="empty">Couldn't load ${esc(sym)}</div>`; }
}

// ---------- views ----------
const views = {};

views.overview = async () => {
  const [s, hist, idx, res, newsItems] = await Promise.all([summary(), api("/api/networth/history"), api("/api/market/indices"), api("/api/research?limit=6"), api("/api/news?limit=8")]);
  const v = $("#view");
  v.innerHTML = `
    <h1>Overview <span class="dim">${new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</span></h1>
    ${s.errors.length ? `<div class="panel" style="border-color:#ff546866;margin-bottom:14px"><span class="down">Some sources failed:</span> ${s.errors.map(esc).join(" · ")}</div>` : ""}
    <div class="grid g-4">
      <div class="panel kpi hero"><div class="label">Net worth</div><div class="value num">${usd(s.net_worth)}</div><div class="sub dim">${s.accounts.length} accounts · ${s.institutions.length} institutions</div></div>
      <div class="panel kpi"><div class="label">Today</div><div class="value num ${cls(s.day_change)}">${s.day_change >= 0 ? "+" : ""}${usd(s.day_change)}</div><div class="sub ${cls(s.day_change_pct)}">${pct(s.day_change_pct)} on invested</div></div>
      <div class="panel kpi"><div class="label">Invested</div><div class="value num">${usd(s.invested)}</div><div class="sub dim">across brokerage + retirement</div></div>
      <div class="panel kpi"><div class="label">30-day cash flow</div><div class="value num ${cls(s.cashflow.net)}">${usd(s.cashflow.net)}</div><div class="sub dim">in ${usd(s.cashflow.in)} · out ${usd(-s.cashflow.out)}</div></div>
    </div>
    <div class="grid g-21" style="margin-top:14px">
      <div class="panel"><div class="panel-h">Net worth history <span class="dim small">snapshots every 6h</span></div><div id="nw-chart"></div></div>
      <div class="panel"><div class="panel-h">Allocation</div><div style="display:flex;gap:16px;align-items:center"><div id="alloc"></div><div class="legend" id="alloc-legend" style="flex:1"></div></div></div>
    </div>
    <div class="grid g-3" style="margin-top:14px">
      <div class="panel"><div class="panel-h">Markets</div>${idx.map(q => `<div class="list-row"><span>${esc(q.name)}</span><span class="num">${q.price.toLocaleString()} <span class="${cls(q.change_pct)}">${pct(q.change_pct)}</span></span></div>`).join("")}</div>
      <div class="panel"><div class="panel-h">Research desk <a class="amber small" data-go="research">open →</a></div>${res.notes.length ? res.notes.map(n => `<div class="list-row" style="display:block"><div><span class="tag" style="color:${AGENT_COLORS[n.agent]}">${esc(n.agent)}</span>${esc(n.title)}</div></div>`).join("") : '<div class="empty">Agents are warming up…</div>'}</div>
      <div class="panel"><div class="panel-h">Headlines <a class="amber small" data-go="news">open →</a></div>${newsItems.map(n => `<div class="list-row" style="display:block"><a href="${esc(n.link)}" target="_blank" rel="noopener">${esc(n.title)}</a><div class="dim small">${esc(n.source)}</div></div>`).join("")}</div>
    </div>
    <div class="panel" style="margin-top:14px"><div class="panel-h">Top holdings</div>${holdingsTable(s.top_holdings.slice(0, 8))}</div>`;
  const pts = hist.length > 1 ? hist.map(h => ({ x: h.taken_at.slice(0, 10), y: h.net_worth })) : [{ x: "start", y: s.net_worth }, { x: "now", y: s.net_worth }];
  Charts.line($("#nw-chart"), pts, { height: 230, yFormat: v => "$" + (v / 1000).toFixed(0) + "k", color: "#ffb224" });
  drawAllocation(s);
};

function drawAllocation(s) {
  const sl = s.allocation.map((a, i) => ({ value: a.value, color: Charts.PALETTE[i % 8] }));
  Charts.donut($("#alloc"), sl, { center: usd(s.assets / 1000) + "k" });
  $("#alloc-legend").innerHTML = s.allocation.map((a, i) => `<div><i style="background:${Charts.PALETTE[i % 8]}"></i><span>${esc(a.label)}</span><span class="num dim">${a.pct.toFixed(1)}%</span><span class="num">${usd(a.value)}</span></div>`).join("");
}

function holdingsTable(rows) {
  return `<table><thead><tr><th>Symbol</th><th>Name</th><th class="r">Qty</th><th class="r">Value</th><th class="r">Day</th><th class="r">Gain</th><th class="r">Weight</th><th>Where</th></tr></thead><tbody>
  ${rows.map(h => `<tr class="click" data-sym="${esc(h.symbol)}"><td class="sym">${esc(h.symbol)}</td><td>${esc(h.name)}</td><td class="r num">${h.quantity.toLocaleString(undefined, { maximumFractionDigits: 4 })}</td><td class="r num">${usd(h.value)}</td>
  <td class="r num ${cls(h.day_change_pct)}">${pct(h.day_change_pct)}</td><td class="r num ${cls(h.gain)}">${usd(h.gain)} <span class="small">${pct(h.gain_pct)}</span></td>
  <td class="r"><div style="display:flex;gap:8px;align-items:center;justify-content:flex-end"><span class="num">${h.weight.toFixed(1)}%</span><div class="bar" style="width:60px"><i style="width:${Math.min(h.weight * 3, 100)}%"></i></div></div></td>
  <td>${h.accounts.map(a => `<span class="tag">${esc(a)}</span>`).join("")}</td></tr>`).join("")}</tbody></table>`;
}

views.portfolio = async () => {
  const s = await summary();
  const groups = {};
  s.accounts.forEach(a => (groups[a.institution] ||= []).push(a));
  $("#view").innerHTML = `
    <h1>Portfolio <span class="dim">every account, one view</span></h1>
    <div class="grid g-4">${s.institutions.map(i => `<div class="panel kpi"><div class="label">${esc(i.name)}</div><div class="value num ${i.balance < 0 ? "down" : ""}">${usd(i.balance)}</div></div>`).join("")}</div>
    <div class="grid g-21" style="margin-top:14px">
      <div class="panel"><div class="panel-h">All holdings (combined)</div>${holdingsTable(s.top_holdings)}</div>
      <div class="panel"><div class="panel-h">Allocation</div><div id="alloc" style="display:grid;place-items:center"></div><div class="legend" id="alloc-legend" style="margin-top:12px"></div></div>
    </div>
    ${Object.entries(groups).map(([inst, accts]) => `
      <div class="panel" style="margin-top:14px"><div class="panel-h">${esc(inst)}</div>
      ${accts.map(a => `<div style="margin-bottom:10px"><div class="list-row"><span><b>${esc(a.name)}</b> <span class="tag">${esc(a.type)}</span><span class="tag">${esc(a.source)}</span></span><span class="num ${a.balance < 0 ? "down" : ""}">${usd(a.balance, 2)}</span></div>
      ${a.holdings.length ? `<table><tbody>${a.holdings.map(h => `<tr class="click" data-sym="${esc(h.symbol)}"><td class="sym">${esc(h.symbol)}</td><td class="dim">${esc(h.name)}</td><td class="r num">${h.quantity}</td><td class="r num">${usd(h.value, 2)}</td><td class="r num ${cls(h.gain)}">${pct(h.gain_pct)}</td></tr>`).join("")}
      ${a.cash ? `<tr><td class="sym" style="color:var(--dim)">CASH</td><td class="dim">Sweep / buying power</td><td></td><td class="r num">${usd(a.cash, 2)}</td><td></td></tr>` : ""}</tbody></table>` : ""}</div>`).join("")}</div>`).join("")}`;
  drawAllocation(s);
};

views.markets = async () => {
  const [idx, wl, heat] = await Promise.all([api("/api/market/indices"), api("/api/market/watchlist"), api("/api/market/heatmap")]);
  const heatColor = c => { const a = Math.min(Math.abs(c) / 3, 1); return c >= 0 ? `rgba(43,212,134,${0.15 + a * 0.6})` : `rgba(255,84,104,${0.15 + a * 0.6})`; };
  $("#view").innerHTML = `
    <h1>Markets <span class="dim">${esc(idx[0]?.source || "")}</span></h1>
    <div class="grid g-4">${idx.slice(0, 8).map(q => `<div class="panel kpi click" data-sym="${esc(q.symbol)}" style="cursor:pointer"><div class="label">${esc(q.name)}</div><div class="value num" style="font-size:20px">${q.price.toLocaleString()}</div><div class="sub ${cls(q.change_pct)}">${pct(q.change_pct)}</div></div>`).join("")}</div>
    <div class="grid g-21" style="margin-top:14px">
      <div class="panel"><div class="panel-h">Sector heatmap <span class="dim small">large caps, day change</span></div><div class="heat">
        ${heat.map(g => `<div class="heat-sector"><div class="name">${esc(g.sector)}</div><div class="heat-cells">${g.tickers.map(t => `<div data-sym="${esc(t.symbol)}" style="background:${heatColor(t.change_pct)}">${esc(t.symbol)}<small>${pct(t.change_pct)}</small></div>`).join("")}</div></div>`).join("")}
      </div></div>
      <div class="panel"><div class="panel-h">Watchlist</div><table><tbody>${wl.map(q => `<tr class="click" data-sym="${esc(q.symbol)}"><td class="sym">${esc(q.symbol)}</td><td class="r num">${q.price.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td><td class="r num ${cls(q.change_pct)}">${pct(q.change_pct)}</td></tr>`).join("")}</tbody></table>
      <div class="dim small" style="margin-top:8px">Edit WATCHLIST in .env</div></div>
    </div>`;
};

views.screener = async () => {
  const f = state.screener;
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v !== "" && v != null)).toString();
  const rows = await api(`/api/market/screener?${qs}`);
  const sectors = ["", "Technology", "Communication", "Consumer Cyclical", "Consumer Defensive", "Financials", "Healthcare", "Energy"];
  const head = (k, label, r) => `<th class="sortable ${r ? "r" : ""}" data-sort="${k}">${label}${f.sort === k ? (f.desc ? " ▼" : " ▲") : ""}</th>`;
  $("#view").innerHTML = `
    <h1>Screener <span class="dim">${rows.length} matches</span></h1>
    <div class="panel"><form class="filters" id="scr">
      <label>Sector<select class="f" name="sector" style="width:170px">${sectors.map(s => `<option ${f.sector === s ? "selected" : ""} value="${s}">${s || "Any"}</option>`).join("")}</select></label>
      <label>Min chg %<input class="f" name="min_change" type="number" step="0.1" value="${f.min_change ?? ""}"></label>
      <label>Max chg %<input class="f" name="max_change" type="number" step="0.1" value="${f.max_change ?? ""}"></label>
      <label>Min price<input class="f" name="min_price" type="number" value="${f.min_price ?? ""}"></label>
      <label>Max price<input class="f" name="max_price" type="number" value="${f.max_price ?? ""}"></label>
      <button class="btn">Screen</button>
      <span class="dim small" style="margin-left:8px">Presets:</span>
      <button type="button" class="chip" data-preset="gainers">Top gainers</button>
      <button type="button" class="chip" data-preset="losers">Top losers</button>
      <button type="button" class="chip" data-preset="under50">Under $50</button>
    </form>
    <table><thead><tr>${head("symbol", "Ticker")}<th>Sector</th>${head("price", "Price", 1)}${head("change", "Chg", 1)}${head("change_pct", "Chg %", 1)}${head("volume", "Volume", 1)}</tr></thead>
    <tbody>${rows.map(r => `<tr class="click" data-sym="${esc(r.symbol)}"><td class="sym">${esc(r.symbol)}</td><td class="dim">${esc(r.sector)}</td><td class="r num">${r.price.toFixed(2)}</td><td class="r num ${cls(r.change)}">${r.change.toFixed(2)}</td><td class="r num ${cls(r.change_pct)}">${pct(r.change_pct)}</td><td class="r num">${r.volume.toLocaleString()}</td></tr>`).join("")}</tbody></table></div>`;
  $("#scr").addEventListener("submit", e => { e.preventDefault(); const fd = new FormData(e.target); for (const [k, v] of fd) f[k] = v; render(); });
  document.querySelectorAll("[data-preset]").forEach(b => b.addEventListener("click", () => {
    Object.assign(f, { sector: "", min_change: "", max_change: "", min_price: "", max_price: "" });
    if (b.dataset.preset === "gainers") Object.assign(f, { sort: "change_pct", desc: true, min_change: 0 });
    if (b.dataset.preset === "losers") Object.assign(f, { sort: "change_pct", desc: false, max_change: 0 });
    if (b.dataset.preset === "under50") Object.assign(f, { sort: "price", desc: false, max_price: 50 });
    render();
  }));
  document.querySelectorAll("th[data-sort]").forEach(th => th.addEventListener("click", () => {
    f.desc = f.sort === th.dataset.sort ? !f.desc : true; f.sort = th.dataset.sort; render();
  }));
};

views.news = async () => {
  const items = await api("/api/news?limit=120");
  const sources = [...new Set(items.map(i => i.source))];
  const pick = state.newsSource || "";
  $("#view").innerHTML = `
    <h1>Newswire <span class="dim">${items.length} headlines · refreshes every 10 min</span></h1>
    <div class="chips">${["", ...sources].map(s => `<button class="chip ${pick === s ? "on" : ""}" data-src="${esc(s)}">${esc(s || "All")}</button>`).join("")}</div>
    <div class="panel">${items.filter(i => !pick || i.source === pick).map(n => `<div class="news-item"><span class="num dim">${n.ts ? ago(n.ts * 1000) : ""}</span><span class="src">${esc(n.source)}</span><a href="${esc(n.link)}" target="_blank" rel="noopener">${esc(n.title)}</a></div>`).join("")}</div>`;
  document.querySelectorAll("[data-src]").forEach(b => b.addEventListener("click", () => { state.newsSource = b.dataset.src; render(); }));
};

views.research = async () => {
  const res = await api(`/api/research?limit=100${state.researchFilter ? "&agent=" + state.researchFilter : ""}`);
  $("#view").innerHTML = `
    <h1>Research Desk <span class="dim">agents run on a schedule, 24/7 while the hub is up</span></h1>
    <div class="grid g-3">${res.agents.map(a => `<div class="panel agent-card">
      <div class="panel-h" style="margin:0"><span style="color:${AGENT_COLORS[a.key]}">● ${esc(a.label)}</span><button class="ghost small" data-run="${a.key}">Run now</button></div>
      <div class="dim">${esc(a.description)}</div>
      <div class="status"><span class="${a.status === "ok" ? "up" : a.status === "error" ? "down" : "dim"}">${esc(a.status)}</span> <span class="dim">· every ${a.interval_min} min${a.last_run ? " · last " + ago(Date.parse(a.last_run)) + " ago" : ""}</span></div>
      <div class="dim small">${esc(a.message)}</div></div>`).join("")}</div>
    <div class="chips" style="margin-top:16px">${[["", "All"], ...res.agents.map(a => [a.key, a.label])].map(([k, l]) => `<button class="chip ${state.researchFilter === k ? "on" : ""}" data-filter="${k}">${esc(l)}</button>`).join("")}</div>
    <div class="panel">${res.notes.length ? res.notes.map(n => `<div class="note">
      <h3><span class="tag" style="color:${AGENT_COLORS[n.agent]}">${esc(n.agent)}</span>${esc(n.title)}<button class="pin ${n.pinned ? "on" : ""}" data-pin="${n.id}" data-on="${n.pinned}" title="Pin">★</button></h3>
      <div class="meta">${new Date(n.created_at).toLocaleString()} ${n.tags.map(t => `<span class="tag">${esc(t)}</span>`).join("")}</div>
      <div class="body">${esc(n.body)}</div></div>`).join("") : '<div class="empty">No notes yet. Hit "Run now" on an agent.</div>'}</div>
    <div class="dim small" style="margin-top:10px">Research only, not financial advice. Agents never place trades.</div>`;
  document.querySelectorAll("[data-run]").forEach(b => b.addEventListener("click", async () => {
    b.textContent = "Running…"; b.disabled = true;
    await api(`/api/research/${b.dataset.run}/run`, { method: "POST" });
    setTimeout(render, 4000);
  }));
  document.querySelectorAll("[data-filter]").forEach(b => b.addEventListener("click", () => { state.researchFilter = b.dataset.filter; render(); }));
  document.querySelectorAll("[data-pin]").forEach(b => b.addEventListener("click", async () => { await api(`/api/research/notes/${b.dataset.pin}/pin?pinned=${b.dataset.on !== "true"}`, { method: "POST" }); render(); }));
};

views.cashflow = async () => {
  const s = await summary();
  const cats = s.cashflow.categories;
  const byDay = {};
  s.transactions.forEach(t => { if (t.amount < 0) byDay[t.date] = (byDay[t.date] || 0) - t.amount; });
  const days = Object.keys(byDay).sort().slice(-30);
  $("#view").innerHTML = `
    <h1>Cash Flow <span class="dim">last 30 days</span></h1>
    <div class="grid g-3">
      <div class="panel kpi"><div class="label">Money in</div><div class="value num up">${usd(s.cashflow.in)}</div></div>
      <div class="panel kpi"><div class="label">Money out</div><div class="value num down">${usd(-s.cashflow.out)}</div></div>
      <div class="panel kpi"><div class="label">Net</div><div class="value num ${cls(s.cashflow.net)}">${usd(s.cashflow.net)}</div><div class="sub dim">savings rate ${s.cashflow.in ? ((s.cashflow.net / s.cashflow.in) * 100).toFixed(0) : 0}%</div></div>
    </div>
    <div class="grid g-21" style="margin-top:14px">
      <div class="panel"><div class="panel-h">Daily spend</div><div id="spend"></div></div>
      <div class="panel"><div class="panel-h">By category</div>${cats.map(c => `<div class="list-row"><span>${esc(c.name)}</span><span class="num">${usd(c.amount, 2)}</span></div><div class="bar" style="margin:-4px 0 6px"><i style="width:${(c.amount / cats[0].amount) * 100}%"></i></div>`).join("")}</div>
    </div>
    <div class="panel" style="margin-top:14px"><div class="panel-h">Transactions</div><table><thead><tr><th>Date</th><th>Description</th><th>Category</th><th>Account</th><th class="r">Amount</th></tr></thead><tbody>
      ${s.transactions.map(t => `<tr><td class="num dim">${esc(t.date)}</td><td>${esc(t.description)}</td><td><span class="tag">${esc(t.category)}</span></td><td class="dim small">${esc(t.account_id)}</td><td class="r num ${cls(t.amount)}">${usd(t.amount, 2)}</td></tr>`).join("")}</tbody></table></div>`;
  Charts.bars($("#spend"), days.map(d => ({ label: d.slice(8), value: byDay[d] })), { height: 200 });
};

views.settings = async () => {
  const c = await api("/api/connectors");
  $("#view").innerHTML = `
    <h1>Connections <span class="dim">mode: ${esc(c.mode)}</span></h1>
    <div class="grid g-2">
      <div class="panel"><div class="panel-h">Sources</div>${c.connectors.map(x => `<div class="list-row"><span><span class="${x.configured ? "ok-dot" : "no-dot"}"></span>${esc(x.name)}</span><span class="dim small">${x.configured ? "ready" : "not set up"}</span></div>`).join("")}</div>
      <div class="panel"><div class="panel-h">How to connect</div>
        <div class="code">1. cp .env.example .env
2. Fill in the sections you use (Robinhood, Schwab, Plaid)
3. Set HUB_MODE=live
4. Schwab only, once:  python -m hub.connectors.schwab
5. Restart:  ./run.sh</div>
        <p class="dim">Banks without Plaid: export a CSV from your bank and drop it in <span class="num">data/imports/</span> named <span class="num">Chase__Checking__checking.csv</span>.</p>
        <p class="dim">Credentials stay in your local .env and data/ folder. The hub binds to 127.0.0.1 only.</p></div>
    </div>`;
};

// ---------- the living world ----------
const STREAM_HEX = Object.fromEntries(World.STREAMS.map(s => [s.key, `rgb(${s.color.join(",")})`]));
const seen = new Set();
let inflow = [];

async function feedWorld(firstLoad) {
  const [s, newsItems, res, idx, wl] = await Promise.all([summary(true), api("/api/news?limit=40"), api("/api/research?limit=60"),
    api("/api/market/indices"), api("/api/market/watchlist")]).catch(() => []);
  if (!s) return;
  const data = {
    portfolio: s.top_holdings.map(h => ({ id: "h:" + h.symbol, title: `${h.symbol} · ${usd(h.value)}`, sub: `${pct(h.day_change_pct)} today · ${pct(h.gain_pct)} all-time`, change: h.day_change_pct, weight: h.weight, action: { quote: h.symbol } })),
    markets: [...idx, ...wl].map(q => ({ id: "m:" + q.symbol, title: `${q.name || q.symbol}  ${q.price.toLocaleString()}`, sub: pct(q.change_pct), change: q.change_pct, action: { quote: q.symbol } })),
    news: newsItems.map(n => ({ id: "n:" + (n.link || n.title), title: n.title, sub: n.source, action: { link: n.link } })),
    research: res.notes.filter(n => n.agent !== "hustle").map(n => ({ id: "r:" + n.id, title: n.title, sub: n.agent === "brief" ? "Market briefing" : "Investing desk", action: { view: "research", agent: n.agent } })),
    hustle: res.notes.filter(n => n.agent === "hustle").map(n => ({ id: "r:" + n.id, title: n.title, sub: "Side-income scout", action: { view: "research", agent: "hustle" } })),
    cash: s.cashflow.categories.map(c => ({ id: "c:" + c.name, title: c.name, sub: `${usd(c.amount)} spent, 30 days`, action: { view: "cashflow" } })),
  };
  World.setData(data);
  let delay = 0;
  for (const [stream, list] of Object.entries(data)) for (const it of list) {
    if (seen.has(it.id)) continue;
    seen.add(it.id);
    if (!firstLoad) { setTimeout(() => World.pulseFrom(stream, it, { size: 3.4, speed: 2.6 }), delay); delay += 350; }
  }
  if (firstLoad) // opening flourish: each stream sends its freshest items down the tree
    Object.entries(data).forEach(([stream, list]) => list.slice(0, 3).forEach((it, i) => setTimeout(() => World.pulseFrom(stream, it, { size: 3 }), 300 + i * 900 + Math.random() * 600)));
  updateWorthHud();
}

function pickItem(it) {
  if (!it || !it.action) return;
  if (it.action.quote) openQuote(it.action.quote);
  else if (it.action.link) window.open(it.action.link, "_blank", "noopener");
  else if (it.action.view) { if (it.action.agent) state.researchFilter = it.action.agent; go(it.action.view); }
}

function arrive(p) {
  if (!p.item) return;
  const stream = p.stream || p.item.stream;
  inflow.unshift({ ...p.item, stream });
  inflow = inflow.slice(0, 7);
  const box = document.getElementById("inflow");
  if (!box) return;
  box.innerHTML = inflow.map((it, i) => `<div class="inflow-item" data-i="${i}" style="${i ? "animation:none" : ""}"><i style="background:${STREAM_HEX[it.stream]};box-shadow:0 0 8px ${STREAM_HEX[it.stream]}"></i>
    <div><div class="k" style="color:${STREAM_HEX[it.stream]}">${esc(World.STREAMS.find(s => s.key === it.stream)?.label || "")}</div><div class="t">${esc(it.title)}</div></div></div>`).join("");
  box.querySelectorAll(".inflow-item").forEach(el => el.addEventListener("click", () => pickItem(inflow[+el.dataset.i])));
}

function updateWorthHud() {
  const s = state.summary, el = document.getElementById("hud-worth");
  if (!s || !el) return;
  el.innerHTML = `<div class="label">NET WORTH</div><div class="value">${usd(s.net_worth)}</div>
    <div class="sub ${cls(s.day_change)}">${s.day_change >= 0 ? "▲" : "▼"} ${usd(Math.abs(s.day_change))} (${pct(s.day_change_pct)}) today</div>
    <div class="hud-legend">${World.STREAMS.map(st => `<span data-stream="${st.key}"><i style="background:${STREAM_HEX[st.key]};box-shadow:0 0 6px ${STREAM_HEX[st.key]}"></i>${st.label}</span>`).join("")}</div>`;
  const target = { portfolio: "portfolio", markets: "markets", news: "news", research: "research", hustle: "research", cash: "cashflow" };
  el.querySelectorAll("[data-stream]").forEach(sp => sp.addEventListener("click", () => { if (sp.dataset.stream === "hustle") state.researchFilter = "hustle"; go(target[sp.dataset.stream]); }));
}

views.nexus = async () => {
  $("#view").innerHTML = `<div class="nexus-hud">
    <div class="hud hud-worth" id="hud-worth"></div>
    <div class="hud hud-inflow"><div class="label">INFLOW</div><div id="inflow"></div></div>
    <div class="hud-hint hud">HOVER A LIGHT TO READ IT · CLICK TO OPEN · PRESS / TO SEARCH</div></div>`;
  updateWorthHud();
  if (inflow.length) { const keep = inflow; inflow = []; keep.reverse().forEach(it => arrive({ item: it })); }
};

async function render() {
  const v = $("#view");
  try { await views[state.view](); }
  catch (e) { console.error(e); v.innerHTML = `<div class="empty">Couldn't load this view: ${esc(e.message)}</div>`; }
  v.querySelectorAll("[data-sym]").forEach(r => r.addEventListener("click", () => openQuote(r.dataset.sym)));
  v.querySelectorAll("[data-go]").forEach(a => a.addEventListener("click", () => go(a.dataset.go)));
}

(async function boot() {
  World.init($("#world-bg"), $("#world-fx"), { onPick: pickItem, onArrive: arrive, inset: 188 });
  tickClock(); setInterval(tickClock, 1000);
  const c = await api("/api/connectors").catch(() => ({ mode: "?" }));
  $("#mode").textContent = c.mode === "live" ? "LIVE accounts" : "DEMO data";
  const h = location.hash.slice(1); if (views[h]) state.view = h;
  go(state.view);
  window.addEventListener("hashchange", () => go(location.hash.slice(1)));
  loadTape();
  setInterval(loadTape, 60_000);
  feedWorld(true);
  setInterval(() => feedWorld(false), 90_000);
  setInterval(() => { if (["overview", "markets"].includes(state.view)) render(); }, 120_000);
})();
