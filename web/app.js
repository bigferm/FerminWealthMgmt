// Fermin Terminal front end. Plain JS, no build step.
const $ = (s, r = document) => r.querySelector(s);
const api = async (path, opts = {}) => {
  // reads give up after 20s so a slow data source shows an error with Retry instead of a blank screen
  const ctl = !opts.method ? new AbortController() : null, timer = ctl && setTimeout(() => ctl.abort(), 20000);
  let r;
  try { r = await fetch(path, { ...opts, signal: ctl?.signal, headers: { "X-Hub": "1", ...(opts.headers || {}) } }); }
  catch (e) { throw new Error(e.name === "AbortError" ? "the data source took too long to answer" : "the hub isn't answering"); }
  finally { clearTimeout(timer); }
  if (!r.ok) { let m = `${r.status}`; try { m = (await r.json()).detail || m; } catch (_) {} throw new Error(m); }
  return r.json();
};
const post = (path, body) => api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
const del = path => api(path, { method: "DELETE" });
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const usd = (v, d = 0) => (v < 0 ? "-" : "") + "$" + Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = v => `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
const cls = v => (v >= 0 ? "up" : "down");
const ago = ts => { const s = (Date.now() - ts) / 1000; return s < 3600 ? `${Math.max(1, Math.round(s / 60))}m` : s < 86400 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86400)}d`; };
const every = m => m < 60 ? `every ${m} min` : m === 60 ? "hourly" : m === 720 ? "twice a day" : m === 1440 ? "daily" : m % 1440 === 0 ? `every ${m / 1440} days` : `every ${+(m / 60).toFixed(1)} hours`;
const VIEW_ORDER = ["nexus", "overview", "portfolio", "markets", "screener", "news", "research", "cashflow", "settings", "insiders"];
// Editorial screen heading: index numeral, oversized title whose letters rise in, one quiet line under it
const vhead = (title, sub = "") => `<header class="vh"><span class="vh-n num">${String(VIEW_ORDER.indexOf(state.view) + 1).padStart(2, "0")}</span>
  <h1 aria-label="${esc(title)}">${(() => { let i = 0; return title.split(" ").map(w => `<span class="w" aria-hidden="true">${[...w].map(c => `<span style="--c:${i++}">${esc(c)}</span>`).join("")}</span>`).join(" "); })()}</h1>
  ${sub ? `<p class="vh-sub">${sub}</p>` : ""}</header>`;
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
  const changed = view !== state.view;
  state.view = view;
  document.querySelectorAll("#rail a").forEach(a => { const on = a.dataset.view === view; a.classList.toggle("active", on); on ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"); });
  moveGlider();
  if (location.hash.slice(1) !== view) history.replaceState(null, "", "#" + view);
  World.setFocus(view === "nexus");
  World.travel(view);
  render(changed);
}

// the active marker slides between rail items instead of jumping
function moveGlider() {
  const a = $("#rail a.active"), g = $("#rail .glider");
  if (!a || !g) return;
  g.style.transform = `translateY(${a.offsetTop}px)`; g.style.height = a.offsetHeight + "px";
}

const COMMANDS = { NEWS: "news", N: "news", SCREEN: "screener", EQS: "screener", PORT: "portfolio", PF: "portfolio",
  MKT: "markets", WEI: "markets", NEXUS: "nexus", TREE: "nexus", RES: "research", AI: "research", CASH: "cashflow", HOME: "overview", CONN: "settings", CONNECT: "settings", LINK: "settings",
  INS: "insiders", INSIDER: "insiders", INSIDERS: "insiders", FORM4: "insiders" };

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
$("#rail").addEventListener("click", e => { const a = e.target.closest("a[data-view]"); if (a) { e.preventDefault(); go(a.dataset.view); } });
$("#refresh").addEventListener("click", async () => {
  const lbl = $("#refresh .lbl"), btn = $("#refresh");
  btn.disabled = true; lbl.textContent = "Refreshing…";
  try { await api("/api/refresh", { method: "POST" }); state.summary = null; await Promise.all([render(), loadTape()]); }
  finally { btn.disabled = false; lbl.textContent = "Refresh"; }
});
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

// Shown wherever account data would go before anything is connected
const emptyAccounts = (what) => `<div class="panel empty-state">
  <h2>Connect an account to see ${what}</h2>
  <p class="dim">Link Robinhood, Schwab, your banks, or upload a statement. Your real balances, holdings and spending show up here as soon as one is connected.</p>
  <a class="btn" href="#settings">Connect an account</a></div>`;

views.overview = async () => {
  const opt = (p, empty) => p.catch(() => empty); // side panels are optional; the overview still opens without them
  const [s, hist, idx, res, newsItems] = await Promise.all([summary(), opt(api("/api/networth/history"), []), opt(api("/api/market/indices"), []), opt(api("/api/research?limit=6"), { notes: [] }), opt(api("/api/news?limit=8"), [])]);
  const v = $("#view");
  if (!s.accounts.length) {
    v.innerHTML = `${vhead("Overview", `${new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}`)}
      ${emptyAccounts("your net worth")}
      <div class="grid g-3" style="margin-top:14px">
        <div class="panel"><div class="panel-h">Markets</div>${idx.map(q => `<div class="list-row"><span>${esc(q.name)}</span><span class="num">${q.price.toLocaleString()} <span class="${cls(q.change_pct)}">${pct(q.change_pct)}</span></span></div>`).join("")}</div>
        <div class="panel"><div class="panel-h">Research desk <a class="amber small" href="#research">Open</a></div>${res.notes.length ? res.notes.map(n => `<div class="list-row" style="display:block"><span class="tag" style="color:${AGENT_COLORS[n.agent]}">${esc(n.agent)}</span>${esc(n.title)}</div>`).join("") : '<div class="empty">No research yet. See the Research Desk to turn it on.</div>'}</div>
        <div class="panel"><div class="panel-h">Headlines <a class="amber small" href="#news">Open</a></div>${newsItems.map(n => `<div class="list-row" style="display:block"><a href="${esc(n.link)}" target="_blank" rel="noopener">${esc(n.title)}</a><div class="dim small">${esc(n.source)}</div></div>`).join("")}</div>
      </div>`;
    return;
  }
  v.innerHTML = `
    ${vhead("Overview", `${new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}`)}
    ${s.errors.length ? `<div class="panel" style="border-color:#ff546866;margin-bottom:14px"><span class="down">Some sources failed:</span> ${s.errors.map(esc).join(" · ")}</div>` : ""}
    <div class="grid g-4">
      <div class="panel kpi hero"><div class="label">Net worth</div><div class="value num" data-count="${s.net_worth}">${usd(s.net_worth)}</div><div class="sub dim">${s.accounts.length} accounts · ${s.institutions.length} institutions</div></div>
      <div class="panel kpi"><div class="label">Today</div><div class="value num ${cls(s.day_change)}">${s.day_change >= 0 ? "+" : ""}${usd(s.day_change)}</div><div class="sub ${cls(s.day_change_pct)}">${pct(s.day_change_pct)} on invested</div></div>
      <div class="panel kpi"><div class="label">Invested</div><div class="value num" data-count="${s.invested}">${usd(s.invested)}</div><div class="sub dim">across brokerage + retirement</div></div>
      <div class="panel kpi"><div class="label">30-day cash flow</div><div class="value num ${cls(s.cashflow.net)}">${usd(s.cashflow.net)}</div><div class="sub dim">in ${usd(s.cashflow.in)} · out ${usd(-s.cashflow.out)}</div></div>
    </div>
    <div class="grid g-21" style="margin-top:14px">
      <div class="panel"><div class="panel-h">Net worth history <span class="dim small">snapshots every 6h</span></div><div id="nw-chart"></div></div>
      <div class="panel"><div class="panel-h">Allocation</div><div style="display:flex;gap:16px;align-items:center"><div id="alloc"></div><div class="legend" id="alloc-legend" style="flex:1"></div></div></div>
    </div>
    <div class="grid g-3" style="margin-top:14px">
      <div class="panel"><div class="panel-h">Markets</div>${idx.map(q => `<div class="list-row"><span>${esc(q.name)}</span><span class="num">${q.price.toLocaleString()} <span class="${cls(q.change_pct)}">${pct(q.change_pct)}</span></span></div>`).join("")}</div>
      <div class="panel"><div class="panel-h">Research desk <a class="amber small" href="#research">Open →</a></div>${res.notes.length ? res.notes.map(n => `<div class="list-row" style="display:block"><div><span class="tag" style="color:${AGENT_COLORS[n.agent]}">${esc(n.agent)}</span>${esc(n.title)}</div></div>`).join("") : '<div class="empty">Agents are warming up…</div>'}</div>
      <div class="panel"><div class="panel-h">Headlines <a class="amber small" href="#news">Open →</a></div>${newsItems.map(n => `<div class="list-row" style="display:block"><a href="${esc(n.link)}" target="_blank" rel="noopener">${esc(n.title)}</a><div class="dim small">${esc(n.source)}</div></div>`).join("")}</div>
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
  if (!s.accounts.length) { $("#view").innerHTML = `${vhead("Portfolio")}${emptyAccounts("your holdings")}`; return; }
  const groups = {};
  s.accounts.forEach(a => (groups[a.institution] ||= []).push(a));
  $("#view").innerHTML = `
    ${vhead("Portfolio", `every account, one view`)}
    <div class="grid g-4">${s.institutions.map(i => `<div class="panel kpi"><div class="label">${esc(i.name)}</div><div class="value num ${i.balance < 0 ? "down" : ""}" data-count="${i.balance}">${usd(i.balance)}</div></div>`).join("")}</div>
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
    ${vhead("Markets", `${esc(idx[0]?.source || "")}`)}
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
    ${vhead("Screener", `${rows.length} matches`)}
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
    ${vhead("Newswire", `${items.length} headlines · refreshes every 10 min`)}
    <div class="chips">${["", ...sources].map(s => `<button class="chip ${pick === s ? "on" : ""}" data-src="${esc(s)}">${esc(s || "All")}</button>`).join("")}</div>
    <div class="panel">${items.filter(i => !pick || i.source === pick).map(n => `<div class="news-item"><span class="num dim">${n.ts ? ago(n.ts * 1000) : ""}</span><span class="src">${esc(n.source)}</span><a href="${esc(n.link)}" target="_blank" rel="noopener">${esc(n.title)}</a></div>`).join("")}</div>`;
  document.querySelectorAll("[data-src]").forEach(b => b.addEventListener("click", () => { state.newsSource = b.dataset.src; render(); }));
};

views.research = async () => {
  const res = await api(`/api/research?limit=100${state.researchFilter ? "&agent=" + state.researchFilter : ""}`);
  const setup = res.agents.some(a => a.status === "needs setup");
  $("#view").innerHTML = `
    ${vhead("Research Desk", setup ? "Off until it's signed in to Claude" : "Agents run on a schedule, around the clock while the app is open")}
    ${setup ? `<div class="panel setup"><h2>Turn on the research agents</h2>
      <p class="dim">The agents use Claude to research the web. Sign in once in Git Bash, then restart the app:</p>
      <div class="code">ant auth login</div>
      <p class="dim small">Or put <span class="num">ANTHROPIC_API_KEY=…</span> in the hub's <span class="num">.env</span> file.</p></div>` : ""}
    <div class="grid g-3">${res.agents.map(a => `<div class="panel agent-card">
      <div class="panel-h" style="margin:0"><span style="color:${AGENT_COLORS[a.key]}">● ${esc(a.label)}</span><button class="ghost small" data-run="${a.key}" ${setup ? 'disabled title="Sign in to Claude first"' : ""}>Run now</button></div>
      <div class="dim">${esc(a.description)}</div>
      <div class="status"><span class="${a.status === "ok" ? "up" : a.status === "error" ? "down" : "dim"}">${esc(a.status)}</span> <span class="dim">· ${every(a.interval_min)}${a.last_run ? " · last " + ago(Date.parse(a.last_run)) + " ago" : ""}</span></div>
      ${setup ? "" : `<div class="dim small">${esc(a.message)}</div>`}</div>`).join("")}</div>
    <div class="chips" style="margin-top:16px">${[["", "All"], ...res.agents.map(a => [a.key, a.label])].map(([k, l]) => `<button class="chip ${state.researchFilter === k ? "on" : ""}" data-filter="${k}">${esc(l)}</button>`).join("")}</div>
    <div class="panel">${res.notes.length ? res.notes.map(n => `<div class="note">
      <h3><span class="tag" style="color:${AGENT_COLORS[n.agent]}">${esc(n.agent)}</span>${esc(n.title)}<button class="pin ${n.pinned ? "on" : ""}" data-pin="${n.id}" data-on="${n.pinned}" title="Pin">★</button></h3>
      <div class="meta">${new Date(n.created_at).toLocaleString()} ${n.tags.map(t => `<span class="tag">${esc(t)}</span>`).join("")}</div>
      <div class="body">${esc(n.body)}</div></div>`).join("") : '<div class="empty">No notes yet. Hit "Run now" on an agent, or wait for its next scheduled run.</div>'}</div>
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
  if (!s.accounts.length) { $("#view").innerHTML = `${vhead("Cash Flow")}${emptyAccounts("your income and spending")}`; return; }
  const cats = s.cashflow.categories;
  const byDay = {};
  s.transactions.forEach(t => { if (t.amount < 0) byDay[t.date] = (byDay[t.date] || 0) - t.amount; });
  const days = Object.keys(byDay).sort().slice(-30);
  $("#view").innerHTML = `
    ${vhead("Cash Flow", `last 30 days`)}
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
  const c = await api("/api/connect");
  const card = (key, mono, name, desc, st, detail) => `
    <div class="panel conn-card">
      <div class="conn-head"><span class="mono">${mono}</span><div><b>${name}</b><div class="dim small">${desc}</div></div>
        <span class="conn-state ${st === "connected" ? "on" : ""}">${st === "connected" ? "● Connected" : st === "idle" ? "Not connected" : "● In progress"}</span></div>
      ${detail ? `<div class="conn-detail">${detail}</div>` : ""}
      <div class="conn-actions"><button class="btn" data-open="${key}">${st === "connected" ? "Manage" : "Connect"}</button>
      ${st !== "idle" ? `<button class="ghost" data-disconnect="${key}">Disconnect</button>` : ""}</div>
    </div>`;
  $("#view").innerHTML = `
    ${vhead("Connect accounts")}
    <p class="dim" style="margin:-6px 0 16px">Link your accounts to bring in your real balances, holdings and spending. Credentials are saved in your ${esc(c.vault)} on this computer and are only ever sent to the institution itself. Every connection is read-only: nothing here can place trades or move money.</p>
    <div class="grid g-2">
      ${card("robinhood", "R", "Robinhood", "Stocks, ETFs, crypto and cash", c.robinhood.state, c.robinhood.account ? `Signed in as <span class="num">${esc(c.robinhood.account)}</span>` : "")}
      ${card("schwab", "S", "Charles Schwab", "Brokerage, IRA and 401(k) positions", c.schwab.state, c.schwab.state === "connected" ? "Schwab requires a fresh login every 7 days. Use Manage to renew." : "")}
      ${card("plaid", "B", "Banks & credit cards", "Chase, Ally, Amex and 12,000+ others through Plaid", c.plaid.state === "keys" ? "keys" : c.plaid.state, c.plaid.banks.length ? c.plaid.banks.map(b => `<span class="tag">${esc(b.institution)}</span>`).join("") : c.plaid.state === "keys" ? "Keys saved. Link your first bank." : "")}
      ${card("csv", "↥", "Upload a statement (CSV)", "No sign-up needed: export transactions from any bank", c.csv.state, c.csv.files.map(f => `<span class="tag">${esc(f.institution)} · ${esc(f.account)}</span>`).join(""))}
      ${card("finviz", "FV", "Finviz Elite", "Insider buying and selling, straight from your Finviz export", c.finviz.state, c.finviz.state === "connected" ? 'Feeding <a class="amber" data-go="insiders">Insider trades</a> and the Nexus.' : "Without it, insider trades come from free OpenInsider data.")}
    </div>`;
  document.querySelectorAll("[data-open]").forEach(b => b.addEventListener("click", () => openConnect(b.dataset.open)));
  document.querySelectorAll("[data-disconnect]").forEach(b => b.addEventListener("click", async () => {
    b.textContent = "Disconnecting…"; await del(`/api/connect/${b.dataset.disconnect}`).catch(() => {}); accountsChanged(); render();
  }));
};

function accountsChanged() {
  state.summary = null;
  feedWorld(false).then(updateModeLabel);
}

function updateModeLabel() {
  const n = state.summary ? state.summary.accounts.length : 0;
  $("#mode").innerHTML = n ? `${n} account${n > 1 ? "s" : ""} connected` : 'No accounts yet · <a id="mode-link" href="#settings">Connect</a>';
}

const field = (name, label, type = "text", extra = "") => `<label class="fld"><span>${label}</span><input class="f" name="${name}" type="${type}" ${extra} autocomplete="off" spellcheck="false"></label>`;
const msg = (text, kind = "") => `<div class="conn-msg ${kind}">${text}</div>`;

function drawer(title, html) {
  $("#drawer").classList.remove("hidden");
  $("#drawer-title").innerHTML = `<b style="font-size:15px">${title}</b>`;
  $("#drawer-body").innerHTML = html;
}

async function openConnect(key) {
  const c = await api("/api/connect");
  ({ robinhood: connectRobinhood, schwab: connectSchwab, plaid: connectPlaid, csv: connectCsv, finviz: connectFinviz })[key](c);
}

function connectRobinhood(c) {
  const st = c.robinhood;
  drawer("Connect Robinhood", `
    <ol class="steps"><li class="on">Sign in</li><li>Verify</li><li>Done</li></ol>
    ${st.state === "connected" ? msg(`Connected as ${esc(st.account)}. Sign in again below to switch accounts.`, "ok") : ""}
    <form id="rh-form" class="stack">
      ${field("username", "Robinhood email", "email", "required")}
      ${field("password", "Password", "password", "required")}
      ${field("mfa_code", "Authenticator code (only if you use an authenticator app)", "text", 'inputmode="numeric" maxlength="8"')}
      <button class="btn">Sign in to Robinhood</button>
    </form>
    <div id="rh-status"></div>
    <p class="dim small">Robinhood has no official API for personal apps, so this uses the open-source robin_stocks library to read your positions and balances. Your login is kept in your ${esc(c.vault)} and used only to talk to Robinhood.</p>`);
  const poll = async () => {
    const s = await api("/api/connect/robinhood");
    const box = $("#rh-status"); if (!box) return;
    const steps = document.querySelectorAll(".steps li");
    if (s.state === "working") { box.innerHTML = msg(`<span class="spin"></span>${esc(s.message)}`); setTimeout(poll, 1500); }
    else if (s.state === "need_code") {
      steps[1].classList.add("on");
      $("#rh-form").classList.add("hidden");
      box.innerHTML = `${msg(esc(s.prompt))}<form id="rh-code" class="stack">${field("code", "Verification code", "text", 'inputmode="numeric" required autofocus')}<button class="btn">Verify</button></form>`;
      $("#rh-code").addEventListener("submit", async e => { e.preventDefault(); await post("/api/connect/robinhood/code", { code: e.target.code.value }); poll(); });
    } else if (s.state === "connected") {
      steps.forEach(l => l.classList.add("on"));
      $("#rh-form").classList.add("hidden");
      box.innerHTML = msg(`Robinhood is connected (${esc(s.account)}). Your holdings are flowing into the hub now.`, "ok");
      accountsChanged(); if (state.view === "settings") render();
    } else if (s.state === "error") { $("#rh-form").classList.remove("hidden"); box.innerHTML = msg(esc(s.message), "err"); }
  };
  $("#rh-form").addEventListener("submit", async e => {
    e.preventDefault(); const f = e.target;
    $("#rh-status").innerHTML = msg('<span class="spin"></span>Starting…');
    await post("/api/connect/robinhood", { username: f.username.value, password: f.password.value, mfa_code: f.mfa_code.value });
    f.password.value = ""; poll();
  });
}

function connectSchwab(c) {
  const st = c.schwab;
  drawer("Connect Charles Schwab", `
    <ol class="steps"><li class="on">Developer app</li><li>Log in</li><li>Paste link</li></ol>
    ${st.state === "connected" ? msg("Connected. Run these steps again any time to renew the weekly login.", "ok") : ""}
    <div class="step-box"><b>1. Create your free Schwab app (one time, about 5 minutes)</b>
      <p class="dim">Schwab only lets personal tools in through its official developer program.</p>
      <ul class="dim"><li>Sign up at <a class="amber" href="https://developer.schwab.com" target="_blank" rel="noopener">developer.schwab.com</a> with your normal Schwab login</li>
      <li>Create an app for <b>Accounts and Trading Production</b></li>
      <li>Set the callback URL to <span class="num amber">${esc(st.callback)}</span></li>
      <li>Wait until the app's status reads <b>Ready For Use</b> (Schwab can take a few days to approve it)</li></ul></div>
    <form id="sw-begin" class="stack step-box"><b>2. Enter your app's keys and log in</b>
      ${field("app_key", st.has_keys ? "App key (saved, leave blank to keep)" : "App key", "text", st.has_keys ? "" : "required")}
      ${field("app_secret", st.has_keys ? "Secret (saved, leave blank to keep)" : "Secret", "password", st.has_keys ? "" : "required")}
      ${field("callback", "Callback URL", "text", `value="${esc(st.callback)}"`)}
      <button class="btn">Open Schwab login</button></form>
    <form id="sw-finish" class="stack step-box hidden"><b>3. Paste the address you landed on</b>
      <p class="dim">After you approve access, Schwab sends your browser to <span class="num">${esc(st.callback)}</span>. That page shows an error, which is expected. Copy the full address from the address bar and paste it here.</p>
      ${field("received_url", "Address from your browser", "text", 'required placeholder="https://127.0.0.1:8182/?code=…"')}
      <button class="btn">Finish connecting</button></form>
    <div id="sw-status"></div>`);
  $("#sw-begin").addEventListener("submit", async e => {
    e.preventDefault(); const f = e.target;
    try {
      const r = await post("/api/connect/schwab/begin", { app_key: f.app_key.value, app_secret: f.app_secret.value, callback: f.callback.value });
      window.open(r.authorization_url, "_blank", "noopener");
      document.querySelectorAll(".steps li")[1].classList.add("on");
      $("#sw-finish").classList.remove("hidden");
      $("#sw-status").innerHTML = msg(`A Schwab login tab opened. If it didn't, <a class="amber" target="_blank" rel="noopener" href="${esc(r.authorization_url)}">open it here</a>.`);
    } catch (err) { $("#sw-status").innerHTML = msg(esc(err.message), "err"); }
  });
  $("#sw-finish").addEventListener("submit", async e => {
    e.preventDefault();
    $("#sw-status").innerHTML = msg('<span class="spin"></span>Finishing…');
    try {
      await post("/api/connect/schwab/finish", { received_url: e.target.received_url.value });
      document.querySelectorAll(".steps li").forEach(l => l.classList.add("on"));
      $("#sw-status").innerHTML = msg("Schwab is connected. Your positions are flowing into the hub now.", "ok");
      accountsChanged(); if (state.view === "settings") render();
    } catch (err) { $("#sw-status").innerHTML = msg(esc(err.message), "err"); }
  });
}

