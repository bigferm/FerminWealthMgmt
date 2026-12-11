// Fermin Terminal front end. Plain JS, no build step.
const $ = (s, r = document) => r.querySelector(s);
// Reads give up after 20s (45s for market and forecast calls, whose first cold fetch can be slow), so a stuck data source
// shows an error with Retry instead of a blank screen. After 6s a visible "still working" hint appears.
const SLOW_PATH = /^\/api\/(market|forecast)\//, SLOW_HINT_MS = 6000;
let hinted = 0;
const api = async (path, opts = {}) => {
  const { quiet, ...init } = opts; opts = init; // quiet: background refreshes never show the 'still working' hint
  const isRead = !opts.method, ctl = isRead ? new AbortController() : null;
  const timer = ctl && setTimeout(() => ctl.abort(), SLOW_PATH.test(path) ? 45000 : 20000);
  let hint = isRead && !quiet && setTimeout(() => { hint = "on"; hinted++; toast("Still working. Market data can take up to 45 seconds the first time.", true); }, SLOW_HINT_MS);
  let r;
  try { r = await fetch(path, { ...opts, signal: ctl?.signal, headers: { "X-Hub": "1", ...(opts.headers || {}) } }); }
  catch (e) { throw new Error(e.name === "AbortError" ? "the data source took too long to answer" : "the hub isn't answering"); }
  finally { clearTimeout(timer); clearTimeout(hint); if (hint === "on" && !--hinted) toast(""); }
  if (!r.ok) { let m = `${r.status}`; try { m = (await r.json()).detail || m; } catch (_) {} throw new Error(m); }
  return r.json();
};
const post = (path, body) => api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
const del = path => api(path, { method: "DELETE" });
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const usd = (v, d = 0) => (v < 0 ? "-" : "") + "$" + Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
const safeUrl = u => (/^https?:\/\//i.test(String(u || "")) ? u : "");
const pct = v => `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
const cls = v => (v >= 0 ? "up" : "down");
const ago = ts => { const s = (Date.now() - ts) / 1000; return s < 3600 ? `${Math.max(1, Math.round(s / 60))}m` : s < 86400 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86400)}d`; };
const every = m => m < 60 ? `every ${m} min` : m === 60 ? "hourly" : m === 720 ? "twice a day" : m === 1440 ? "daily" : m % 1440 === 0 ? `every ${m / 1440} days` : `every ${+(m / 60).toFixed(1)} hours`;
const VIEW_ORDER = ["nexus", "overview", "portfolio", "cashflow", "assets", "rebalance", "markets", "screener", "news", "research", "forecast", "plays", "brief", "alerts", "settings"]; // rail order; keys 1-9 then 0 open the first ten
// Editorial screen heading: index numeral, oversized title whose letters rise in, one quiet line under it
const vhead = (title, sub = "") => `<header class="vh"><span class="vh-n num">${String(VIEW_ORDER.indexOf(state.view) + 1).padStart(2, "0")}</span>
  <h1 aria-label="${esc(title)}">${(() => { let i = 0; return title.split(" ").map(w => `<span class="w" aria-hidden="true">${[...w].map(c => `<span style="--c:${i++}">${esc(c)}</span>`).join("")}</span>`).join(" "); })()}</h1>
  ${sub ? `<p class="vh-sub">${sub}</p>` : ""}</header>`;
const AGENT_COLORS = { investing: "#5aa9ff", hustle: "#2bd486", brief: "#ffb224" };

const state = { view: "nexus", summary: null, researchFilter: "", screener: { sort: "change_pct", desc: true } };

// ---------- shared UI helpers: toast, announcements, skeletons, empty and error states ----------
let toastTimer;
function toast(text, sticky) {
  const t = $("#toast"); if (!t) return;
  clearTimeout(toastTimer);
  t.textContent = text; t.classList.toggle("show", !!text);
  if (text && !sticky) toastTimer = setTimeout(() => t.classList.remove("show"), 4500);
}
const announce = text => { const el = $("#sr-status"); if (el) { el.textContent = ""; setTimeout(() => el.textContent = text, 50); } };
const skel = (n = 3, big = false) => `<div class="fx-load" role="status" aria-busy="true"><span class="sr">Loading</span>${big ? '<div class="skel big"></div>' : ""}${Array.from({ length: n }, (_, i) => `<div class="skel line ${i % 3 === 2 ? "short" : i % 3 === 1 ? "mid" : ""}"></div>`).join("")}</div>`;
const skelPanels = n => `<div class="grid g-3" role="status" aria-busy="true"><span class="sr">Loading</span>${Array.from({ length: n }, () => `<div class="panel skel-panel"><div class="skel line short"></div><div class="skel big"></div><div class="skel line"></div><div class="skel line mid"></div></div>`).join("")}</div>
  <div class="panel skel-panel"><div class="skel line short"></div><div class="skel chart"></div></div>`;