function loadPlaidScript() {
  return new Promise((res, rej) => {
    if (window.Plaid) return res();
    const sc = document.createElement("script"); sc.src = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";
    sc.onload = res; sc.onerror = () => rej(new Error("Couldn't load Plaid Link")); document.head.append(sc);
  });
}

function connectPlaid(c) {
  const st = c.plaid, keys = st.state !== "idle";
  drawer("Connect banks & credit cards", `
    <ol class="steps"><li class="on">Plaid keys</li><li class="${keys ? "on" : ""}">Link banks</li></ol>
    <form id="pl-keys" class="stack step-box ${keys ? "hidden" : ""}"><b>1. Get free Plaid keys (one time)</b>
      <p class="dim">Plaid is the service most finance apps use to read bank accounts. Sign up at <a class="amber" href="https://dashboard.plaid.com/signup" target="_blank" rel="noopener">dashboard.plaid.com</a>, then copy the client ID and secret from Developers → Keys. Use <b>Sandbox</b> to try it with test banks, and request <b>Production</b> access (free for a handful of personal accounts) for your real ones.</p>
      ${field("client_id", "Client ID", "text", "required")}
      ${field("secret", "Secret", "password", "required")}
      <label class="fld"><span>Environment</span><select class="f" name="env" style="width:100%"><option value="sandbox">Sandbox (test banks)</option><option value="production">Production (real banks)</option></select></label>
      <button class="btn">Save keys</button></form>
    <div class="step-box ${keys ? "" : "hidden"}" id="pl-link"><b>2. Link your banks</b> <span class="tag">${esc(st.env)}</span>
      <p class="dim">Each bank opens in Plaid's secure window. Your bank password goes to Plaid and your bank, never to this app.</p>
      <div id="pl-banks">${st.banks.map(b => `<div class="list-row"><span>${esc(b.institution)}</span><button class="ghost small" data-rm="${esc(b.item_id)}">Remove</button></div>`).join("") || '<div class="dim">No banks linked yet.</div>'}</div>
      <div style="display:flex;gap:8px;margin-top:12px"><button class="btn" id="pl-open">+ Link a bank</button><button class="ghost" id="pl-rekey">Change keys</button></div>
      ${st.env === "sandbox" ? '<p class="dim small">Sandbox test login: user_good / pass_good</p>' : ""}</div>
    <div id="pl-status"></div>`);
  $("#pl-keys").addEventListener("submit", async e => {
    e.preventDefault(); const f = e.target;
    $("#pl-status").innerHTML = msg('<span class="spin"></span>Checking keys with Plaid…');
    try { await post("/api/connect/plaid/keys", { client_id: f.client_id.value, secret: f.secret.value, env: f.env.value }); openConnect("plaid"); render(); }
    catch (err) { $("#pl-status").innerHTML = msg(esc(err.message), "err"); }
  });
  $("#pl-rekey")?.addEventListener("click", () => { $("#pl-keys").classList.remove("hidden"); });
  document.querySelectorAll("[data-rm]").forEach(b => b.addEventListener("click", async () => { await del(`/api/connect/plaid/bank/${encodeURIComponent(b.dataset.rm)}`); accountsChanged(); openConnect("plaid"); render(); }));
  $("#pl-open")?.addEventListener("click", async () => {
    $("#pl-status").innerHTML = msg('<span class="spin"></span>Opening Plaid…');
    try {
      await loadPlaidScript();
      const { link_token } = await post("/api/connect/plaid/link-token");
      const handler = window.Plaid.create({
        token: link_token,
        onSuccess: async (public_token, meta) => {
          $("#pl-status").innerHTML = msg('<span class="spin"></span>Saving…');
          await post("/api/connect/plaid/exchange", { public_token, institution: meta?.institution?.name || "Bank" });
          accountsChanged(); openConnect("plaid"); render();
        },
        onExit: err => { $("#pl-status").innerHTML = err ? msg(esc(err.display_message || err.error_message || "Plaid closed"), "err") : ""; },
      });
      handler.open(); $("#pl-status").innerHTML = "";
    } catch (err) { $("#pl-status").innerHTML = msg(esc(err.message), "err"); }
  });
}