const friendly = e => {
  const m = String(e?.message || e || "");
  if (/too long/.test(m)) return "The data source is slow to answer right now.";
  if (/isn't answering/.test(m)) return "The Fermin hub isn't responding. Check that the app is still running.";
  return m ? m.charAt(0).toUpperCase() + m.slice(1) + (/[.!?]$/.test(m) ? "" : ".") : "Something went wrong.";
};
// Empty state: say what is missing, then offer the next step
const emptyBlock = (title, text, cta = "") => `<div class="empty"><p><b>${esc(title)}</b></p>${text ? `<p class="dim">${text}</p>` : ""}${cta}</div>`;
const isDemo = s => { const r = s ? s.accounts.filter(a => a.source !== "manual") : []; return r.length > 0 && r.every(a => a.source === "demo"); }; // manual items never make real data look demo
const store = {
  get: k => { try { return localStorage.getItem(k); } catch (_) { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch (_) {} },
};
const WELCOME_KEY = "fermin.welcome";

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
    const [idx, wl] = await Promise.all([api("/api/market/indices", { quiet: true }), api("/api/market/watchlist", { quiet: true })]);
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
  const a = $("#rail a.active"), g = $("#rail .glider"), rail = $("#rail");
  if (!a || !g) return;
  if (rail.scrollWidth > rail.clientWidth + 2) rail.scrollTo({ left: a.offsetLeft - (rail.clientWidth - a.offsetWidth) / 2, behavior: "auto" }); // horizontal strip on narrow screens
  g.style.transform = `translateY(${a.offsetTop}px)`; g.style.height = a.offsetHeight + "px";
}

// Command scheme: type a ticker (NVDA) to open a quote, or put ":" in front for a command (:brief, :res, :cash).
// A few long, unambiguous words also work bare (NEWS, BRIEF, REBAL). Words that are real tickers (RES, CASH, HOME, TREE, LINK...) need the colon.
const COMMANDS = { NEWS: "news", SCREEN: "screener", EQS: "screener", PORT: "portfolio", PF: "portfolio", MKT: "markets", WEI: "markets",
  NEXUS: "nexus", TREE: "nexus", RES: "research", CASH: "cashflow", FCST: "forecast", FORECAST: "forecast", PLAYS: "plays", MONEY: "plays",
  ADV: "plays", HOME: "overview", OVERVIEW: "overview", CONN: "settings", CONNECT: "settings", LINK: "settings", HELP: "help",
  BRIEF: "brief", ALERTS: "alerts", ALERT: "alerts", REBAL: "rebalance", REBALANCE: "rebalance", ASSETS: "assets", HEALTH: "settings" };
const BARE_OK = new Set(["NEWS", "SCREEN", "PORT", "MKT", "NEXUS", "FCST", "FORECAST", "PLAYS", "OVERVIEW", "CONNECT", "BRIEF", "ALERTS", "REBAL", "ASSETS"]);
$("#cmd-list").innerHTML = ["BRIEF", "ALERTS", "REBAL", "ASSETS", "NEWS", "SCREEN", "PORT", "MKT", "RES", "CASH", "FCST", "PLAYS", "CONNECT", "TREE", "HELP"].map(c => `<option value=":${c}">`).join("");
const TICKER = /^[A-Z0-9.^=-]{1,12}$/;

$("#cmd").addEventListener("submit", e => {
  e.preventDefault();
  let v = $("#cmd-input").value.trim().toUpperCase().replace(/\s+GO$/, "");
  if (!v) return;
  const forceTicker = v.startsWith("$"); if (forceTicker) v = v.slice(1).trim();
  const colon = v.startsWith(":"); if (colon) v = v.slice(1).trim();
  if (colon) { if (!COMMANDS[v]) { toast(`Unknown command ":${v.slice(0, 20)}". Try :brief, :alerts, :rebal, :assets or press ? for the list.`); return; } clear(); return v === "HELP" ? showHelp() : go(COMMANDS[v]); }
  if (!forceTicker && BARE_OK.has(v)) { clear(); return go(COMMANDS[v]); }
  if (!TICKER.test(v)) { toast(`"${v.slice(0, 20)}" is not a ticker or command. Try NVDA, :brief or press ? for help.`); return; }
  clear(); openQuote(v);
  function clear() { $("#cmd-input").value = ""; $("#cmd-input").blur(); }
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape") { if (closeOverlays()) return; }
  if (e.target.matches?.("input, select, textarea")) { if (e.key === "Escape") e.target.blur(); return; }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (document.querySelector(".scrim")) return;
  if (e.key === "/") { e.preventDefault(); $("#cmd-input").focus(); return; }
  if (e.key === "?") { e.preventDefault(); showHelp(); return; }
  if (e.key === "Escape") closeDrawer();
  const links = [...document.querySelectorAll("#rail a")], k = "1234567890".indexOf(e.key); // 1-9 then 0 open the first ten rail items; C opens Connect accounts; A toggles alerts
  if (k >= 0 && k < links.length) go(links[k].dataset.view); else if (e.key.toLowerCase() === "c") go("settings");
});
$("#rail").addEventListener("click", e => { const a = e.target.closest("a[data-view]"); if (a) { e.preventDefault(); go(a.dataset.view); } });
$("#refresh").addEventListener("click", async () => {
  const lbl = $("#refresh .lbl"), btn = $("#refresh");
  btn.disabled = true; lbl.textContent = "Refreshing…";
  try { await api("/api/refresh", { method: "POST" }); state.summary = null; await Promise.all([render(), loadTape()]); toast("Data refreshed."); }
  catch (e) { toast(`Couldn't refresh. ${friendly(e)}`); }
  finally { btn.disabled = false; lbl.textContent = "Refresh"; }
});
$("#drawer-close").addEventListener("click", closeDrawer);
let drawerOpener = null;
function openDrawerShell() {
  const d = $("#drawer");
  window.Alerts?.close(false);
  if (d.classList.contains("hidden")) drawerOpener = document.activeElement;
  d.classList.remove("hidden");
  $("#drawer-close").focus({ preventScroll: true });
}
function closeDrawer() {
  const d = $("#drawer"); if (d.classList.contains("hidden")) return false;
  d.classList.add("hidden");
  if (drawerOpener && document.contains(drawerOpener) && drawerOpener !== document.body) drawerOpener.focus({ preventScroll: true });
  drawerOpener = null; return true;
}
// Esc closes the topmost layer: help, tour, then the drawer
function closeOverlays() {
  if ($(".scrim")) { hideHelp(); return true; }
  if ($(".tour")) { endTour(); return true; }
  return closeDrawer();
}

// ---------- shortcut help (press ?) ----------
let helpOpener = null;
function showHelp() {
  if ($(".scrim")) return;
  helpOpener = document.activeElement;
  const k = (...ks) => ks.map(x => `<kbd>${x}</kbd>`).join(" ");
  const sc = document.createElement("div"); sc.className = "scrim";
  sc.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="help-t"><h2 id="help-t">Keyboard shortcuts <button class="ghost small" type="button" id="help-x" aria-label="Close shortcuts">Close</button></h2>
    <dl class="keys">
      <dt>${k("1")} to ${k("9")}, ${k("0")}</dt><dd>Switch screen, in the order of the left menu (first ten)</dd>
      <dt>${k("C")}</dt><dd>Connect accounts</dd>
      <dt>${k("A")}</dt><dd>Open or close the alerts panel (the bell)</dd>
      <dt>${k("/")}</dt><dd>Jump to the command bar</dd>
      <dt>Ticker, then ${k("Enter")}</dt><dd>Open a quote, for example NVDA</dd>
      <dt>${k(":")}+command</dt><dd>Run a command: <b>:brief :alerts :rebal :assets :news :screen :port :mkt :res :cash :fcst :plays :connect :tree :help</b></dd>
      <dt>BRIEF, REBAL, NEWS&hellip;</dt><dd>Long unambiguous commands also work without the colon. Short words that are real tickers (RES, CASH, HOME) need it</dd>
      <dt>${k("$")}+ticker</dt><dd>Force a quote when a ticker is also a command, for example $CASH</dd>
      <dt>${k("&larr;")} ${k("&rarr;")} ${k("Home")} ${k("End")}</dt><dd>Read values on a focused chart</dd>
      <dt>${k("Esc")}</dt><dd>Close the quote panel or a dialog</dd>
      <dt>${k("?")}</dt><dd>Show this list</dd>
    </dl></div>`;
  document.body.append(sc);
  const modal = sc.firstElementChild, x = $("#help-x");
  x.focus();
  sc.addEventListener("click", e => { if (e.target === sc) hideHelp(); });
  x.addEventListener("click", hideHelp);
  modal.addEventListener("keydown", e => { if (e.key === "Tab") { e.preventDefault(); x.focus(); } });
}
function hideHelp() { $(".scrim")?.remove(); helpOpener?.focus?.({ preventScroll: true }); helpOpener = null; }
$("#help-btn").addEventListener("click", showHelp);

async function summary(force, quiet) {
  if (!state.summary || force) state.summary = await api("/api/summary", quiet ? { quiet: true } : {});
  return state.summary;
}

// ---------- quote drawer ----------
async function openQuote(sym) {
  openDrawerShell();
  $("#drawer-title").innerHTML = `<h2 class="sym" style="font-size:16px">${esc(sym)}</h2>`;
  $("#drawer-body").innerHTML = skel(4, true);
  try {
    const { quote: q } = await api(`/api/market/quote/${encodeURIComponent(sym)}`);
    const s = state.summary?.top_holdings.find(h => h.symbol === sym);
    $("#drawer-body").innerHTML = `
      <div class="kpi"><div class="value">${q.price.toLocaleString(undefined, { minimumFractionDigits: 2 })}</div>
      <div class="sub ${cls(q.change_pct)}">${q.change >= 0 ? "+" : ""}${q.change.toFixed(2)} (${pct(q.change_pct)}) <span class="dim">· vol ${q.volume.toLocaleString()} · ${esc(q.source)}</span></div></div>
      <div style="margin:14px 0 6px" class="seg" id="periods" role="group" aria-label="Chart period">${["1mo", "3mo", "6mo", "1y", "5y"].map(p => `<button type="button" data-p="${p}" class="${p === "6mo" ? "on" : ""}" aria-pressed="${p === "6mo"}">${p.toUpperCase()}</button>`).join("")}</div>
      <div id="q-chart"></div>
      <div class="panel"><h2 class="panel-h">Forecast <span class="dim small">next 30 to 180 days</span></h2><div id="q-fc"></div></div>
      ${s ? `<div class="panel"><h2 class="panel-h">Your position</h2>
        <div class="list-row"><span class="dim">Shares</span><span class="num">${s.quantity.toLocaleString()}</span></div>
        <div class="list-row"><span class="dim">Market value</span><span class="num">${usd(s.value, 2)}</span></div>
        <div class="list-row"><span class="dim">Total gain</span><span class="num ${cls(s.gain)}">${usd(s.gain, 2)} (${pct(s.gain_pct)})</span></div>
        <div class="list-row"><span class="dim">Weight</span><span class="num">${s.weight.toFixed(1)}%</span></div>
        <div class="list-row"><span class="dim">Held at</span><span>${s.accounts.map(esc).join(", ")}</span></div></div>` : ""}
      <div class="dim small">Links: <a class="amber" target="_blank" rel="noopener" href="https://finviz.com/quote.ashx?t=${encodeURIComponent(sym)}">Finviz</a> ·
        <a class="amber" target="_blank" rel="noopener" href="https://finance.yahoo.com/quote/${encodeURIComponent(sym)}">Yahoo</a> ·
        <a class="amber" target="_blank" rel="noopener" href="https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${encodeURIComponent(sym)}">SEC filings</a></div>`;
    const draw = async p => {
      const box = $("#q-chart"); box.innerHTML = skel(1);
      try {
        const h = await api(`/api/market/history/${encodeURIComponent(sym)}?period=${p}`);
        Charts.line(box, h.map(r => ({ x: r.date, y: r.close })), { height: 240, yFormat: v => v.toFixed(2), label: `${sym} closing price, ${p}` });
      } catch (e) { box.innerHTML = `<div class="fx-err" role="alert"><span class="down">Couldn't load the chart.</span> <span class="dim">${esc(friendly(e))}</span> <button class="ghost small" type="button">Retry</button></div>`; box.querySelector("button").addEventListener("click", () => draw(p)); }
    };
    $("#periods").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; document.querySelectorAll("#periods button").forEach(x => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); }); draw(b.dataset.p); });
    draw("6mo");
    window.Forecast?.quote(sym, $("#q-fc"));
  } catch (e) {
    $("#drawer-body").innerHTML = `<div class="empty" role="alert"><p><b>Couldn't load ${esc(sym)}</b></p><p class="dim">${/^(40[0-9]|50[0-9])/.test(e.message) ? "Check the ticker and try again." : esc(friendly(e))}</p><button class="btn" type="button" id="q-retry">Retry</button></div>`;
    $("#q-retry").addEventListener("click", () => openQuote(sym));
  }
}

// ---------- views ----------
const views = {};

// Shown wherever account data would go before anything is connected
const emptyAccounts = (what) => `<div class="panel empty-state">
  <h2>Connect an account to see ${what}</h2>
  <p>Link Robinhood, Schwab or a bank, or upload a CSV statement. Your real numbers appear here as soon as one account is connected.</p>
  <div class="conn-actions"><a class="btn" href="#settings">Connect an account</a><button class="ghost" type="button" data-go-csv>Upload a CSV</button></div></div>`;

// ---------- first run: welcome card (demo data), tour ----------
const welcomeCard = () => (isDemo(state.summary) && !store.get(WELCOME_KEY)) ? `<section class="panel welcome" aria-labelledby="wc-t">
  <button class="x" type="button" data-welcome="dismiss" aria-label="Dismiss welcome">&#10005;</button>
  <h2 id="wc-t">Welcome to Fermin Terminal</h2>
  <p>You are looking at demo data, so you can explore every screen. Connect an account or upload a CSV and this switches to your own numbers.</p>
  <div class="cta"><a class="btn" href="#settings" data-welcome="connect">Connect an account</a><button class="ghost" type="button" data-welcome="csv">Upload a CSV</button><button class="ghost" type="button" data-welcome="tour">Take the tour</button></div>
  <p class="fine">Connections are read-only. Nothing here can place trades or move money.</p></section>` : "";
function wireWelcome(root) {
  root.querySelectorAll("[data-welcome]").forEach(el => el.addEventListener("click", e => {
    const k = el.dataset.welcome; store.set(WELCOME_KEY, "1");
    if (k === "dismiss") { el.closest(".welcome").remove(); announce("Welcome card dismissed. You can reopen the tour with the help dialog."); $("#view").focus(); }
    if (k === "connect") { e.preventDefault(); go("settings"); }
    if (k === "csv") { go("settings"); setTimeout(() => openConnect("csv"), 500); }
    if (k === "tour") startTour();
  }));
}
const TOUR = [
  { view: "nexus", t: "Nexus", b: "Your finances as a living tree. Each branch is a stream: holdings, markets, news, research, side income and cash. Click any light to open it." },
  { view: "overview", t: "Overview", b: "Net worth, today's move and the few things worth a look, all on one screen." },
  { view: null, t: "Command bar", b: "Press / and type a ticker such as NVDA for a quote, or a colon and a word such as :brief or :rebal to jump to a screen." },
  { view: "forecast", t: "Forecast", b: "A range of outcomes for your money, never a promise. Change the horizon and monthly savings to see it move." },
  { view: "plays", t: "Money Plays", b: "Ranked ways to earn, save or keep more, sized to your own numbers." },
  { view: "settings", t: "Connect accounts", b: "Link Robinhood, Schwab or a bank, or upload a CSV. Every connection is read-only." },
];
let tourAt = -1;
function startTour() { tourAt = 0; stepTour(0); }
function stepTour(i) {
  tourAt = i; const st = TOUR[i];
  if (st.view) go(st.view);
  $("#cmd").classList.toggle("pulse", !st.view);
  let t = $(".tour");
  if (!t) { t = document.createElement("section"); t.className = "tour"; t.setAttribute("role", "dialog"); t.setAttribute("aria-label", "Product tour"); document.body.append(t); }
  const last = i === TOUR.length - 1;
  t.innerHTML = `<div class="label">Step ${i + 1} of ${TOUR.length}</div><h2>${esc(st.t)}</h2><p>${esc(st.b)}</p>
    <div class="row"><button class="ghost small" type="button" data-t="back" ${i ? "" : "disabled"}>Back</button><span class="grow"></span><button class="ghost small" type="button" data-t="skip">${last ? "Close" : "Skip tour"}</button>
    <button class="btn" type="button" data-t="next">${last ? "Connect an account" : "Next"}</button></div>`;
  t.querySelector('[data-t=next]').focus({ preventScroll: true });
  t.querySelector("[data-t=back]").onclick = () => stepTour(i - 1);
  t.querySelector("[data-t=skip]").onclick = endTour;
  t.querySelector("[data-t=next]").onclick = () => last ? (endTour(), go("settings")) : stepTour(i + 1);
}
function endTour() { $(".tour")?.remove(); $("#cmd").classList.remove("pulse"); tourAt = -1; $("#view").focus({ preventScroll: true }); }