function connectCsv(c) {
  drawer("Upload a bank statement", `
    <form id="csv-form" class="stack step-box"><b>Add a CSV export</b>
      <p class="dim">In your bank's website, download transactions as CSV. Columns are detected automatically (date, description, amount or debit/credit, optional balance). Upload a newer file any time to refresh it.</p>
      ${field("institution", "Bank", "text", 'required placeholder="Chase"')}
      ${field("account", "Account name", "text", 'required placeholder="Checking"')}
      <label class="fld"><span>Type</span><select class="f" name="kind" style="width:100%">${["checking", "savings", "credit", "brokerage", "retirement", "loan"].map(k => `<option>${k}</option>`).join("")}</select></label>
      <label class="fld"><span>CSV file</span><input class="f" name="file" type="file" accept=".csv,text/csv" required style="width:100%"></label>
      <button class="btn">Upload</button></form>
    <div id="csv-status"></div>
    <div class="step-box"><b>Uploaded</b>${c.csv.files.map(f => `<div class="list-row"><span>${esc(f.institution)} · ${esc(f.account)}</span><button class="ghost small" data-rmcsv="${esc(f.name)}">Remove</button></div>`).join("") || '<div class="dim">Nothing yet.</div>'}</div>`);
  $("#csv-form").addEventListener("submit", async e => {
    e.preventDefault();
    try { await api("/api/connect/csv", { method: "POST", body: new FormData(e.target) }); accountsChanged(); openConnect("csv"); render(); }
    catch (err) { $("#csv-status").innerHTML = msg(esc(err.message), "err"); }
  });
  document.querySelectorAll("[data-rmcsv]").forEach(b => b.addEventListener("click", async () => { await del(`/api/connect/csv/${encodeURIComponent(b.dataset.rmcsv)}`); accountsChanged(); openConnect("csv"); render(); }));
}