// The three side panels (markets, research, headlines) load on their own, so a slow market feed never holds up the Overview.
const sideRows = {
  markets: idx => idx.length ? idx.map(q => `<div class="list-row"><span>${esc(q.name)}</span><span class="num">${q.price.toLocaleString()} <span class="${cls(q.change_pct)}">${pct(q.change_pct)}</span></span></div>`).join("") : emptyBlock("No market data", "Prices didn't load. Try again in a moment.", '<button class="ghost" type="button" data-retry>Retry</button>'),
  research: res => res.notes.length ? res.notes.map(n => `<div class="list-row block"><span class="tag" style="color:${AGENT_COLORS[n.agent]}">${esc(n.agent)}</span>${esc(n.title)}</div>`).join("")
    : emptyBlock("No research notes yet", "The agents file notes here once they have run.", '<a class="ghost" href="#research">Open Research Desk</a>'),
  news: items => items.length ? items.map(n => `<div class="list-row block"><a href="${esc(safeUrl(n.link))}" target="_blank" rel="noopener">${esc(n.title)}<span class="sr"> (opens in a new tab)</span></a><div class="dim small">${esc(n.source)}</div></div>`).join("") : emptyBlock("No headlines yet", "The news feeds didn't respond.", '<a class="ghost" href="#news">Open Newswire</a>'),
};
const sidePanels = () => `<div class="grid g-3">
  <div class="panel"><h2 class="panel-h">Markets</h2><div id="ov-mkt"></div></div>
  <div class="panel"><h2 class="panel-h">Research desk <a class="amber" href="#research">View all</a></h2><div id="ov-res"></div></div>
  <div class="panel"><h2 class="panel-h">Headlines <a class="amber" href="#news">View all</a></h2><div id="ov-news"></div></div></div>`;
function loadSidePanels(root) {
  const put = (id, fetcher, draw) => FC.load($("#" + id, root), fetcher, (box, d) => { box.innerHTML = draw(d); wire(box); });
  put("ov-mkt", () => api("/api/market/indices"), sideRows.markets);
  put("ov-res", () => api("/api/research?limit=6"), sideRows.research);
  put("ov-news", () => api("/api/news?limit=8"), sideRows.news);
}

views.overview = async () => {
  const [s, hist] = await Promise.all([summary(), api("/api/networth/history").catch(() => [])]);
  const v = $("#view"), today = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  if (!s.accounts.length) {
    v.innerHTML = `${vhead("Overview", today)}${emptyAccounts("your net worth")}${sidePanels()}`;
    loadSidePanels(v);
    return;
  }
  v.innerHTML = `
    ${vhead("Overview", today)}
    ${welcomeCard()}
    ${s.errors.length ? `<div class="panel" role="alert" style="border-color:var(--red-edge)"><b class="down">Some sources didn't respond:</b> ${s.errors.map(esc).join(", ")}</div>` : ""}
    <div class="grid g-4">
      <div class="panel kpi hero"><div class="label">Net worth</div><div class="value num" data-count="${s.net_worth}">${usd(s.net_worth)}</div><div class="sub dim">${s.accounts.length} accounts at ${s.institutions.length} institutions</div></div>
      <div class="panel kpi"><div class="label">Today</div><div class="value num ${cls(s.day_change)}">${s.day_change >= 0 ? "+" : ""}${usd(s.day_change)}</div><div class="sub ${cls(s.day_change_pct)}">${pct(s.day_change_pct)} on invested</div></div>
      <div class="panel kpi"><div class="label">Invested</div><div class="value num" data-count="${s.invested}">${usd(s.invested)}</div><div class="sub dim">across brokerage and retirement</div></div>
      <div class="panel kpi"><div class="label">30-day cash flow</div><div class="value num ${cls(s.cashflow.net)}">${usd(s.cashflow.net)}</div><div class="sub dim">in ${usd(s.cashflow.in)} · out ${usd(-s.cashflow.out)}</div></div>
    </div>
    <div class="grid g-3 teasers" id="teasers"></div>
    <div class="grid g-21">
      <div class="panel"><h2 class="panel-h">Net worth history <span class="dim small">saved every 6 hours</span></h2><div id="nw-chart"></div></div>
      <div class="panel"><h2 class="panel-h">Allocation</h2><div style="display:flex;gap:var(--s-4);align-items:center;flex-wrap:wrap"><div id="alloc"></div><div class="legend" id="alloc-legend" style="flex:1;min-width:180px"></div></div></div>
    </div>
    ${sidePanels()}
    <div class="panel"><h2 class="panel-h">Top holdings</h2>${holdingsTable(s.top_holdings.slice(0, 8))}</div>`;
  const pts = hist.length > 1 ? hist.map(h => ({ x: h.taken_at.slice(0, 10), y: h.net_worth })) : [{ x: "start", y: s.net_worth }, { x: "now", y: s.net_worth }];
  Charts.line($("#nw-chart"), pts, { height: 230, yFormat: v => "$" + (v / 1000).toFixed(0) + "k", color: "#ffd27a", label: "Net worth history" });
  drawAllocation(s);
  window.Teasers?.mount($("#teasers"));
  loadSidePanels(v);
};

function drawAllocation(s) {
  const colors = s.allocation.map((a, i) => a.key === "manual" ? "#7a8696" : Charts.PALETTE[i % 8]); // manual assets get a quiet slate
  const sl = s.allocation.map((a, i) => ({ value: a.value, label: a.label, color: colors[i] }));
  Charts.donut($("#alloc"), sl, { center: usd(s.assets / 1000) + "k", label: "Allocation by asset class" });
  $("#alloc-legend").innerHTML = s.allocation.map((a, i) => `<div><i style="background:${colors[i]}"></i><span>${esc(a.label)}</span><span class="num dim">${a.pct.toFixed(1)}%</span><span class="num">${usd(a.value)}</span></div>`).join("");
}

function holdingsTable(rows) {
  if (!rows.length) return emptyBlock("No stock or fund holdings yet", "Manual assets and bank balances are shown under their accounts. Connect a broker to see positions here.", '<a class="ghost" href="#settings">Connect an account</a>');
  return `<table><caption class="sr">Holdings</caption><thead><tr><th scope="col">Symbol</th><th scope="col">Name</th><th class="r">Qty</th><th class="r">Value</th><th class="r">Day</th><th class="r">Gain</th><th class="r">Weight</th><th>Held at</th></tr></thead><tbody>
  ${rows.map(h => `<tr class="click" data-sym="${esc(h.symbol)}"><td class="sym">${esc(h.symbol)}</td><td>${esc(h.name)}</td><td class="r num">${h.quantity.toLocaleString(undefined, { maximumFractionDigits: 4 })}</td><td class="r num">${usd(h.value)}</td>
  <td class="r num ${cls(h.day_change_pct)}">${pct(h.day_change_pct)}</td><td class="r num ${cls(h.gain)}">${usd(h.gain)} <span class="small">${pct(h.gain_pct)}</span></td>
  <td class="r"><div class="wbar"><span class="num">${h.weight.toFixed(1)}%</span><div class="bar" aria-hidden="true"><i style="width:${Math.min(h.weight * 3, 100)}%"></i></div></div></td>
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
    <div class="grid g-21">
      <div class="panel"><h2 class="panel-h">All holdings (combined)</h2>${holdingsTable(s.top_holdings)}</div>
      <div class="panel"><h2 class="panel-h">Allocation</h2><div id="alloc" style="display:grid;place-items:center"></div><div class="legend" id="alloc-legend" style="margin-top:12px"></div></div>
    </div>
    ${Object.entries(groups).map(([inst, accts]) => `
      <div class="panel"><h2 class="panel-h">${esc(inst)}</h2>
      ${accts.map(a => `<div style="margin-bottom:var(--s-3)"><div class="list-row"><span><b>${esc(a.name)}</b> <span class="tag">${esc(a.type)}</span>${a.source === a.type ? "" : a.source === "demo" ? '<span class="tag">demo</span>' : `<span class="tag">${esc(a.source)}</span>`}</span><span class="num ${a.balance < 0 ? "down" : ""}">${usd(a.balance, 2)}</span></div>
      ${a.holdings.length ? `<table class="acct"><caption class="sr">${esc(a.name)} holdings</caption><thead><tr><th scope="col">Symbol</th><th scope="col">Name</th><th scope="col" class="r">Qty</th><th scope="col" class="r">Value</th><th scope="col" class="r">Gain</th></tr></thead><tbody>${a.holdings.map(h => `<tr class="click" data-sym="${esc(h.symbol)}"><td class="sym">${esc(h.symbol)}</td><td class="dim">${esc(h.name)}</td><td class="r num">${h.quantity.toLocaleString(undefined, { maximumFractionDigits: 4 })}</td><td class="r num">${usd(h.value, 2)}</td><td class="r num ${cls(h.gain)}">${pct(h.gain_pct)}</td></tr>`).join("")}
      ${a.cash ? `<tr><td class="sym" style="color:var(--dim)">CASH</td><td class="dim">Sweep / buying power</td><td></td><td class="r num">${usd(a.cash, 2)}</td><td></td></tr>` : ""}</tbody></table>` : ""}</div>`).join("")}</div>`).join("")}`;
  drawAllocation(s);
};

views.markets = async () => {
  const [idx, wl] = await Promise.all([api("/api/market/indices"), api("/api/market/watchlist")]);
  const heatColor = c => { const a = Math.min(Math.abs(c) / 3, 1); return c >= 0 ? `rgba(14,120,74,${0.5 + a * 0.45})` : `rgba(170,36,56,${0.5 + a * 0.45})`; };
  $("#view").innerHTML = `
    ${vhead("Markets", `${esc(idx[0]?.source === "demo" ? "demo prices" : idx[0]?.source || "")}`)}
    <div class="grid g-4">${idx.slice(0, 8).map(q => `<div class="panel kpi click" data-sym="${esc(q.symbol)}"><div class="label">${esc(q.name)}</div><div class="value num md">${q.price.toLocaleString()}</div><div class="sub ${cls(q.change_pct)}">${pct(q.change_pct)}</div></div>`).join("")}</div>
    <div class="grid g-21">
      <div class="panel"><h2 class="panel-h">Sector heatmap <span class="dim small">large caps, day change</span></h2><div id="heat"></div></div>
      <div class="panel"><h2 class="panel-h">Watchlist</h2>${wl.length ? `<table><caption class="sr">Watchlist</caption><tbody>${wl.map(q => `<tr class="click" data-sym="${esc(q.symbol)}"><td class="sym">${esc(q.symbol)}</td><td class="r num">${q.price.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td><td class="r num ${cls(q.change_pct)}">${pct(q.change_pct)}</td></tr>`).join("")}</tbody></table>` : emptyBlock("Your watchlist is empty", "Add tickers with WATCHLIST in the .env file, then refresh.")}
      <p class="dim small" style="margin:var(--s-2) 0 0">Change this list with WATCHLIST in the .env file.</p></div>
    </div>`;
  // the heatmap is the slowest feed on a cold start, so it loads on its own instead of holding up the screen
  const heat = $("#heat", $("#view"));
  FC.load(heat, () => api("/api/market/heatmap"), (box, groups) => {
    box.innerHTML = groups.length ? `<div class="heat">${groups.map(g => `<div class="heat-sector"><div class="name">${esc(g.sector)}</div><div class="heat-cells">${g.tickers.map(t => `<button type="button" data-sym="${esc(t.symbol)}" style="background:${heatColor(t.change_pct)}" aria-label="${esc(t.symbol)} ${pct(t.change_pct)}">${esc(t.symbol)}<small>${pct(t.change_pct)}</small></button>`).join("")}</div></div>`).join("")}</div>` : emptyBlock("No heatmap data", "Sector prices didn't load.");
    wire(box);
  });
};

views.screener = async () => {
  const f = state.screener;
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v !== "" && v != null)).toString();
  const rows = await api(`/api/market/screener?${qs}`);
  const sectors = ["", "Technology", "Communication", "Consumer Cyclical", "Consumer Defensive", "Financials", "Healthcare", "Energy"];
  const head = (k, label, r) => `<th scope="col" class="sortable ${r ? "r" : ""}" data-sort="${k}" tabindex="0" aria-sort="${f.sort === k ? (f.desc ? "descending" : "ascending") : "none"}" title="Sort by ${label.toLowerCase()}">${label}${f.sort === k ? (f.desc ? " ▼" : " ▲") : ""}</th>`;
  $("#view").innerHTML = `
    ${vhead("Screener", `${rows.length} matches`)}
    <div class="panel"><form class="filters" id="scr">
      <label>Sector<select class="f" name="sector" style="width:170px">${sectors.map(s => `<option ${f.sector === s ? "selected" : ""} value="${s}">${s || "Any"}</option>`).join("")}</select></label>
      <label>Min change %<input class="f" name="min_change" type="number" step="0.1" value="${f.min_change ?? ""}"></label>
      <label>Max change %<input class="f" name="max_change" type="number" step="0.1" value="${f.max_change ?? ""}"></label>
      <label>Min price<input class="f" name="min_price" type="number" value="${f.min_price ?? ""}"></label>
      <label>Max price<input class="f" name="max_price" type="number" value="${f.max_price ?? ""}"></label>
      <button class="btn">Screen</button>
      <span class="dim small" style="margin-left:var(--s-2);align-self:center">Presets:</span>
      <button type="button" class="chip" data-preset="gainers">Top gainers</button>
      <button type="button" class="chip" data-preset="losers">Top losers</button>
      <button type="button" class="chip" data-preset="under50">Under $50</button>
    </form>
    <table><caption class="sr">Screener results, ${rows.length} matches</caption><thead><tr>${head("symbol", "Ticker")}<th scope="col">Sector</th>${head("price", "Price", 1)}${head("change", "Change", 1)}${head("change_pct", "Change %", 1)}${head("volume", "Volume", 1)}</tr></thead>
    <tbody>${rows.length ? "" : `<tr><td colspan="6">${emptyBlock("No stocks match these filters", "Widen the price or change range, or start again from a preset.", '<button class="ghost" type="button" data-preset="reset">Clear filters</button>')}</td></tr>`}${rows.map(r => `<tr class="click" data-sym="${esc(r.symbol)}"><td class="sym">${esc(r.symbol)}</td><td class="dim">${esc(r.sector)}</td><td class="r num">${r.price.toFixed(2)}</td><td class="r num ${cls(r.change)}">${r.change.toFixed(2)}</td><td class="r num ${cls(r.change_pct)}">${pct(r.change_pct)}</td><td class="r num">${r.volume.toLocaleString()}</td></tr>`).join("")}</tbody></table></div>`;
  $("#scr").addEventListener("submit", e => { e.preventDefault(); const fd = new FormData(e.target); for (const [k, v] of fd) f[k] = v; render(); });
  document.querySelectorAll("[data-preset]").forEach(b => b.addEventListener("click", () => {
    Object.assign(f, { sector: "", min_change: "", max_change: "", min_price: "", max_price: "" });
    if (b.dataset.preset === "reset") Object.assign(f, { sort: "change_pct", desc: true });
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
    ${vhead("Newswire", `${items.length} headlines, refreshed every 10 minutes`)}
    <div class="chips" role="group" aria-label="Filter by source">${["", ...sources].map(s => `<button type="button" class="chip ${pick === s ? "on" : ""}" aria-pressed="${pick === s}" data-src="${esc(s)}">${esc(s || "All")}</button>`).join("")}</div>
    <div class="panel">${!items.length ? emptyBlock("No headlines yet", "The news feeds didn't return anything. This is usually a connection problem.", '<button class="btn" type="button" data-retry>Try again</button>') : ""}${items.filter(i => !pick || i.source === pick).map(n => `<div class="news-item"><span class="num dim">${n.ts ? ago(n.ts * 1000) : ""}</span><span class="src">${esc(n.source)}</span><a href="${esc(safeUrl(n.link))}" target="_blank" rel="noopener">${esc(n.title)}<span class="sr"> (opens in a new tab)</span></a></div>`).join("")}</div>`;
  document.querySelectorAll("[data-src]").forEach(b => b.addEventListener("click", () => { state.newsSource = b.dataset.src; render(); }));
};

views.research = async () => {
  const res = await api(`/api/research?limit=100${state.researchFilter ? "&agent=" + state.researchFilter : ""}`);
  const setup = res.agents.some(a => a.status === "needs setup");
  $("#view").innerHTML = `
    ${vhead("Research Desk", setup ? "Off until you sign in to Claude" : "Three agents run on a schedule while the app is open")}
    ${setup ? `<div class="panel setup"><h2>Turn on the research agents</h2>
      <p class="dim">The agents use Claude to research the web. Sign in once in Git Bash, then restart the app.</p>
      <div class="code">ant auth login</div>
      <p class="dim small">Or put <span class="num">ANTHROPIC_API_KEY=…</span> in the hub's <span class="num">.env</span> file.</p></div>` : ""}
    <div class="grid g-3">${res.agents.map(a => `<div class="panel agent-card">
      <h2 class="panel-h" style="margin:0"><span style="color:${AGENT_COLORS[a.key]}">● ${esc(a.label)}</span><button class="ghost small" type="button" data-run="${a.key}" aria-label="Run ${esc(a.label)} now" ${setup ? 'disabled title="Sign in to Claude first"' : ""}>Run now</button></h2>
      <div class="dim">${esc(a.description)}</div>
      <div class="status"><span class="${a.status === "ok" ? "up" : a.status === "error" ? "down" : "dim"}">${esc(a.status)}</span> <span class="dim">· ${every(a.interval_min)}${a.last_run ? " · last " + ago(Date.parse(a.last_run)) + " ago" : ""}</span></div>
      ${setup ? "" : `<div class="dim small">${esc(a.message)}</div>`}</div>`).join("")}</div>
    <div class="chips" role="group" aria-label="Filter notes by agent" style="margin-top:var(--gap)">${[["", "All"], ...res.agents.map(a => [a.key, a.label])].map(([k, l]) => `<button type="button" class="chip ${state.researchFilter === k ? "on" : ""}" aria-pressed="${state.researchFilter === k}" data-filter="${k}">${esc(l)}</button>`).join("")}</div>
    <div class="panel">${res.notes.length ? res.notes.map(n => `<div class="note">
      <h3><span class="tag" style="color:${AGENT_COLORS[n.agent]}">${esc(n.agent)}</span>${esc(n.title)}<button type="button" class="pin ${n.pinned ? "on" : ""}" data-pin="${n.id}" data-on="${n.pinned}" aria-pressed="${!!n.pinned}" aria-label="${n.pinned ? "Unpin" : "Pin"} note: ${esc(n.title)}" title="${n.pinned ? "Unpin" : "Pin"}">★</button></h3>
      <div class="meta">${new Date(n.created_at).toLocaleString()} ${n.tags.map(t => `<span class="tag">${esc(t)}</span>`).join("")}</div>
      <div class="body">${esc(n.body)}</div></div>`).join("") : `${emptyBlock("No notes yet", setup ? "Sign in to Claude to start the agents." : "Run an agent now, or wait for its next scheduled run.", setup ? "" : `<button class="btn" type="button" data-run="brief">Run the Market Briefing</button>`)}`}</div>
    <p class="dim small" style="margin:var(--s-3) 0 0">Research only. Agents read and write notes; they never place trades.</p>`;
  document.querySelectorAll("[data-run]").forEach(b => b.addEventListener("click", async () => {
    b.textContent = "Running…"; b.disabled = true;
    try { await api(`/api/research/${b.dataset.run}/run`, { method: "POST" }); toast("Agent started. New notes appear in a few seconds."); setTimeout(render, 4000); }
    catch (e) { b.disabled = false; b.textContent = "Run now"; toast(`Couldn't start the agent. ${friendly(e)}`); }
  }));
  document.querySelectorAll("[data-filter]").forEach(b => b.addEventListener("click", () => { state.researchFilter = b.dataset.filter; render(); }));
  document.querySelectorAll("[data-pin]").forEach(b => b.addEventListener("click", async () => { try { await api(`/api/research/notes/${b.dataset.pin}/pin?pinned=${b.dataset.on !== "true"}`, { method: "POST" }); render(); } catch (e) { toast(`Couldn't update the pin. ${friendly(e)}`); } }));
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
      <div class="panel kpi"><div class="label">Net</div><div class="value num ${cls(s.cashflow.net)}">${usd(s.cashflow.net)}</div><div class="sub dim">saving ${s.cashflow.in ? ((s.cashflow.net / s.cashflow.in) * 100).toFixed(0) : 0}% of income</div></div>
    </div>
    <div class="grid g-21">
      <div class="panel"><h2 class="panel-h">Daily spend</h2><div id="spend"></div></div>
      <div class="panel"><h2 class="panel-h">By category</h2>${cats.map(c => `<div class="list-row"><span>${esc(c.name)}</span><span class="num">${usd(c.amount, 2)}</span></div><div class="bar" style="margin:-4px 0 6px" aria-hidden="true"><i style="width:${(c.amount / cats[0].amount) * 100}%"></i></div>`).join("")}</div>
    </div>
    <div class="panel"><h2 class="panel-h">Transactions</h2><table><caption class="sr">Transactions</caption><thead><tr><th scope="col">Date</th><th scope="col">Description</th><th scope="col">Category</th><th scope="col">Account</th><th scope="col" class="r">Amount</th></tr></thead><tbody>
      ${s.transactions.length ? "" : `<tr><td colspan="5">${emptyBlock("No transactions in the last 30 days", "Upload a newer CSV statement to fill this in.", '<button class="ghost" type="button" data-go-csv>Upload a CSV</button>')}</td></tr>`}${s.transactions.map(t => `<tr><td class="num dim">${esc(t.date)}</td><td>${esc(t.description)}</td><td><span class="tag">${esc(t.category)}</span></td><td class="dim small">${esc(t.account_id)}</td><td class="r num ${cls(t.amount)}">${usd(t.amount, 2)}</td></tr>`).join("")}</tbody></table></div>`;
  Charts.bars($("#spend"), days.map(d => ({ label: d.slice(8), value: byDay[d] })), { height: 200, label: "Daily spend, last 30 days" });
};

views.settings = async () => {
  const c = await api("/api/connect");
  const card = (key, mono, name, desc, st, detail) => `
    <div class="panel conn-card">
      <div class="conn-head"><span class="mono">${mono}</span><div><b>${name}</b><div class="dim small">${desc}</div></div>
        <span class="conn-state ${st === "connected" ? "on" : ""}">${st === "connected" ? "● Connected" : st === "idle" ? "Not connected" : "● In progress"}</span></div>
      ${detail ? `<div class="conn-detail">${detail}</div>` : ""}
      <div class="conn-actions"><button class="btn" type="button" data-open="${key}" aria-label="${st === "connected" ? "Manage" : "Connect"} ${esc(name)}">${st === "connected" ? "Manage" : "Connect"}</button>
      ${st !== "idle" ? `<button class="ghost" type="button" data-disconnect="${key}" aria-label="Disconnect ${esc(name)}">Disconnect</button>` : ""}</div>
    </div>`;
  $("#view").innerHTML = `
    ${vhead("Connect accounts")}
    <p class="lede">Link your accounts to bring in your real balances, holdings and spending. Credentials are stored in your ${esc(c.vault)} on this computer and sent only to the institution itself. Every connection is read-only. Nothing here can place trades or move money.</p>
    <div class="grid g-2">
      ${card("robinhood", "R", "Robinhood", "Stocks, ETFs, crypto and cash", c.robinhood.state, c.robinhood.account ? `Signed in as <span class="num">${esc(c.robinhood.account)}</span>` : "")}
      ${card("schwab", "S", "Charles Schwab", "Brokerage, IRA and 401(k) positions", c.schwab.state, c.schwab.state === "connected" ? "Schwab asks for a fresh login every 7 days. Use Manage to renew." : "")}
      ${card("plaid", "B", "Banks & credit cards", "Chase, Ally, Amex and 12,000+ others through Plaid", c.plaid.state === "keys" ? "keys" : c.plaid.state, c.plaid.banks.length ? c.plaid.banks.map(b => `<span class="tag">${esc(b.institution)}</span>`).join("") : c.plaid.state === "keys" ? "Keys saved. Link your first bank." : "")}
      ${card("csv", "↥", "Upload a CSV statement", "No sign-up needed. Export transactions from any bank", c.csv.state, c.csv.files.map(f => `<span class="tag">${esc(f.institution)} · ${esc(f.account)}</span>`).join(""))}
    </div>
    <div id="sync-health" tabindex="-1"></div>`;
  window.Health?.mountPanel($("#sync-health"));
  document.querySelectorAll("[data-open]").forEach(b => b.addEventListener("click", () => openConnect(b.dataset.open)));
  document.querySelectorAll("[data-disconnect]").forEach(b => b.addEventListener("click", async () => {
    b.textContent = "Disconnecting…"; b.disabled = true; try { await del(`/api/connect/${b.dataset.disconnect}`); } catch (e) { toast(`Couldn't disconnect. ${friendly(e)}`); } accountsChanged(); render();
  }));
};