function connectFinviz(c) {
  const st = c.finviz;
  drawer("Connect Finviz Elite", `
    ${st.state === "connected" ? msg("Connected. Paste a new link any time to change which insider trades come in.", "ok") : ""}
    <div class="step-box"><b>1. Copy your insider export link from Finviz</b>
      <ul class="dim"><li>Sign in at <a class="amber" href="https://elite.finviz.com/api-and-exports" target="_blank" rel="noopener">elite.finviz.com</a> (an Elite subscription is needed for exports)</li>
      <li>Open your profile menu, then <b>API and Exports</b>, then <b>Insider trades</b></li>
      <li>Optionally set filters there (buys only, a minimum value), then copy the export link. It ends in <span class="num amber">auth=…</span></li></ul></div>
    <form id="fv-form" class="stack step-box"><b>2. Paste it here</b>
      <p class="dim">The token is saved in your ${esc(c.vault)} on this computer and only ever sent to Finviz. A bare auth token works too, but the full link is more reliable.</p>
      ${field("export", "Export link or auth token", "password", 'required placeholder="https://elite.finviz.com/export/…&auth=…"')}
      <button class="btn">Save and test</button></form>
    <div id="fv-status"></div>`);
  $("#fv-form").addEventListener("submit", async e => {
    e.preventDefault();
    const btn = e.target.querySelector("button"); btn.disabled = true; btn.textContent = "Testing…";
    try {
      const r = await post("/api/connect/finviz", { export: e.target.export.value });
      e.target.export.value = "";
      $("#fv-status").innerHTML = msg(esc(r.message), r.warning ? "err" : "ok");
      if (state.view === "settings") render();
      feedWorld(false);
    } catch (err) { $("#fv-status").innerHTML = msg(esc(err.message), "err"); }
    btn.disabled = false; btn.textContent = "Save and test";
  });
}