function accountsChanged() {
  state.summary = null;
  feedWorld(false).then(updateModeLabel);
}

function updateModeLabel() {
  const s = state.summary, n = s ? s.accounts.filter(a => a.source !== "manual").length : 0, demo = !n || isDemo(s);
  $("#demo-pill").classList.toggle("hidden", !demo);
  $("#mode").innerHTML = demo ? 'Demo data. <a id="mode-link" href="#settings">Connect your accounts</a>' : `${n} account${n > 1 ? "s" : ""} connected`;
}

const field = (name, label, type = "text", extra = "") => `<label class="fld"><span>${label}</span><input class="f" name="${name}" type="${type}" ${extra} autocomplete="off" spellcheck="false"></label>`;
const msg = (text, kind = "") => `<div class="conn-msg ${kind}">${text}</div>`;

function drawer(title, html) {
  openDrawerShell();
  $("#drawer-title").innerHTML = `<h2>${title}</h2>`;
  $("#drawer-body").innerHTML = html;
}

async function openConnect(key) {
  const c = await api("/api/connect");
  ({ robinhood: connectRobinhood, schwab: connectSchwab, plaid: connectPlaid, csv: connectCsv })[key](c);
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
      $("#sw-status").innerHTML = msg(`A Schwab login tab opened. If it didn't, <a class="amber" target="_blank" rel="noopener" href="${esc(safeUrl(r.authorization_url))}">open it here</a>.`);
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

const Q = { quiet: true };
async function feedWorld(firstLoad) {
  // each source is optional: a slow market feed shouldn't keep the tree from showing the rest
  const opt = (p, empty) => p.catch(() => empty);
  const [s, newsItems, res, idx, wl] = await Promise.all([opt(summary(true, true), null), opt(api("/api/news?limit=40", Q), []), opt(api("/api/research?limit=60", Q), { notes: [] }),
    opt(api("/api/market/indices", Q), []), opt(api("/api/market/watchlist", Q), [])]);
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
  // price histories for the ribbons that orbit the tree
  const syms = [...new Set(["SPY", ...s.top_holdings.slice(0, 6).map(h => h.symbol)])].slice(0, 7);
  Promise.all(syms.map(sym => api(`/api/market/history/${encodeURIComponent(sym)}?period=3mo`, Q).then(hist => {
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
  else if (safeUrl(it.action.link)) window.open(safeUrl(it.action.link), "_blank", "noopener");
  else if (it.action.view) { if (it.action.agent) state.researchFilter = it.action.agent; go(it.action.view); }
}

function arrive(p) {
  if (!p.item) return;
  const stream = p.stream || p.item.stream;
  inflow.unshift({ ...p.item, stream });
  inflow = inflow.slice(0, 7);
  const box = document.getElementById("inflow");
  if (!box) return;
  box.innerHTML = inflow.map((it, i) => `<div class="inflow-item" role="button" tabindex="0" data-i="${i}" style="${i ? "animation:none" : ""}"><i style="background:${STREAM_HEX[it.stream]};box-shadow:0 0 8px ${STREAM_HEX[it.stream]}"></i>
    <div><div class="k" style="color:${STREAM_HEX[it.stream]}">${esc(World.STREAMS.find(s => s.key === it.stream)?.label || "")}</div><div class="t">${esc(it.title)}</div></div></div>`).join("");
  box.querySelectorAll(".inflow-item").forEach(el => { el.addEventListener("click", () => pickItem(inflow[+el.dataset.i])); el.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); el.click(); } }); });
}

function updateWorthHud() {
  const s = state.summary, el = document.getElementById("hud-worth");
  if (!s || !el) return;
  el.innerHTML = (s.accounts.length ? `<div class="label">Net worth</div><div class="value" data-count="${s.net_worth}">${usd(s.net_worth)}</div>
    <div class="sub ${cls(s.day_change)}">${s.day_change >= 0 ? "▲" : "▼"} ${usd(Math.abs(s.day_change))} (${pct(s.day_change_pct)}) today</div>`
    : `<div class="label">Net worth</div><div class="value dim-value">Not connected yet</div>
    <a class="btn" href="#settings" style="margin-top:var(--s-3);display:inline-block">Connect an account</a>`) + `
    <div class="hud-legend">${World.STREAMS.map(st => `<span data-stream="${st.key}" role="link" tabindex="0"><i style="background:${STREAM_HEX[st.key]};box-shadow:0 0 6px ${STREAM_HEX[st.key]}"></i>${st.label}</span>`).join("")}</div>`;
  const target = { portfolio: "portfolio", markets: "markets", news: "news", research: "research", hustle: "research", cash: "cashflow" };
  el.querySelectorAll("[data-stream]").forEach(sp => sp.addEventListener("click", () => { if (sp.dataset.stream === "hustle") state.researchFilter = "hustle"; go(target[sp.dataset.stream]); }));
  el.querySelectorAll("[data-stream]").forEach(sp => sp.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); sp.click(); } }));
  countUp(el);
}

views.nexus = async () => {
  await summary().catch(() => null);
  $("#view").innerHTML = `<h1 class="sr">Nexus: your finances at a glance</h1><div class="nexus-hud">
    <div class="hud hud-worth" id="hud-worth"></div>
    <div class="hud hud-inflow"><div class="label">Just arrived</div><div id="inflow"></div></div>
    ${welcomeCard() ? `<div class="hud hud-welcome">${welcomeCard()}</div>` : ""}
    <div class="hud-hint hud">Drag or use the arrow keys to look around, scroll to move closer. Click a light to open it.</div></div>`;
  updateWorthHud();
  if (inflow.length) { const keep = inflow; inflow = []; keep.reverse().forEach(it => arrive({ item: it })); }
};

const TITLES = { nexus: "Nexus", overview: "Overview", portfolio: "Portfolio", markets: "Markets", screener: "Screener", news: "Newswire", research: "Research Desk", cashflow: "Cash Flow", forecast: "Forecast", plays: "Money Plays", settings: "Connect accounts" };
// screens defined in forecast.js / plays.js register here
const registerView = (key, title, fn) => { views[key] = fn; TITLES[key] = title; };
Object.entries(window.EXTRA_VIEWS || {}).forEach(([k, v]) => registerView(k, v.title, v.fn));
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
let renderSeq = 0, building = 0;
const LIVE = document.getElementById("view"); // the on-screen view; offscreen stages borrow its id while they build