// ---------- insider buying and selling ----------
const big = v => (v >= 1e9 ? `$${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(0)}K` : usd(v));
const KIND = { buy: ["Buy", "up"], sell: ["Sale", "down"], option: ["Option", "dim"], other: ["Other", "dim"] };
state.insider = { filter: "all" };

views.insiders = async () => {
  const force = state.insider.force; state.insider.force = false;
  const d = await api(`/api/insider${force ? "?force=true" : ""}`);
  const f = state.insider.filter, t = d.trades;
  const buys = t.filter(x => x.kind === "buy"), sells = t.filter(x => x.kind === "sell"), mine = t.filter(x => x.held);
  const sum = a => a.reduce((n, x) => n + x.value, 0);
  const list = { all: t, buy: buys, sell: sells, mine }[f] || t;
  const src = d.source ? `${d.connected && d.source.startsWith("Finviz") ? "your Finviz export" : "free data"} · updated ${new Date(d.updated * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "no source";
  $("#view").innerHTML = `
    ${vhead("Insider trades", "Form 4 buys and sales by officers, directors and 10% owners")}
    ${d.note ? `<div class="panel" style="border-color:#ffb22466;margin-bottom:14px">${esc(d.note)}</div>` : ""}
    ${!d.connected ? `<div class="panel" style="margin-bottom:14px;display:flex;gap:14px;align-items:center;justify-content:space-between"><span class="dim">Connect Finviz Elite to use your own Finviz insider export. Until then this uses free OpenInsider data.</span><button class="btn" id="ins-connect">Connect Finviz</button></div>` : ""}
    <div class="grid g-4">
      <div class="panel kpi"><div class="label">Insider buying</div><div class="value num up">${big(sum(buys))}</div><div class="sub dim">${buys.length} purchases</div></div>
      <div class="panel kpi"><div class="label">Insider selling</div><div class="value num down">${big(sum(sells))}</div><div class="sub dim">${sells.length} sales</div></div>
      <div class="panel kpi"><div class="label">In your holdings</div><div class="value num">${mine.length}</div><div class="sub dim">${d.held.length ? `trades across ${d.holdings.length} of your ${d.held.length} stocks` : "connect a brokerage to match"}</div></div>
      <div class="panel kpi"><div class="label">Source</div><div class="value" style="font-size:16px">${d.source ? esc(d.source.split(" ")[0]) : "—"}</div><div class="sub dim">${src}</div></div>
    </div>
    ${d.holdings.length ? `<div class="panel" style="margin-top:14px"><div class="panel-h">Your holdings with insider activity</div>
      <div class="grid g-4">${d.holdings.map(h => `<div class="ins-hold click" data-sym="${esc(h.ticker)}">
        <div class="sym">${esc(h.ticker)}</div>
        <div class="num ${h.net >= 0 ? "up" : "down"}">${h.net >= 0 ? "Net buying " : "Net selling "}${big(Math.abs(h.net))}</div>
        <div class="dim small">${h.buys} buy${h.buys === 1 ? "" : "s"} ${big(h.bought)} · ${h.sells} sale${h.sells === 1 ? "" : "s"} ${big(h.sold)}</div>
        <div class="ins-bar"><i class="b" style="flex:${h.bought || 0.0001}"></i><i class="s" style="flex:${h.sold || 0.0001}"></i></div></div>`).join("")}</div></div>` : ""}
    <div class="chips" style="margin-top:16px">${[["all", "All"], ["buy", "Buys"], ["sell", "Sales"], ["mine", "My holdings"]].map(([k, l]) => `<button class="chip ${f === k ? "on" : ""}" data-insf="${k}">${l}</button>`).join("")}
      <button class="ghost small" id="ins-reload" style="margin-left:auto">↻ Reload</button></div>
    <div class="panel">${list.length ? `<table class="ins-table"><thead><tr><th>Filed</th><th>Ticker</th><th>Insider</th><th>Role</th><th>Type</th><th class="r">Price</th><th class="r">Shares</th><th class="r">Value</th><th class="r">Owns after</th><th></th></tr></thead><tbody>
      ${list.slice(0, 300).map(x => `<tr class="click ${x.held ? "held" : ""}" data-sym="${esc(x.ticker)}">
        <td class="num dim">${esc(x.filed || x.date)}</td><td class="sym">${esc(x.ticker)}${x.held ? ' <span class="tag held-tag">YOU OWN</span>' : ""}</td>
        <td>${esc(x.owner)}</td><td class="dim small">${esc(x.relationship)}</td><td class="${KIND[x.kind][1]}">${KIND[x.kind][0]}</td>
        <td class="r num">${x.price ? usd(x.price, 2) : ""}</td><td class="r num">${x.shares.toLocaleString()}</td><td class="r num ${KIND[x.kind][1]}">${big(x.value)}</td>
        <td class="r num dim">${x.owned ? x.owned.toLocaleString() : ""}</td><td>${x.link ? `<a class="amber small" href="${esc(x.link)}" target="_blank" rel="noopener" data-stop>Form 4</a>` : ""}</td></tr>`).join("")}</tbody></table>`
      : `<div class="empty">${f === "mine" ? (d.held.length ? "No recent insider trades in the stocks you hold." : "Connect a brokerage account to match insider trades to your holdings.") : d.source ? "No trades match." : "No insider data yet."}</div>`}</div>
    <div class="dim small" style="margin-top:10px">Insiders sell for many reasons (taxes, diversification, planned 10b5-1 sales). Clustered open-market buying is usually the stronger signal. Not financial advice.</div>`;
  document.querySelectorAll("[data-insf]").forEach(b => b.addEventListener("click", () => { state.insider.filter = b.dataset.insf; render(); }));
  $("#ins-reload").addEventListener("click", e => { e.target.textContent = "…"; state.insider.force = true; render(); });
  $("#ins-connect")?.addEventListener("click", () => openConnect("finviz"));
  document.querySelectorAll("[data-stop]").forEach(a => a.addEventListener("click", e => e.stopPropagation()));
};

// ---------- updates from the project's GitHub branch ----------
async function checkUpdate() {
  const u = await api("/api/update").catch(() => null), btn = $("#update-btn");
  if (!u || !u.supported || !u.behind) { btn.classList.add("hidden"); return; }
  btn.textContent = `Update ready (${u.behind} new change${u.behind > 1 ? "s" : ""})`;
  btn.title = u.changes.join("\n");
  btn.classList.remove("hidden");
}
$("#update-btn").addEventListener("click", async () => {
  const btn = $("#update-btn");
  btn.disabled = true; btn.textContent = "Updating…";
  try {
    await post("/api/update");
    if (window.pywebview?.api?.restart_app) { btn.textContent = "Restarting…"; window.pywebview.api.restart_app(); }
    else { btn.textContent = "Updated. Restart the hub to finish"; }
  } catch (err) { btn.disabled = false; btn.textContent = "Update failed. Try again"; btn.title = err.message; }
});

// which code is running, so it's easy to confirm an update took
async function showVersion() {
  const v = await api("/api/version").catch(() => null), el = $("#version");
  if (!v) return;
  el.innerHTML = v.stale ? `Version ${esc(v.running)} · <a href="#" id="restart-link" class="amber">restart to finish update</a>` : `Version ${esc(v.running)}`;
  $("#restart-link")?.addEventListener("click", e => { e.preventDefault(); if (window.pywebview?.api?.restart_app) window.pywebview.api.restart_app(); else el.textContent = "Close and reopen Fermin Terminal to finish the update."; });
}

// ---------- the living world ----------
const STREAM_HEX = Object.fromEntries(World.STREAMS.map(s => [s.key, `rgb(${s.color.join(",")})`]));
const seen = new Set();
let inflow = [];

async function feedWorld(firstLoad) {
  // each source is optional: a slow market feed shouldn't keep the tree from showing the rest
  const opt = (p, empty) => p.catch(() => empty);
  const [s, newsItems, res, idx, wl] = await Promise.all([opt(summary(true), null), opt(api("/api/news?limit=40"), []), opt(api("/api/research?limit=60"), { notes: [] }),
    opt(api("/api/market/indices"), []), opt(api("/api/market/watchlist"), [])]);
  if (!s) return;
  const data = {
    portfolio: s.top_holdings.map(h => ({ id: "h:" + h.symbol, title: `${h.symbol} · ${usd(h.value)}`, sub: `${pct(h.day_change_pct)} today · ${pct(h.gain_pct)} all-time`, change: h.day_change_pct, weight: h.weight, action: { quote: h.symbol } })),
    markets: [...idx, ...wl].map(q => ({ id: "m:" + q.symbol, title: `${q.name || q.symbol}  ${q.price.toLocaleString()}`, sub: pct(q.change_pct), change: q.change_pct, action: { quote: q.symbol } })),
    news: newsItems.map(n => ({ id: "n:" + (n.link || n.title), title: n.title, sub: n.source, action: { link: n.link } })),
    research: res.notes.filter(n => n.agent !== "hustle").map(n => ({ id: "r:" + n.id, title: n.title, sub: n.agent === "brief" ? "Market briefing" : "Investing desk", action: { view: "research", agent: n.agent } })),
    hustle: res.notes.filter(n => n.agent === "hustle").map(n => ({ id: "r:" + n.id, title: n.title, sub: "Side-income scout", action: { view: "research", agent: "hustle" } })),
    cash: s.cashflow.categories.map(c => ({ id: "c:" + c.name, title: c.name, sub: `${usd(c.amount)} spent, 30 days`, action: { view: "cashflow" } })),
  };
  const ins = await api("/api/insider").catch(() => null);
  if (ins) data.insider = [...ins.trades.filter(t => t.held), ...ins.trades.filter(t => !t.held && t.kind === "buy"), ...ins.trades.filter(t => !t.held && t.kind === "sell")]
    .slice(0, 40).map(t => ({ id: "i:" + t.id, title: `${t.ticker} · ${t.kind === "buy" ? "insider bought" : t.kind === "sell" ? "insider sold" : "insider " + (t.label || "trade").toLowerCase()} ${big(t.value)}`,
      sub: `${t.owner}${t.relationship ? ", " + t.relationship : ""}${t.held ? " · you own this" : ""}`, change: t.kind === "buy" ? 1 : t.kind === "sell" ? -1 : 0, action: { view: "insiders", held: t.held } }));
  World.setData(data);
  // price histories for the ribbons that orbit the tree
  const syms = [...new Set(["SPY", ...s.top_holdings.slice(0, 6).map(h => h.symbol)])].slice(0, 7);
  Promise.all(syms.map(sym => api(`/api/market/history/${encodeURIComponent(sym)}?period=3mo`).then(hist => {
    const h = s.top_holdings.find(x => x.symbol === sym), q = idx.concat(wl).find(x => x.symbol === sym);
    const closes = hist.map(r => r.close);
    const change = h ? h.day_change_pct : q ? q.change_pct : (closes.at(-1) / closes.at(-2) - 1) * 100;
    return closes.length > 5 ? { symbol: sym, points: closes, change } : null;
  }).catch(() => null))).then(r => World.setData({ ribbons: r.filter(Boolean) }));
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
  else if (it.action.view) { if (it.action.agent) state.researchFilter = it.action.agent; if (it.action.held) state.insider.filter = "mine"; go(it.action.view); }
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
  el.innerHTML = (s.accounts.length ? `<div class="label">Net worth</div><div class="value" data-count="${s.net_worth}">${usd(s.net_worth)}</div>
    <div class="sub ${cls(s.day_change)}">${s.day_change >= 0 ? "▲" : "▼"} ${usd(Math.abs(s.day_change))} (${pct(s.day_change_pct)}) today</div>`
    : `<div class="label">Net worth</div><div class="value dim-value">Not connected yet</div>
    <a class="btn" href="#settings" style="margin-top:12px;display:inline-block">Connect an account</a>`) + `
    <div class="hud-legend">${World.STREAMS.map(st => `<span data-stream="${st.key}" role="link" tabindex="0"><i style="background:${STREAM_HEX[st.key]};box-shadow:0 0 6px ${STREAM_HEX[st.key]}"></i>${st.label}</span>`).join("")}</div>`;
  const target = { portfolio: "portfolio", markets: "markets", news: "news", research: "research", hustle: "research", cash: "cashflow", insider: "insiders" };
  el.querySelectorAll("[data-stream]").forEach(sp => sp.addEventListener("click", () => { if (sp.dataset.stream === "hustle") state.researchFilter = "hustle"; go(target[sp.dataset.stream]); }));
  el.querySelectorAll("[data-stream]").forEach(sp => sp.addEventListener("keydown", e => { if (e.key === "Enter") sp.click(); }));
  countUp(el);
}

views.nexus = async () => {
  await summary().catch(() => null);
  $("#view").innerHTML = `<div class="nexus-hud">
    <div class="hud hud-worth" id="hud-worth"></div>
    <div class="hud hud-inflow"><div class="label">Just arrived</div><div id="inflow"></div></div>
    <div class="hud-hint hud">Drag or use the arrow keys to walk around the tree, scroll to move closer. Click a light to open it.</div></div>`;
  updateWorthHud();
  if (inflow.length) { const keep = inflow; inflow = []; keep.reverse().forEach(it => arrive({ item: it })); }
};

const TITLES = { nexus: "Nexus", overview: "Overview", portfolio: "Portfolio", markets: "Markets", screener: "Screener", news: "Newswire", research: "Research Desk", cashflow: "Cash Flow", settings: "Connect accounts", insiders: "Insider trades" };
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
let renderSeq = 0, building = 0;
const LIVE = document.getElementById("view"); // the on-screen view; offscreen stages borrow its id while they build

// Views draw into an offscreen node, so a slow screen never leaves the last one showing.
// A screen change fades the old one out while the camera moves, then the new one rises in.
async function render(transition) {
  const real = LIVE, seq = ++renderSeq, view = state.view, t0 = performance.now();
  const animate = transition && !reducedMotion, wasEmpty = !real.childElementCount;
  if (animate) real.classList.add("leaving");
  // views write to #view; while they build, that id points at an offscreen stage laid out at
  // the same size (so charts measure correctly), placed first so its ids win over the old screen's
  const stage = document.createElement("main");
  stage.className = "stage"; stage.style.width = real.clientWidth + "px"; stage.style.height = real.clientHeight + "px";
  real.id = "view-live"; stage.id = "view"; real.parentNode.prepend(stage); building++; // newest stage first
  const loading = setTimeout(() => {
    if (seq !== renderSeq || view === "nexus" || !(transition || wasEmpty)) return; // quiet refreshes keep the screen
    real.classList.remove("leaving");
    real.innerHTML = `${vhead(TITLES[view])}<div class="panel loading"><span class="spin"></span>Loading ${esc(TITLES[view].toLowerCase())}…</div>`;
  }, 280);
  let failed = null;
  try { await views[view](); } catch (e) { console.error(e); failed = e; }
  clearTimeout(loading);
  stage.remove(); if (!--building) real.id = "view";
  if (seq !== renderSeq) return; // the person already moved on
  if (animate) await new Promise(r => setTimeout(r, Math.max(0, 180 - (performance.now() - t0))));
  real.classList.remove("leaving");
  if (failed) real.innerHTML = `${vhead(TITLES[view])}<div class="panel error-state"><h2>Couldn't load ${esc(TITLES[view])}</h2>
      <p class="dim">${esc(failed.message)}. Check your internet connection, then try again.</p><button class="btn" id="retry">Retry</button></div>`;
  else real.replaceChildren(...stage.childNodes);
  real.classList.toggle("quiet", !(transition || failed || wasEmpty));
  wire(real);
  real.querySelector("#retry")?.addEventListener("click", () => render(true));
  if (transition || failed || wasEmpty) { reveal(real); real.scrollTop = 0; } else countUp(real);
}

function wire(v) {
  v.querySelectorAll("[data-sym]").forEach(r => r.addEventListener("click", () => openQuote(r.dataset.sym)));
  v.querySelectorAll("[data-go]").forEach(a => a.addEventListener("click", () => go(a.dataset.go)));
}

// staggered entrance: panels rise and sharpen one after another, numbers count up
function reveal(v) {
  v.classList.remove("reveal"); void v.offsetWidth; v.classList.add("reveal");
  let i = 0;
  v.querySelectorAll(":scope > *, :scope > .grid > *").forEach(el => { if (!el.classList.contains("grid")) el.style.setProperty("--i", i++); });
  countUp(v);
}

function countUp(root) {
  root.querySelectorAll("[data-count]").forEach(el => {
    const to = +el.dataset.count, txt = el.textContent;
    if (reducedMotion || !isFinite(to) || el._counted) return;
    el._counted = true;
    const t0 = performance.now(), dur = 1100;
    const step = now => {
      const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 4);
      el.textContent = k < 1 ? usd(to * e) : txt;
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

(async function boot() {
  const railWidth = () => $("#rail").getBoundingClientRect().width || 188;
  World.init($("#world-bg"), $("#world-fx"), { onPick: pickItem, onArrive: arrive, inset: railWidth() });
  addEventListener("resize", () => { World.setInset(railWidth()); moveGlider(); });
  tickClock(); setInterval(tickClock, 1000);
  summary().then(updateModeLabel).catch(() => {});
  const h = location.hash.slice(1); if (views[h]) state.view = h;
  go(state.view);
  window.addEventListener("hashchange", () => go(location.hash.slice(1)));
  loadTape();
  setInterval(loadTape, 60_000);
  feedWorld(true);
  checkUpdate(); setInterval(checkUpdate, 6 * 3600 * 1000);
  showVersion(); setInterval(showVersion, 10 * 60 * 1000);
  setInterval(() => feedWorld(false), 90_000);
  setInterval(() => { if (["overview", "markets"].includes(state.view)) render(); }, 120_000);
})();