// Views draw into an offscreen node, so a slow screen never leaves the last one showing.
// A screen change fades the old one out while the camera moves, then the new one rises in.
// background = a timed refresh: it never shows skeletons, waits until every panel has loaded off-screen, swaps once,
// does not re-run count-ups, keeps the old screen on failure, and skips while you are typing in a field.
const settled = async (stage, seq) => { const t0 = Date.now(); while (stage.querySelector(".fx-load") && Date.now() - t0 < 50000 && seq === renderSeq) await new Promise(r => setTimeout(r, 150)); };
async function render(transition, background) {
  if (background && $("#view-live, #view")?.contains(document.activeElement) && document.activeElement.matches("input, select, textarea")) return;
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
    real.innerHTML = `${vhead(TITLES[view])}${skelPanels(3)}`;
  }, 280);
  let failed = null;
  try { await views[view](); if (background) await settled(stage, seq); } catch (e) { console.error(e); failed = e; }
  clearTimeout(loading);
  stage.remove(); if (!--building) real.id = "view";
  if (seq !== renderSeq) return; // the person already moved on
  if (background && failed) { console.warn("background refresh failed", failed); return; } // keep what is on screen
  if (animate) await new Promise(r => setTimeout(r, Math.max(0, 180 - (performance.now() - t0))));
  real.classList.remove("leaving");
  if (failed) real.innerHTML = `${vhead(TITLES[view])}<div class="panel error-state" role="alert"><h2>Couldn't load ${esc(TITLES[view])}</h2>
      <p>${esc(friendly(failed))} Your data is safe. Try again, or open another screen.</p><button class="btn" id="retry" type="button">Retry</button></div>`;
  else real.replaceChildren(...stage.childNodes);
  real.classList.toggle("quiet", !(transition || failed || wasEmpty));
  wire(real);
  real.querySelector("#retry")?.addEventListener("click", () => render(true));
  if (transition || failed || wasEmpty) { reveal(real); real.scrollTop = 0; } else if (!background) countUp(real);
  if (transition || wasEmpty) {
    announce(failed ? `Couldn't load ${TITLES[view]}` : `${TITLES[view]} loaded`);
    // after a screen change by keyboard or rail click, move focus to the content so Tab starts there (not on every refresh)
    if (document.activeElement === document.body || $("#rail").contains(document.activeElement)) real.focus({ preventScroll: true });
  }
}

function wire(v) {
  const open = el => openQuote(el.dataset.sym);
  v.querySelectorAll("[data-sym]").forEach(r => {
    r.addEventListener("click", () => open(r));
    if (!r.matches("button, a")) { // rows and cards act like buttons: reachable and operable from the keyboard
      r.tabIndex = 0;
      if (r.tagName !== "TR") r.setAttribute("role", "button");
      r.setAttribute("aria-label", `Open ${r.dataset.sym} quote`);
      r.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(r); } });
    }
  });
  v.querySelectorAll("[data-go]").forEach(a => a.addEventListener("click", () => go(a.dataset.go)));
  v.querySelectorAll("th.sortable").forEach(th => th.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); th.click(); } }));
  v.querySelectorAll("[data-go-csv]").forEach(b => b.addEventListener("click", () => { go("settings"); setTimeout(() => openConnect("csv"), 500); }));
  v.querySelectorAll("[data-retry]").forEach(b => b.addEventListener("click", () => render(true)));
  wireWelcome(v);
}

// Wrap tables so wide ones scroll sideways inside their panel on narrow screens. Runs on any change, since panels fill in late.
let wrapQueued = false;
function wrapTables() {
  wrapQueued = false;
  document.querySelectorAll("#view table, #view-live table, #drawer-body table").forEach(t => {
    if (t.parentElement.classList.contains("tbl-wrap")) return;
    const w = document.createElement("div"); w.className = "tbl-wrap"; w.tabIndex = 0; w.setAttribute("role", "region");
    w.setAttribute("aria-label", t.querySelector("caption")?.textContent || "Table, scrolls sideways");
    t.replaceWith(w); w.append(t);
    w.addEventListener("scroll", () => w.classList.toggle("end", w.scrollLeft + w.clientWidth >= w.scrollWidth - 4), { passive: true });
  });
}
new MutationObserver(() => { if (!wrapQueued) { wrapQueued = true; requestAnimationFrame(wrapTables); } }).observe(document.body, { childList: true, subtree: true });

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
  // on narrow screens the rail is a horizontal strip, so the scene needs no left inset
  const railWidth = () => { const r = $("#rail").getBoundingClientRect(); return r.width < innerWidth * 0.6 ? r.width || 188 : 0; };
  World.init($("#world-bg"), $("#world-fx"), { onPick: pickItem, onArrive: arrive, inset: railWidth() });
  addEventListener("resize", () => { World.setInset(railWidth()); moveGlider(); });
  tickClock(); setInterval(tickClock, 1000);
  $("#skip-link").addEventListener("click", e => { e.preventDefault(); $("#view").focus(); });
  $("#tape-pause").addEventListener("click", e => { const on = $("#tape-bar").classList.toggle("paused"); e.currentTarget.setAttribute("aria-pressed", on); e.currentTarget.setAttribute("aria-label", on ? "Resume the ticker tape" : "Pause the ticker tape"); e.currentTarget.textContent = on ? "\u25B6" : "\u275A\u275A"; });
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
  setInterval(() => { if (["overview", "markets"].includes(state.view)) summary(true, true).catch(() => {}).then(() => render(false, true)); }, 120_000);
})();
