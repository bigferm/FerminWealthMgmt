// Ferminal front end. Plain JS, no build step.
// The app is one journey in seven chapters, and every one of them ends in a money move:
//   I   Now        Where does my money stand, and what is the next move?   (a workspace of glass panels over the cosmos)
//   II  Moves      What to keep, trim, let go of and add: overlap, exposure, fees, cash
//   III Holdings   What do I hold, where, and what is the verdict on each?
//   IV  Cash       Did more come in than went out, and is the cushion big enough?
//   V   Future     Where is it heading, and what do fees and moves change?
//   VI  Markets    How is the market moving, and how are the gap fillers priced?
//   VII Research   What did my agents find?
// Accounts (linking brokers and banks) sits outside the journey, in the top bar.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const api = async (path, opts = {}) => {
  // reads give up after 20s so a slow data source shows an error with Retry instead of a blank screen
  const ctl = !opts.method ? new AbortController() : null, timer = ctl && setTimeout(() => ctl.abort(), 20000);
  let r;
  try { r = await fetch(path, { ...opts, signal: ctl?.signal, headers: { "X-Hub": "1", ...(opts.headers || {}) } }); }
  catch (e) { throw new Error(e.name === "AbortError" ? "The data source took too long to answer" : "Ferminal's local server isn't answering"); }
  finally { clearTimeout(timer); }
  if (!r.ok) { let m = `${r.status}`; try { m = (await r.json()).detail || m; } catch (_) {} throw new Error(m); }
  return r.json();
};
const post = (path, body) => api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
const del = path => api(path, { method: "DELETE" });
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------- figures: separators, fixed decimals, a sign on every change, a true minus ----------
const MINUS = "−";
const nf = (d) => new Intl.NumberFormat("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const money = (v, d = 2) => (v < 0 ? MINUS : "") + "$" + nf(d).format(Math.abs(v));
const smoney = (v, d = 2) => (v > 0 ? "+" : v < 0 ? MINUS : "") + "$" + nf(d).format(Math.abs(v));
const spct = (v, d = 2) => (v > 0 ? "+" : v < 0 ? MINUS : "") + nf(d).format(Math.abs(v)) + "%";
const kmoney = v => (v < 0 ? MINUS : "") + "$" + new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(Math.abs(v));
const compact = v => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v);
const qty = v => new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 }).format(v);
const price = v => nf(2).format(v);
const dir = v => (v > 0 ? "up" : v < 0 ? "down" : "muted");
const hhmm = d => d.toTimeString().slice(0, 5);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const ago = ts => { const s = (Date.now() - ts) / 1000; return s < 3600 ? `${Math.max(1, Math.round(s / 60))} m` : s < 86400 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} d`; };
const every = m => !m ? "On demand" : m < 60 ? `Every ${m} min` : m === 60 ? "Hourly" : m % 1440 === 0 ? (m === 1440 ? "Daily" : `Every ${m / 1440} days`) : `Every ${+(m / 60).toFixed(1)} h`;
const dash = '<span class="muted">–</span>';
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------- the journey ----------
const CHAPTERS = [
  { key: "nexus", n: "I", name: "Now", line: "Where your money stands" },
  { key: "moves", n: "II", name: "Moves", line: "What to keep, trim and add" },
  { key: "holdings", n: "III", name: "Holdings", line: "What you own, and the verdict on each" },
  { key: "cash", n: "IV", name: "Cash", line: "What came in, what went out" },
  { key: "future", n: "V", name: "Future", line: "Where it is heading" },
  { key: "markets", n: "VI", name: "Markets", line: "How the market is moving" },
  { key: "research", n: "VII", name: "Research", line: "What your agents found" },
];
const CHAPTER_OF = { screener: "markets", wire: "markets", filings: "markets", scoreboard: "research", accounts: null };
// old addresses still land somewhere sensible
const ALIAS = { overview: "holdings", portfolio: "holdings", cashflow: "cash", forecast: "future", news: "wire", settings: "accounts" };
const TITLES = { nexus: "Now", moves: "Moves", holdings: "Holdings", cash: "Cash", future: "Future", markets: "Markets", screener: "Markets", wire: "Markets", filings: "Markets", research: "Research", scoreboard: "Research", accounts: "Accounts" };
const chapterOf = v => CHAPTERS.find(c => c.key === (v in CHAPTER_OF ? CHAPTER_OF[v] : v)) || null;
const AGENTS = { investing: "Investing", hustle: "Side income", brief: "Market brief", workflows: "Workflows" };

// a small markdown reader for notes: headings, lists, tables, bold, code and links; everything escaped first
function md(text) {
  const inline = t => esc(t).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const cells = l => l.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim());
  const out = [], lines = String(text ?? "").split(/\r?\n/);
  let list = null, para = [];
  const flush = () => { if (para.length) out.push(`<p>${para.map(inline).join("<br>")}</p>`); para = []; if (list) { out.push(`</${list}>`); list = null; } };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], h = l.match(/^(#{1,4})\s+(.*)/), li = l.match(/^\s*(?:([-*•])|(\d+)[.)])\s+(.*)/);
    if (!l.trim()) { flush(); continue; }
    if (h) { flush(); out.push(`<h${h[1].length > 2 ? 5 : 4}>${inline(h[2])}</h${h[1].length > 2 ? 5 : 4}>`); continue; }
    if (/^\s*\|/.test(l)) {
      flush(); const rows = [];
      for (; i < lines.length && /^\s*\|/.test(lines[i]); i++) if (!/^\s*\|[\s:|-]+\|?\s*$/.test(lines[i])) rows.push(cells(lines[i]));
      i--; const [head, ...body] = rows;
      out.push(`<div class="table-wrap"><table class="rt"><thead><tr>${head.map(c => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${body.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    if (li) { const kind = li[2] ? "ol" : "ul"; if (para.length || list !== kind) { flush(); out.push(`<${kind}>`); list = kind; } out.push(`<li>${inline(li[3])}</li>`); continue; }
    if (list) flush();
    para.push(l);
  }
  flush();
  return out.join("");
}

const state = {
  view: "nexus", summary: null, summaryAt: null, lastGood: {},
  portfolioInst: "", holdingsSort: { key: "value", desc: true }, nwRange: "3M", quoteRange: "6mo",
  researchFilter: "", newsSource: "", watchSort: "change", cashCat: "",
  screener: { sort: "change_pct", desc: true, preset: "custom", sector: "", min_change: "", max_change: "", min_price: "", max_price: "" },
};

// ---------- the figures that must agree, checked every time the summary arrives ----------
const cents = v => Math.round(v * 100);
function auditSummary(s) {
  if (!s || !s.accounts.length) return;
  const inst = s.institutions.reduce((a, i) => a + cents(i.balance), 0);
  console.assert(Math.abs(inst - cents(s.net_worth)) <= s.institutions.length, "institution balances should sum to net worth", inst / 100, s.net_worth);
  const acc = s.accounts.reduce((a, x) => a + cents(x.balance), 0);
  console.assert(Math.abs(acc - cents(s.net_worth)) <= s.accounts.length, "account balances should sum to net worth", acc / 100, s.net_worth);
  const pctSum = s.allocation.reduce((a, x) => a + x.pct, 0);
  console.assert(!s.allocation.length || Math.abs(pctSum - 100) < 0.05, "allocation should sum to 100%", pctSum);
  const cats = s.cashflow.categories.reduce((a, c) => a + cents(c.amount), 0);
  console.assert(Math.abs(cats + cents(s.cashflow.out)) <= s.cashflow.categories.length, "categories should sum to money out", cats / 100, s.cashflow.out);
  console.assert(cents(s.cashflow.in) + cents(s.cashflow.out) === cents(s.cashflow.net), "in + out should equal net", s.cashflow);
}
const isSample = s => !!s && s.accounts.some(a => a.source === "demo");

// one request for the summary at a time: the world and the screen share it instead of asking twice
let summaryReq = null;
function summary(force) {
  if (state.summary && !force) return Promise.resolve(state.summary);
  if (summaryReq) return summaryReq;
  summaryReq = api("/api/summary").then(s => { state.summary = s; state.summaryAt = new Date(); auditSummary(s); if (s.cached_at) freshen(); return s; }).finally(() => { summaryReq = null; });
  return summaryReq;
}
// the advisor's verdicts: fetched once per summary, shared by every chapter that ends in a move
let movesReq = null;
function moves(force) {
  if (state.moves && !force && state.movesFor === state.summaryAt) return Promise.resolve(state.moves);
  if (!movesReq) movesReq = api("/api/moves").then(m => { state.moves = m; state.movesFor = state.summaryAt; return m; }).finally(() => { movesReq = null; });
  return movesReq;
}
const VERDICT = { keep: "Keep", trim: "Trim", let_go: "Let go", harvest: "Harvest", add: "Add", open: "Open", balance: "Balance", deploy: "Put to work", save: "Save" };
// one move, set as a short block: the verb, the move, the dollars it touches, why, and the tax catch
const moveBlock = (m, i, big = false) => `<article class="move ${big ? "lead" : ""} k-${esc(m.kind)}" data-key="mv:${esc(m.id)}">
  <span class="mv-n num">${i + 1}</span><span class="mv-k">${VERDICT[m.kind] || m.kind}</span>
  <h3 class="mv-t">${m.symbol ? `<button type="button" class="sym-link" data-sym="${esc(m.symbol)}">${esc(m.title)}</button>` : esc(m.title)}</h3>
  ${m.amount ? `<span class="mv-a num">${money(m.amount, 0)}</span>` : ""}
  <p class="mv-w">${esc(m.why)}</p>${m.tax ? `<p class="mv-x">${esc(m.tax)}</p>` : ""}</article>`;
// the move a chapter ends on: one line that takes you to Moves
const nextMove = (list, lead = "Next move") => list?.length ? `<a class="next-move" href="#moves" data-view="moves"><span class="nm-k">${lead}</span><span class="nm-t">${esc(list[0].title)}</span>${list[0].amount ? `<span class="nm-a num">${money(list[0].amount, 0)}</span>` : ""}</a>` : "";

// on launch the hub may answer at once with last session's saved summary (it carries cached_at);
// ask again every 2 seconds until the live one replaces it, then quietly redraw what shows it
let freshTimer = null, freshTries = 0;
function freshen() {
  if (freshTimer || freshTries > 15) return;
  freshTimer = setTimeout(async () => {
    freshTimer = null; freshTries++;
    const s = await summary(true).catch(() => null);
    if (!s || s.cached_at) return;
    freshTries = 0;
    if (state.view === "nexus") updateWorthHud(s);
    else if (["holdings", "cash", "future"].includes(state.view) && $("#drawer").classList.contains("hidden")) render();
  }, 2000);
}

// ---------- the clock and the session ----------
function tickClock() {
  const now = new Date(), et = new Date(now.toLocaleString("en-US", { timeZone: "America/New_York" }));
  const mins = et.getHours() * 60 + et.getMinutes(), wd = et.getDay(), weekday = wd > 0 && wd < 6;
  const open = weekday && mins >= 570 && mins < 960, pre = weekday && mins >= 240 && mins < 570, after = weekday && mins >= 960 && mins < 1200;
  const txt = open ? "Market open" : pre ? "Pre-market" : after ? "After hours" : "Market closed";
  const el = $("#session");
  if (el.dataset.txt !== txt) { el.dataset.txt = txt; el.textContent = txt; el.className = "session " + (open ? "open" : pre || after ? "edge" : ""); }
  $("#clock").textContent = `${et.toTimeString().slice(0, 5)} New York`;
}

// ---------- navigation: the reel, digit keys, the command line ----------
function go(view) {
  view = ALIAS[view] || view;
  if (!views[view]) return;
  const before = state.view, changed = view !== before;
  const fromCh = chapterOf(before), toCh = chapterOf(view);
  state.view = view;
  $$("[data-view]").forEach(a => { const on = a.dataset.view === (toCh?.key || view); a.toggleAttribute("aria-current", on); if (on) a.setAttribute("aria-current", "page"); });
  placeBead();
  if (location.hash.slice(1) !== view) history.replaceState(null, "", "#" + view);
  document.title = toCh ? `${toCh.n}. ${toCh.name} · Ferminal` : `${TITLES[view]} · Ferminal`;
  if (changed) Cosmos.pulse(0.45);   // the sky answers a change of chapter
  // moving to another chapter is a cut with a title card; tabs inside a chapter just change
  const cut = state.booting ? { n: "", name: "Ferminal", line: new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }) }
    : changed && (fromCh?.key !== toCh?.key) ? (toCh || { n: "", name: TITLES[view] }) : null;
  state.booting = false;
  render(changed, cut);
}

// the bead on the reel sits under the current chapter
function placeBead() {
  const a = $("#reel a[aria-current]"), reel = $("#reel");
  if (!a) { reel.style.setProperty("--bead-o", 0); return; }
  reel.style.setProperty("--bead-o", 1);
  reel.style.setProperty("--bead-x", `${a.offsetLeft + a.offsetWidth / 2}px`);
}

const COMMANDS = { NEWS: "wire", N: "wire", WIRE: "wire", SCREEN: "screener", EQS: "screener", PORT: "holdings", PF: "holdings", HOLD: "holdings",
  MKT: "markets", WEI: "markets", NEXUS: "nexus", NOW: "nexus", TREE: "nexus", HOME: "nexus", RES: "research", AI: "research", CASH: "cash",
  CONN: "accounts", CONNECT: "accounts", LINK: "accounts", ACCOUNTS: "accounts", FC: "future", FORECAST: "future", FUTURE: "future", WHATIF: "future", WI: "future",
  MOVES: "moves", MOVE: "moves", ADVICE: "moves", KEEP: "moves", OVERLAP: "moves", EXPOSURE: "moves", FA: "filings", "10K": "filings", "10-K": "filings",
  SCORE: "scoreboard", SCOREBOARD: "scoreboard", PICKS: "scoreboard" };

$("#cmd").addEventListener("submit", e => {
  e.preventDefault();
  const raw = $("#cmd-input").value.trim(), v = raw.toUpperCase().replace(/\s+GO$/, "");
  if (!v) return;
  $("#cmd-input").value = ""; $("#cmd-input").blur();
  // a plain-English question goes to the what-if bot
  if (/^(what if|what'?s|how much)\b/i.test(raw) || /\$\s?\d/.test(raw)) { if (state.view === "future") askWhatif(raw); else { state.pendingAsk = raw; go("future"); } return; }
  const fa = v.match(/^(?:FA|10-?K)\s+([A-Z.\-]{1,10})$/) || v.match(/^([A-Z.\-]{1,10})\s+(?:FA|10-?K)$/);
  if (fa) { analyzeFiling(fa[1]); return; }
  if (COMMANDS[v]) go(COMMANDS[v]); else openQuote(v, $("#cmd-input"));
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && !$("#drawer").classList.contains("hidden")) { e.preventDefault(); closeDrawer(); return; }
  if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) { if (e.key === "Escape") { if (e.target.id === "cmd-input") e.target.value = ""; e.target.blur(); } return; }
  if (!$("#drawer").classList.contains("hidden")) { if (e.key === "Tab") trapTab(e); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === "/") { e.preventDefault(); $("#cmd-input").focus(); return; }
  const n = parseInt(e.key, 10);
  if (n >= 1 && n <= CHAPTERS.length) go(CHAPTERS[n - 1].key);
  else if (n === 8) go("accounts");
  else if ((e.key === "]" || e.key === "[") && chapterOf(state.view)) {
    const i = CHAPTERS.indexOf(chapterOf(state.view)) + (e.key === "]" ? 1 : -1);
    if (CHAPTERS[i]) go(CHAPTERS[i].key);
  }
});
document.addEventListener("click", e => {
  const a = e.target.closest("a[data-view]");
  if (a) { e.preventDefault(); go(a.dataset.view); }
});
$("#refresh").addEventListener("click", async () => {
  const btn = $("#refresh");
  btn.disabled = true; btn.textContent = "Refreshing";
  try { await api("/api/refresh", { method: "POST" }); state.summary = null; await render(); feedWorld(false); }
  catch (e) { console.warn(e); }
  finally { btn.disabled = false; btn.textContent = "Refresh"; }
});

// ---------- the filament: every selection is one 1px line as wide as its label ----------
const lastFil = {};
function placeFilaments(root = document, animate = true) {
  $$(".tabs, .range", root).forEach(box => {
    const fil = box.querySelector(":scope > .filament");
    const sel = box.querySelector('[aria-selected="true"], [aria-pressed="true"]');
    if (!fil) return;
    if (!sel) { fil.style.width = "0px"; return; }
    const lbl = sel.querySelector(".lbl") || sel, bb = box.getBoundingClientRect(), lb = lbl.getBoundingClientRect();
    const left = lb.left - bb.left + box.scrollLeft, width = lb.width, key = box.id;
    const prev = key && lastFil[key];
    if (prev && animate && !reducedMotion && (prev.left !== left || prev.width !== width)) {
      fil.style.transition = "none"; fil.style.left = prev.left + "px"; fil.style.width = prev.width + "px";
      void fil.offsetWidth; fil.style.transition = "";
    }
    fil.style.left = left + "px"; fil.style.width = width + "px";
    if (key) lastFil[key] = { left, width };
  });
}
// arrow keys move between tabs; the panel follows
document.addEventListener("keydown", e => {
  const tab = e.target.closest?.('[role="tab"]');
  if (!tab || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
  const tabs = $$('[role="tab"]', tab.parentElement), i = tabs.indexOf(tab);
  const j = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : (i + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
  e.preventDefault(); tabs[j].focus(); tabs[j].click();
});

const tabs = (id, items, selected, label) => `<div class="tabs" role="tablist" id="${id}" aria-label="${esc(label)}">${items.map(t =>
  `<button type="button" role="tab" data-fk="${id}:${esc(t.key)}" data-tab="${esc(t.key)}" aria-selected="${t.key === selected}" tabindex="${t.key === selected ? 0 : -1}"><span class="lbl">${esc(t.label)}</span>${t.count != null ? `<span class="count">${t.count}</span>` : ""}</button>`).join("")}<i class="filament" aria-hidden="true"></i></div>`;
const rangeSel = (id, opts, selected, stamp = "") => `<div class="range" id="${id}" role="group" aria-label="Range">${opts.map(o => { const [val, lab] = Array.isArray(o) ? o : [o, o];
  return `<button type="button" data-fk="${id}:${val}" data-range="${val}" aria-pressed="${val === selected}"><span class="lbl">${lab}</span></button>`; }).join("")}${stamp ? `<span class="stamp">${stamp}</span>` : ""}<i class="filament" aria-hidden="true"></i></div>`;

// ---------- the chapter head: numeral and name, one finding, the sample-data notice ----------
function vhead(view, { sub = "", finding = "", actions = "", sample = false } = {}) {
  const ch = chapterOf(view);
  return `<header class="vh"><h1>${ch ? `<span class="vn">${ch.n}</span>` : ""}<span class="vt">${esc(ch ? ch.name : TITLES[view])}</span></h1>
    ${finding ? `<p class="finding">${finding}</p>` : ""}${sub ? `<p class="sub">${sub}</p>` : ""}
    ${sample ? '<p class="notice">This is sample data. Connect an account to see your own.</p>' : ""}${actions ? `<div class="vh-actions">${actions}</div>` : ""}</header>`;
}
// the way on: every chapter ends by pointing to the next one
function onward(view) {
  const ch = chapterOf(view); if (!ch) return "";
  const next = CHAPTERS[CHAPTERS.indexOf(ch) + 1] || CHAPTERS[0];
  return `<a class="onward" href="#${next.key}" data-view="${next.key}"><span class="on-n">${next.n}</span><span class="on-t">${next.key === "nexus" ? "Back to the beginning" : next.name}</span><span class="on-l">${next.line}</span></a>`;
}
const synced = () => state.summaryAt ? `Synced at ${hhmm(state.summaryAt)}` : "";
const blockError = (what, err) => `<div class="err" role="status">Couldn't load ${esc(what)}${err ? `: ${esc(err.message || err)}` : ""}.${state.lastGood[state.view] ? ` Last updated ${hhmm(state.lastGood[state.view])}.` : ""} <button type="button" class="btn text" data-retry>Retry</button></div>`;
const noAccounts = what => `<div class="first-run"><p>No accounts linked yet. Connect Robinhood, Schwab or a bank to see ${what} here.</p><a class="btn primary" href="#accounts" data-view="accounts">Connect an account</a></div>`;
const section = (title, body, { meta = "", id = "", cls = "" } = {}) => `<section class="sec ${cls}" ${id ? `aria-labelledby="${id}"` : `aria-label="${esc(title)}"`}><header class="sec-h"><h2 ${id ? `id="${id}"` : ""}>${title}</h2>${meta ? `<span class="meta">${meta}</span>` : ""}</header>${body}</section>`;
// line-chart helpers: a y-range fitted to the data (not pinned to zero) and five evenly spaced dates
const fitMin = vals => { const lo = Math.min(...vals), hi = Math.max(...vals); return lo - Math.max((hi - lo) * 0.15, Math.abs(lo) * 0.01); };
const fiveDates = n => [...new Set([0, 1, 2, 3, 4].map(k => Math.round((k * (n - 1)) / 4)))];
const opt = (p, empty = null) => p.catch(e => (empty === null ? { __error: e } : empty));
const failed = x => x && x.__error;

// ---------- the quote drawer and the connection forms share one drawer ----------
let drawerTrigger = null, drawerTimer = null;
function openDrawer(titleHtml, bodyHtml, trigger) {
  clearTimeout(drawerTimer);
  const d = $("#drawer"), sc = $("#scrim");
  if (d.classList.contains("hidden")) drawerTrigger = trigger || document.activeElement;
  $("#drawer-title").innerHTML = titleHtml; $("#drawer-body").innerHTML = bodyHtml; $("#drawer-body").scrollTop = 0;
  d.classList.remove("hidden"); sc.classList.remove("hidden");
  requestAnimationFrame(() => { d.classList.add("open"); sc.classList.add("open"); });
  $("#drawer-close").focus({ preventScroll: true });
}
function closeDrawer() {
  const d = $("#drawer"), sc = $("#scrim");
  if (d.classList.contains("hidden")) return;
  d.classList.remove("open"); sc.classList.remove("open");
  drawerTimer = setTimeout(() => { d.classList.add("hidden"); sc.classList.add("hidden"); }, reducedMotion ? 0 : 220);
  const t = drawerTrigger; drawerTrigger = null;
  if (t && document.contains(t)) t.focus({ preventScroll: true });
}
function trapTab(e) {
  const f = $$('#drawer button, #drawer a[href], #drawer input, #drawer select, #drawer [tabindex="0"]').filter(x => !x.disabled && x.offsetParent);
  if (!f.length) return;
  const first = f[0], last = f.at(-1);
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}
$("#drawer-close").addEventListener("click", closeDrawer);
$("#scrim").addEventListener("click", closeDrawer);

async function openQuote(sym, trigger) {
  sym = String(sym).toUpperCase();
  const held = state.summary?.top_holdings.find(h => h.symbol === sym);
  openDrawer(`<span class="q-sym">${esc(sym)}</span><span class="q-name">${esc(held?.name || "")}</span>`,
    `<div class="q-price"><span class="sk a"></span></div><div class="q-change"><span class="sk"></span></div><div class="chart" id="q-chart" style="height:200px"></div>`, trigger);
  try {
    const { quote: q } = await api(`/api/market/quote/${encodeURIComponent(sym)}`);
    if ($("#drawer-title .q-sym")?.textContent !== sym) return;
    if (q.name && q.name !== sym) $("#drawer-title .q-name").textContent = q.name;
    const prev = q.change != null ? q.price - q.change : null;
    $("#drawer-body").innerHTML = `
      <div class="q-price num">${price(q.price)}</div>
      <div class="q-change num ${dir(q.change_pct)}">${q.change != null ? smoney(q.change).replace("$", "") + " " : ""}(${spct(q.change_pct)}) today</div>
      <div class="chart" id="q-chart"></div>
      ${rangeSel("q-range", [["1mo", "1M"], ["3mo", "3M"], ["6mo", "6M"], ["1y", "1Y"], ["5y", "5Y"]], state.quoteRange)}
      <dl class="facts">
        <div><dt>Previous close</dt><dd class="num">${prev != null ? price(prev) : dash}</dd></div>
        <div><dt>Volume</dt><dd class="num">${q.volume != null ? compact(q.volume) : dash}</dd></div>
        <div><dt>Period high</dt><dd class="num" id="q-hi">${dash}</dd></div>
        <div><dt>Period low</dt><dd class="num" id="q-lo">${dash}</dd></div>
      </dl>
      ${held ? `<div class="held"><h3>Your position</h3><dl class="facts">
        <div><dt>Shares</dt><dd class="num">${qty(held.quantity)}</dd></div>
        <div><dt>Market value</dt><dd class="num">${money(held.value)}</dd></div>
        <div><dt>Total gain</dt><dd class="num">${smoney(held.gain)} <span class="muted">${spct(held.gain_pct, 1)}</span></dd></div>
        <div><dt>Weight</dt><dd class="num">${nf(1).format(held.weight)}%</dd></div>
        <div class="wide"><dt>Held at</dt><dd>${held.accounts.map(esc).join(", ")}</dd></div></dl></div>` : ""}
      <p class="disclaimer">Quotes from ${esc(q.source === "demo" ? "the sample feed" : q.source || "the market feed")}.</p>
      <div class="ext"><a class="btn text" target="_blank" rel="noopener" href="https://finviz.com/quote.ashx?t=${encodeURIComponent(sym)}">Finviz</a>
        <a class="btn text" target="_blank" rel="noopener" href="https://finance.yahoo.com/quote/${encodeURIComponent(sym)}">Yahoo Finance</a>
        <a class="btn text" target="_blank" rel="noopener" href="https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${encodeURIComponent(sym)}">SEC filings</a>
        <button type="button" class="btn text" data-fa="${esc(sym)}">10-K analysis</button></div>
      <div class="ext q-wf" aria-label="Workflows"><span class="muted">Run</span>${[["thesis", "Thesis check"], ["dcf", "DCF"], ["preview", "Earnings preview"], ["earnings", "Earnings review"], ["competitors", "Competitors"]]
        .map(([k, l]) => `<button type="button" class="btn text" data-qwf="${k}">${l}</button>`).join("")}<span class="muted" id="q-wf-msg" role="status"></span></div>`;
    $("#drawer-body [data-fa]").addEventListener("click", () => { closeDrawer(); analyzeFiling(sym); });
    $$("#drawer-body [data-qwf]").forEach(b => b.addEventListener("click", async () => {
      b.disabled = true;
      const err = await runWorkflow(b.dataset.qwf, sym);
      if (err) { $("#q-wf-msg").textContent = err; b.disabled = false; return; }
      closeDrawer(); state.researchFilter = "workflows"; go("research");
    }));
    const draw = async p => {
      const box = $("#q-chart"); if (!box) return;
      box.classList.add("busy");
      try {
        const h = await api(`/api/market/history/${encodeURIComponent(sym)}?period=${p}`);
        if (!$("#q-chart") || state.quoteRange !== p) return;
        box.classList.remove("busy");
        if (!h.length) { box.innerHTML = '<div class="empty">No price history for this range.</div>'; return; }
        Charts.line(box, { labels: h.map(r => r.date), series: [{ name: sym, values: h.map(r => r.close) }], format: price, height: 200, endLabel: true, min: fitMin(h.map(r => r.close)), xAt: fiveDates(h.length) });
        const closes = h.map(r => r.close);
        $("#q-hi").textContent = price(Math.max(...closes)); $("#q-lo").textContent = price(Math.min(...closes));
      } catch (e) { box.classList.remove("busy"); box.innerHTML = `<div class="empty">Couldn't load the price history. ${esc(e.message)}.</div>`; }
    };
    $("#q-range").addEventListener("click", e => {
      const b = e.target.closest("[data-range]"); if (!b) return;
      state.quoteRange = b.dataset.range;
      $$("#q-range [data-range]").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
      placeFilaments($("#drawer")); draw(state.quoteRange);
    });
    requestAnimationFrame(() => placeFilaments($("#drawer"), false));
    draw(state.quoteRange);
  } catch (e) {
    $("#drawer-body").innerHTML = `<div class="err">Couldn't load ${esc(sym)}: ${esc(e.message)}. <button type="button" class="btn text" id="q-retry">Retry</button></div>`;
    $("#q-retry").addEventListener("click", () => openQuote(sym));
  }
}

// ---------- shared blocks ----------
function holdingsTable(rows, { sortable = false, id = "hold" } = {}) {
  const st = state.holdingsSort;
  const head = (k, label, n, cls = "") => sortable && k
    ? `<th class="sort ${n ? "n" : ""} ${cls}" ${st.key === k ? `aria-sort="${st.desc ? "descending" : "ascending"}"` : ""}><button type="button" data-sort="${k}" data-fk="${id}:sort:${k}"><span class="lbl">${label}</span>${st.key === k ? `<span class="arrow" aria-hidden="true">${st.desc ? "↓" : "↑"}</span>` : ""}</button></th>`
    : `<th class="${n ? "n" : ""} ${cls}">${label}</th>`;
  if (!rows.length) return `<div class="empty">No positions here. This institution holds cash only.</div>`;
  return `<div class="table-wrap"><table class="rt holdings"><thead><tr>${head(null, "Symbol")}${head(null, "Shares", 1, "hide-md")}${head("value", "Value", 1)}${head("day_change_pct", "Today", 1)}${head("gain", "Gain", 1)}${head("weight", "Weight", 1)}${head(null, "Verdict")}${head(null, "Held at", 0, "hide-md")}</tr></thead><tbody>
  ${rows.map(h => `<tr class="click" tabindex="0" data-sym="${esc(h.symbol)}" data-key="h:${esc(h.symbol)}" aria-label="${esc(h.symbol)}, open quote">
    <td class="sym">${esc(h.symbol)}<span class="sub">${esc(h.name)}</span></td><td class="n num hide-md">${qty(h.quantity)}</td>
    <td class="n num strong" data-live="v:${esc(h.symbol)}">${money(h.value)}</td><td class="n num ${dir(h.day_change_pct)}">${spct(h.day_change_pct)}</td>
    <td class="n num">${smoney(h.gain)}<span class="sub">${spct(h.gain_pct, 1)}</span></td>
    <td class="n"><span class="weight num">${nf(1).format(h.weight)}%<i style="--w:${Math.min(100, h.weight * 4).toFixed(1)}%"></i></span></td>
    <td>${state.verdicts?.[h.symbol] ? `<span class="verdict v-${state.verdicts[h.symbol].verdict}" title="${esc(state.verdicts[h.symbol].reason)}">${VERDICT[state.verdicts[h.symbol].verdict]}</span>` : dash}</td>
    <td class="meta hide-md">${h.accounts.map(esc).join(", ")}</td></tr>`).join("")}</tbody></table></div>`;
}

// share of a whole: a thin ring, the largest part in moonlight, the rest in greys, five parts at most
function allocation(parts, total, el) {
  const top = parts.slice(0, 4), rest = parts.slice(4).reduce((a, p) => a + p.value, 0);
  const items = rest > 0 ? [...top, { label: "Other", value: rest }] : top;
  const sum = items.reduce((a, p) => a + p.value, 0) || 1;
  const styles = ["var(--moon)", "var(--white)", "var(--smoke)", "var(--smoke)", "var(--smoke)"], ops = [1, 0.85, 0.9, 0.6, 0.35];
  const R = 62, C = 2 * Math.PI * R, gap = items.length > 1 ? 3 : 0;
  let off = 0;
  const arcs = items.map((p, i) => {
    const len = (p.value / sum) * C, a = `<path class="seg" data-i="${i}" d="M70 8a62 62 0 1 1 -0.01 0" fill="none" stroke="${styles[i]}" stroke-opacity="${ops[i]}" stroke-width="2" stroke-dasharray="${Math.max(0, len - gap).toFixed(2)} ${C.toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}"/>`;
    off += len; return a;
  }).join("");
  el.innerHTML = `<div class="alloc"><svg viewBox="0 0 140 140" width="150" height="150" role="img" aria-label="Allocation: ${items.map(p => `${esc(p.label)} ${nf(1).format(p.value / sum * 100)}%`).join(", ")}">${arcs}
    <text x="70" y="74" text-anchor="middle" class="ring-label">${kmoney(total)}</text><text x="70" y="92" text-anchor="middle" class="ring-sub">in assets</text></svg>
    <div class="list">${items.map((p, i) => `<div class="li three" data-i="${i}"><span class="t"><i class="swatch" style="background:${styles[i]};opacity:${ops[i]}"></i>${esc(p.label)}</span><span class="num muted">${nf(1).format(p.value / sum * 100)}%</span><span class="num">${money(p.value)}</span></div>`).join("")}</div></div>`;
  const box = el.querySelector(".alloc");
  box.querySelectorAll(".li").forEach(li => {
    li.addEventListener("pointerenter", () => { box.classList.add("dim"); box.querySelector(`.seg[data-i="${li.dataset.i}"]`)?.classList.add("on"); });
    li.addEventListener("pointerleave", () => { box.classList.remove("dim"); box.querySelectorAll(".seg").forEach(s => s.classList.remove("on")); });
  });
}

function download(name, rows) {
  const csv = rows.map(r => r.map(c => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- views ----------
const views = {};

// I. Now: a workspace of glass panels over the cosmos: net worth and its chart, the advice, what you hold, what you watch
const pctClamp = v => Math.max(-1, Math.min(1, (v || 0) / 2));
views.nexus = async (root) => {
  const s = await summary().catch(e => ({ __error: e }));
  const [hist, idx, wl, mv, res, al] = await Promise.all([opt(api("/api/networth/history")), opt(api("/api/market/indices")), opt(api("/api/market/watchlist")),
    opt(moves(), { moves: [] }), opt(api("/api/research?limit=40"), { notes: [] }), opt(api("/api/alerts"), { unread: 0, alerts: [] })]);
  root.innerHTML = `<div class="workspace">
    <section class="panel panel-networth" aria-label="Net worth"><div class="title-card" id="hud-worth" aria-live="polite"></div>
      <div class="nw-wrap"><div id="nw-range-slot"></div><div id="nw-chart"></div></div></section>
    <section class="panel panel-advice" aria-labelledby="adv-h"><header class="panel-h"><h2 id="adv-h">Advice</h2><span class="meta" id="adv-meta"></span></header><div class="panel-b" id="advice"></div></section>
    <section class="panel panel-positions" aria-labelledby="pos-h"><header class="panel-h"><h2 id="pos-h">Positions</h2><a class="meta" href="#holdings" data-view="holdings">All holdings</a></header><div class="panel-b scroll" id="positions"></div></section>
    <section class="panel panel-watchlist" aria-labelledby="wl-hh"><header class="panel-h"><h2 id="wl-hh">Watchlist</h2><a class="meta" href="#markets" data-view="markets">Markets</a></header><div class="panel-b scroll" id="watch"></div></section>
  </div>${onward("nexus")}`;

  if (failed(s)) { $("#hud-worth", root).innerHTML = `<p class="tc-kicker">Net worth</p>${blockError("net worth", s.__error)}`; $("#nw-chart", root).innerHTML = ""; $("#positions", root).innerHTML = blockError("positions", s.__error); }
  else {
    updateWorthHud(s, root);
    drawNetWorth(failed(hist) ? null : hist, s, root, 170);
    const tops = s.top_holdings || [];
    $("#positions", root).innerHTML = tops.length ? `<div class="list">${tops.map(h => `<button type="button" class="li act three" data-fk="pos:${esc(h.symbol)}" data-sym="${esc(h.symbol)}"><span class="t">${esc(h.symbol)} <span class="muted num">${nf(1).format(h.weight)}%</span></span><span class="num">${money(h.value, 0)}</span><span class="num ${dir(h.day_change_pct)}">${spct(h.day_change_pct)}</span></button>`).join("")}</div>`
      : `<div class="empty">Nothing held yet.</div>`;
  }

  const quotes = failed(idx) && failed(wl) ? null : [...(failed(idx) ? [] : idx.slice(0, 4)), ...(failed(wl) ? [] : wl)].filter((q, i, a) => a.findIndex(x => x.symbol === q.symbol) === i);
  $("#watch", root).innerHTML = !quotes ? blockError("the watchlist", wl.__error) : quotes.length ? `<div class="list">${quotes.map(q => `<button type="button" class="li act three" data-fk="wl:${esc(q.symbol)}" data-sym="${esc(q.symbol)}"><span class="t">${esc(q.name || q.symbol)}</span><span class="num muted">${price(q.price)}</span><span class="num ${dir(q.change_pct)}">${spct(q.change_pct)}</span></button>`).join("")}</div>` : `<div class="empty">The watchlist is empty.</div>`;

  const items = Advice.rank({ moves: (mv.moves || []).map(m => ({ ...m, label: VERDICT[m.kind] || m.kind })), notes: res.notes || [], alerts: al.alerts || [], unread: al.unread });
  const noAccts = !failed(s) && !s.accounts?.length;
  $("#adv-meta", root).textContent = items.length ? `${items.length} to look at` : "";
  $("#advice", root).innerHTML = noAccts ? `<div class="empty">Connect an account and Ferminal will tell you what to do next. <a href="#accounts" data-view="accounts">Connect an account</a></div>`
    : items.length ? `<div class="list">${items.map((it, i) => `<button type="button" class="li act adv" data-fk="adv:${esc(it.id)}" data-adv="${i}"><span class="adv-k adv-${it.kind}">${it.kind === "alert" ? "Alert" : it.kind === "move" ? "Move" : "Note"}</span><span class="t">${esc(it.title)}</span><span class="num muted">${esc(it.sub)}</span></button>`).join("")}</div>`
    : `<div class="empty">Nothing needs you right now.</div>`;
  root.querySelectorAll("[data-adv]").forEach(el => el.addEventListener("click", () => pickItem(items[+el.dataset.adv])));
};

function updateWorthHud(s = state.summary, root = document) {
  const el = $("#hud-worth", root);
  if (!el) return;
  const date = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  if (!s || !s.accounts.length) {
    el.innerHTML = `<p class="tc-kicker">${date}</p><h1 class="tc-name">Ferminal</h1><p class="tc-line">No accounts linked yet. Start with your broker.</p>
      <div class="acts"><a class="btn primary" href="#accounts" data-view="accounts">Connect an account</a></div>`;
    return;
  }
  if (!state.moves || state.movesFor !== state.summaryAt) moves().then(m => { const b = $("#tc-move"); if (b) b.innerHTML = nextMove(m.moves); }).catch(() => {});
  const prevText = el.querySelector("[data-live='nexus-nw']")?.textContent;
  el.innerHTML = `<p class="tc-kicker">Your net worth on ${date}</p><h1 class="tc-figure num" data-live="nexus-nw">${money(s.net_worth, 0).replace(/^(-?)\$/, '$1<span class="cur">$</span>')}</h1>
    <p class="tc-line num ${dir(s.day_change)}">${smoney(s.day_change)} today, ${spct(s.day_change_pct)}</p>
    <div id="tc-move">${nextMove(state.moves?.moves)}</div>
    ${isSample(s) ? `<p class="tc-credit muted">Sample data</p>` : ""}`;
  const nw = el.querySelector("[data-live='nexus-nw']");
  if (prevText && prevText !== nw.textContent && !reducedMotion) nw.classList.add(s.day_change >= 0 ? "tick-up" : "tick-down");
}

// II. Moves: what to keep, trim, let go of and add, and why
views.moves = async (root) => {
  const [s, m] = await Promise.all([summary(), moves(true)]);
  if (!s.accounts.length) { root.innerHTML = `${vhead("moves")}${noAccounts("what to keep, trim and add")}${onward("moves")}`; return; }
  const list = m.moves, ex = m.exposure;
  const outside = ex ? ex.mix.filter(e => e.key === "intl" || e.key === "em").reduce((a, e) => a + e.pct, 0) : 0;
  const tally = k => m.holdings.filter(h => h.verdict === k).length;
  root.innerHTML = `
    ${vhead("moves", { finding: list.length ? `Start here: ${esc(list[0].title)}.` : "Nothing to change. Every holding earns its place, and the mix covers the market.",
      sub: m.ready ? `${tally("keep")} to keep, ${tally("trim")} to trim, ${tally("let_go")} to let go of, out of ${m.holdings.length} positions. ${synced()}` : "",
      sample: isSample(s) })}
    ${m.ready ? `<div class="figures" aria-label="The shape of your money">
      <div class="fig"><div class="fig-l">Moves</div><div class="fig-v num">${list.length}</div><div class="fig-d">Ranked by what they change</div></div>
      <div class="fig"><div class="fig-l">Independent bets</div><div class="fig-v num">${nf(1).format(ex.effective_bets)}</div><div class="fig-d">What your positions add up to once overlap is counted</div></div>
      <div class="fig"><div class="fig-l">Outside the US</div><div class="fig-v num">${nf(0).format(outside)}%</div><div class="fig-d">The world market is about 37%</div></div>
      <div class="fig"><div class="fig-l">Fund fees</div><div class="fig-v num">${money(m.fees.per_year, 0)}</div><div class="fig-d num">a year, ${money(m.fees.thirty_years, 0)} over 30 years</div></div>
    </div>` : ""}
    ${list.length ? section("The moves, in order", `<div class="moves">${list.map((x, i) => moveBlock(x, i, i === 0)).join("")}</div>
      <p class="disclaimer">Research, not advice. Ferminal reads your accounts and never trades; you make every move yourself.</p>`, { id: "mv-h", meta: `${list.length} moves` }) : ""}
    ${m.ready ? section("Rebalance to a rule", `<form class="wi-ask rb-ask" id="rb-form" autocomplete="off"><textarea class="f" id="rb-input" name="q" maxlength="2000" rows="2" aria-label="Your constraint or objective"
        placeholder="Keep every holding under 10%, get beta to 0.9 or lower, and realize no more than $500 of gains">${esc(state.rebal?.constraint || "")}</textarea><button class="btn primary" type="submit">Propose</button></form>
      <div id="rb-out">${rebalOut(state.rebal)}</div>`, { id: "rb-h", meta: "Claude picks the trades, Ferminal checks every number" }) : ""}
    ${m.ready ? `
    ${section("Keep or let go", `<div class="table-wrap"><table class="rt verdicts"><thead><tr><th>Symbol</th><th>Verdict</th><th>Why</th><th class="n">Weight</th><th class="n hide-md">Fee</th></tr></thead><tbody>
      ${[...m.holdings].sort((a, b) => ["let_go", "trim", "harvest", "keep"].indexOf(a.verdict) - ["let_go", "trim", "harvest", "keep"].indexOf(b.verdict) || b.value - a.value).map(h => `<tr class="click" tabindex="0" data-sym="${esc(h.symbol)}" data-key="v:${esc(h.symbol)}">
        <td class="sym">${esc(h.symbol)}<span class="sub">${esc(h.fund || h.name)}</span></td><td><span class="verdict v-${h.verdict}">${VERDICT[h.verdict]}</span></td>
        <td class="why">${esc(h.reason)}</td><td class="n num">${nf(1).format(h.weight)}%</td><td class="n num hide-md">${h.er != null ? nf(2).format(h.er) + "%" : dash}</td></tr>`).join("")}</tbody></table></div>`, { id: "kv-h" })}
    <div class="split">
      ${section("Exposure, funds looked through", `<div class="mix">${ex.mix.filter(e => e.pct || e.target).map(e => `<div class="mix-row ${e.pct < e.target - 6 ? "short" : e.pct > e.target + 15 ? "over" : ""}">
          <span class="t">${esc(e.label)}</span><span class="track"><i style="width:${Math.min(100, e.pct)}%"></i>${e.target ? `<b style="left:${e.target}%" title="Target ${e.target}%"></b>` : ""}</span>
          <span class="num">${nf(0).format(e.pct)}%</span><span class="num muted">${e.target ? `of ${e.target}` : ""}</span></div>`).join("")}</div>
        <p class="foot">The tick marks a long-horizon mix close to world market weights. Where a bar falls short, point new money there.</p>`, { id: "ex-h", cls: "wide" })}
      ${section("Overlap", m.overlaps.length ? `<div class="list">${m.overlaps.map(o => `<div class="li"><span class="t"><span class="lbl">${esc(o.a)} and ${esc(o.b)}</span><span class="bar2 ${o.pct >= 80 ? "lead" : ""}" style="width:${o.pct}%"></span></span><span class="num">${o.pct}%</span></div>`).join("")}</div>
        <p class="foot">Share of one fund's money in the same companies as the other. Over 80% is paying twice for one exposure.</p>` : '<div class="empty">No two funds hold the same companies.</div>', { id: "ov-h" })}
    </div>
    <div class="split">
      ${section("What you really own", `<div class="table-wrap"><table class="rt"><thead><tr><th>Company</th><th class="n">In all</th><th class="n">Direct</th><th>Through</th></tr></thead><tbody>
        ${ex.lookthrough.map(r => `<tr class="click" tabindex="0" data-sym="${esc(r.symbol)}" data-key="lt:${esc(r.symbol)}"><td class="sym">${esc(r.symbol)}</td><td class="n num ${r.pct > 10 ? "down" : "strong"}">${nf(1).format(r.pct)}%</td><td class="n num">${r.direct_pct ? nf(1).format(r.direct_pct) + "%" : dash}</td><td class="meta">${r.via.map(([f, p]) => `${esc(f)} ${nf(1).format(p)}%`).join(", ") || dash}</td></tr>`).join("")}</tbody></table></div>`, { id: "lt-h", cls: "wide", meta: "Single companies, counting what sits inside your funds" })}
      ${section("Sectors", `<div class="list">${ex.sectors.slice(0, 9).map((x, i) => `<div class="li"><span class="t"><span class="lbl">${esc(x.name)}</span><span class="bar2 ${i ? "" : "lead"}" style="width:${Math.min(100, x.pct * 2)}%"></span></span><span class="num">${nf(0).format(x.pct)}%</span></div>`).join("")}</div>`, { id: "se-h" })}
    </div>` : ""}
    ${onward("moves")}`;
  $("#rb-form", root)?.addEventListener("submit", e => { e.preventDefault(); const q = $("#rb-input").value.trim(); if (q) askRebal(q); });
};

async function askRebal(constraint) {
  state.rebal = { constraint, pending: true };
  $("#rb-out").innerHTML = rebalOut(state.rebal);
  try { state.rebal = { constraint, ...(await post("/api/rebalance", { constraint })) }; }
  catch (e) { state.rebal = { constraint, error: e.message || String(e) }; }
  const out = $("#rb-out"); if (!out) return;
  out.innerHTML = rebalOut(state.rebal);
  $("#rb-json", out)?.addEventListener("click", () => { const { portfolio_state, ...r } = state.rebal; const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(r, null, 2)], { type: "application/json" })); a.download = `rebalance-${r.as_of}.json`; a.click(); });
}

const fx = (v, d = 2) => v == null ? dash : nf(d).format(v);
const RB_METRICS = { expected_return: ["Expected return", "%"], volatility: ["Volatility", "%"], sharpe_ratio: ["Sharpe ratio", ""], sortino_ratio: ["Sortino ratio", ""],
  max_drawdown_estimate: ["Worst fall in a year (median)", "%"], tracking_error_vs_benchmark: ["Tracking error vs S&P 500", "%"], beta: ["Beta", ""], concentration_risk: ["Top 5 holdings", "%"] };
const rbTrades = t => `<div class="table-wrap"><table class="rt"><thead><tr><th>Trade</th><th class="n">Shares</th><th class="n">Amount</th><th class="n">Weight</th><th class="hide-md">Order</th><th>Why</th></tr></thead><tbody>
  ${t.map(x => `<tr><td class="sym">${x.action === "SELL" ? "Sell" : "Buy"} ${esc(x.ticker)}</td><td class="n num">${fx(x.share_count, x.share_count % 1 ? 4 : 0)}</td><td class="n num">${money(x.notional_usd, 0)}</td>
  <td class="n num ${dir(x.percent_of_portfolio_delta)}">${spct(x.percent_of_portfolio_delta, 1)}</td><td class="meta hide-md">${esc(x.order_type)}</td><td class="why">${esc(x.rationale)}</td></tr>`).join("")}</tbody></table></div>`;

function rebalOut(r) {
  if (!r) return `<p class="foot">Say what you want in plain words: a cap on any holding or sector, a target beta or volatility, a tax limit, holdings to leave alone. You get trades, before and after risk, tax by lot and a check of every rule. Ferminal never places the orders.</p>`;
  if (r.pending) return `<div class="wi-a"><span class="busy-dot" aria-hidden="true"></span> Working out the trades and checking them. This takes a minute or two.</div>`;
  if (r.error) return `<div class="wi-a muted">Couldn't build a proposal: ${esc(r.error)}</div>`;
  const relax = r.constraint_relaxation_proposal, tax = r.tax_impact_estimate, ex = r.execution_notes;
  return `<div class="rb">
    ${relax ? `<p class="finding">These rules can't all be met. ${esc(relax.why)}</p>
      ${relax.options.length ? `<ul class="rb-list">${relax.options.map(o => `<li>${esc(o)}</li>`).join("")}</ul>` : ""}
      ${r.closest_attempt?.length ? `<h3>Closest proposal, not recommended as is</h3>${rbTrades(r.closest_attempt)}` : ""}`
    : `<p class="rb-why">${esc(r.one_paragraph_rationale)}</p>${r.proposed_trades.length ? rbTrades(r.proposed_trades) : '<div class="empty">No trades needed: the portfolio already meets every rule.</div>'}`}
    <h3>Your rules</h3><div class="table-wrap"><table class="rt"><thead><tr><th>Rule</th><th>Measured as</th><th class="n">Before</th><th class="n">After</th><th class="n">Room left</th></tr></thead><tbody>
      ${r.constraint_compliance_check.map(c => `<tr><td>${c.satisfied ? "Met" : "<span class='down'>Missed</span>"}: ${esc(c.constraint)}</td><td class="meta">${esc(c.metric)} ${esc(c.op)} ${fx(c.limit)}</td>
        <td class="n num">${fx(c.pre)}</td><td class="n num">${fx(c.post)}</td><td class="n num ${c.buffer < 0 ? "down" : ""}">${fx(c.buffer)}</td></tr>`).join("")}</tbody></table></div>
    <div class="split">
      <div><h3>Risk, before and after</h3><table class="rt"><thead><tr><th></th><th class="n">Before</th><th class="n">After</th></tr></thead><tbody>
        ${Object.entries(RB_METRICS).map(([k, [label, u]]) => `<tr><td>${label}</td><td class="n num">${fx(r.pre_post_metrics[k].pre)}${u}</td><td class="n num">${fx(r.pre_post_metrics[k].post)}${u}</td></tr>`).join("")}</tbody></table></div>
      <div><h3>Factor tilts <span class="meta">0 is the S&amp;P 500</span></h3><table class="rt"><thead><tr><th></th><th class="n">Before</th><th class="n">After</th></tr></thead><tbody>
        ${Object.entries(r.factor_exposures).map(([k, v]) => `<tr><td>${esc(k.replace("_", "-"))}</td><td class="n num">${fx(v.pre)}</td><td class="n num">${fx(v.post)}</td></tr>`).join("")}</tbody></table></div>
    </div>
    <h3>Sectors against the S&amp;P 500</h3><table class="rt"><thead><tr><th></th><th class="n">Before</th><th class="n">After</th><th class="n">S&amp;P 500</th><th class="n">After vs S&amp;P</th></tr></thead><tbody>
      ${r.sector_exposures_pre_post.filter(x => x.pre || x.post).map(x => `<tr><td>${esc(x.sector)}</td><td class="n num">${fx(x.pre, 1)}%</td><td class="n num">${fx(x.post, 1)}%</td><td class="n num muted">${fx(x.benchmark, 1)}%</td><td class="n num">${spct(x.post_vs_benchmark, 1)}</td></tr>`).join("")}</tbody></table>
    ${tax.lots.length ? `<h3>Tax, by lot <span class="meta">${smoney(tax.total_taxable_gain, 0)} taxable</span></h3><table class="rt"><thead><tr><th>Lot</th><th class="n">Shares</th><th class="n">Cost a share</th><th class="n">Gain</th><th>Term</th></tr></thead><tbody>
      ${tax.lots.map(l => `<tr><td>${esc(l.ticker)} <span class="sub">${esc(l.lot_id || "")}${l.taxable ? "" : ", no tax"}</span></td><td class="n num">${fx(l.shares, 4)}</td><td class="n num">${money(l.cost_per_share)}</td><td class="n num ${dir(l.realized_gain)}">${smoney(l.realized_gain, 0)}</td><td>${l.term}</td></tr>`).join("")}</tbody></table>` : ""}
    ${[...tax.wash_sale_risks, ...tax.notes, ...ex.liquidity_flags, ...r.errors].map(t => `<p class="foot">${esc(t)}</p>`).join("")}
    <p class="foot">Order: ${esc(ex.order.join(", ") || "none")}. ${esc(ex.sequencing)}</p>
    <p class="foot">${esc(r.assumptions.join(" "))}</p>
    <button type="button" class="btn text" id="rb-json">Save the full proposal as JSON</button>
  </div>`;
}

// III. Holdings: net worth over time, what is held, and in which account
views.holdings = async (root) => {
  const [s, hist, mv] = await Promise.all([summary(), opt(api("/api/networth/history")), opt(moves(), { holdings: [], moves: [] })]);
  state.verdicts = Object.fromEntries((mv.holdings || []).map(h => [h.symbol, h]));
  if (!s.accounts.length) { root.innerHTML = `${vhead("holdings")}${noAccounts("your net worth, allocation and holdings")}${onward("holdings")}`; return; }
  const inst = state.portfolioInst && s.institutions.some(i => i.name === state.portfolioInst) ? state.portfolioInst : "";
  const accts = s.accounts.filter(a => !inst || a.institution === inst);
  const positions = n => s.top_holdings.filter(h => !n || h.accounts.includes(n)).length;
  let rows = inst ? aggregate(accts) : s.top_holdings;
  const { key, desc } = state.holdingsSort;
  rows = [...rows].sort((a, b) => (desc ? -1 : 1) * (a[key] - b[key]));
  // allocation for the accounts in view, by asset class, computed from their positions and cash
  const alloc = {};
  accts.forEach(a => { a.holdings.forEach(h => { const k = h.asset_class; alloc[k] = (alloc[k] || 0) + h.value; }); const c = a.holdings.length || ["brokerage", "retirement"].includes(a.type) ? a.cash : a.balance > 0 ? a.balance : 0; if (c > 0) alloc.cash = (alloc.cash || 0) + c; });
  const LABEL = { equity: "Stocks", etf: "Funds and ETFs", crypto: "Crypto", cash: "Cash", option: "Options", bond: "Bonds" };
  const parts = Object.entries(alloc).filter(([, x]) => x > 0).sort((a, b) => b[1] - a[1]).map(([k, x]) => ({ label: LABEL[k] || k, value: x }));
  const assets = parts.reduce((a, p) => a + p.value, 0);
  const groups = {};
  accts.forEach(a => (groups[a.institution] ||= []).push(a));
  const balanceOf = n => s.institutions.find(i => i.name === n)?.balance ?? 0;
  let finding = "";
  if (s.top_holdings.length) {
    const lead = [...s.top_holdings].sort((a, b) => Math.abs(b.value * b.day_change_pct) - Math.abs(a.value * a.day_change_pct))[0];
    const leadMove = lead.value - lead.value / (1 + lead.day_change_pct / 100);
    finding = `Net worth moved <span class="num ${dir(s.day_change)}">${smoney(s.day_change)}</span> today. ${esc(lead.symbol)} accounts for <span class="num ${dir(leadMove)}">${smoney(leadMove)}</span> of that, at <span class="num ${dir(lead.day_change_pct)}">${spct(lead.day_change_pct)}</span>.`;
  }
  if (s.errors.length) finding = `<span class="err">${s.errors.map(esc).join(". ")}. <button type="button" class="btn text" data-retry>Retry</button></span>`;
  root.innerHTML = `
    ${vhead("holdings", { finding, sub: `${rows.length} positions in ${accts.length} accounts${inst ? ` at ${esc(inst)}` : ""}. ${synced()}`, sample: isSample(s),
      actions: `<button type="button" class="btn" data-export>Export CSV</button>` })}
    <div class="figures" aria-label="Headline figures">
      <div class="fig"><div class="fig-l">Net worth</div><div class="fig-v num" data-live="nw">${money(s.net_worth)}</div></div>
      <div class="fig"><div class="fig-l">Today</div><div class="fig-v num ${dir(s.day_change)}" data-live="dm">${smoney(s.day_change)}</div><div class="fig-d num">${spct(s.day_change_pct)} on what is invested</div></div>
      <div class="fig"><div class="fig-l">Invested</div><div class="fig-v num">${money(s.invested)}</div></div>
      <div class="fig"><div class="fig-l">Owed</div><div class="fig-v num">${money(Math.abs(s.liabilities || 0))}</div></div>
    </div>
    ${nextMove(mv.moves?.filter(x => x.symbol && s.top_holdings.some(h => h.symbol === x.symbol)), "Move on a holding")}
    ${section("Net worth over time", `<div class="chart" id="nw-chart"></div><div id="nw-range-slot"></div>`, { id: "nw-h" })}
    <div class="split">
      ${section(inst ? `Held at ${esc(inst)}` : "Everything you hold", `${tabs("pf-tabs", [{ key: "", label: "All", count: positions("") }, ...s.institutions.map(i => ({ key: i.name, label: i.name, count: positions(i.name) }))], inst, "Institutions")}${holdingsTable(rows, { sortable: true })}`,
        { id: "hd-h", meta: `<span class="num">${money(rows.reduce((a, h) => a + h.value, 0))}</span>`, cls: "wide" })}
      ${section("Allocation", `<div id="alloc"></div>`, { id: "pa-h", meta: inst ? esc(inst) : "All accounts" })}
    </div>
    ${section("Accounts", Object.entries(groups).map(([name, list]) => `<div class="acct-group"><h3 class="inst"><span>${esc(name)}</span><span class="num">${money(balanceOf(name))}</span></h3>
      ${list.map(a => `<div class="acct"><div class="li"><span class="t">${esc(a.name)} <span class="pill">${esc(a.type)}</span>${a.source === "demo" ? ' <span class="pill">Sample</span>' : ""}</span><span class="num ${a.balance < 0 ? "down" : ""}">${money(a.balance)}</span></div>
        ${a.holdings.length ? `<div class="table-wrap"><table class="rt"><thead><tr><th>Symbol</th><th class="hide-md">Name</th><th class="n">Shares</th><th class="n">Value</th><th class="n">Gain</th></tr></thead><tbody>
        ${a.holdings.map(h => `<tr class="click" tabindex="0" data-sym="${esc(h.symbol)}" aria-label="${esc(h.symbol)}, open quote"><td class="sym">${esc(h.symbol)}</td><td class="meta hide-md">${esc(h.name)}</td><td class="n num">${qty(h.quantity)}</td><td class="n num">${money(h.value)}</td><td class="n num">${spct(h.gain_pct, 1)}</td></tr>`).join("")}
        ${a.cash ? `<tr><td class="muted">Cash</td><td class="meta hide-md">Sweep and buying power</td><td></td><td class="n num">${money(a.cash)}</td><td class="n">${dash}</td></tr>` : ""}</tbody></table></div>` : ""}</div>`).join("")}</div>`).join(""), { id: "ac-h" })}
    ${onward("holdings")}`;
  allocation(parts, assets, $("#alloc", root));
  drawNetWorth(failed(hist) ? null : hist, s, root, 170);
  const pick = n => { state.portfolioInst = n; render(); };
  root.querySelectorAll("#pf-tabs [data-tab]").forEach(b => b.addEventListener("click", () => pick(b.dataset.tab)));
  root.querySelectorAll("[data-sort]").forEach(b => b.addEventListener("click", () => { const k = b.dataset.sort; state.holdingsSort = { key: k, desc: state.holdingsSort.key === k ? !state.holdingsSort.desc : true }; render(); }));
  root.querySelector("[data-export]")?.addEventListener("click", () => download(`holdings-${iso(new Date())}.csv`, [["Symbol", "Name", "Quantity", "Value", "Today %", "Gain", "Gain %", "Weight %", "Where"], ...rows.map(h => [h.symbol, h.name, h.quantity, h.value, h.day_change_pct, h.gain, h.gain_pct, h.weight, h.accounts.join("; ")])]));
};

function drawNetWorth(hist, s, root = document, height = 240) {
  const box = $("#nw-chart", root), slot = $("#nw-range-slot", root);
  if (!box) return;
  if (!hist) { box.innerHTML = blockError("net-worth history"); return; }
  const pts = hist.map(h => ({ d: h.taken_at.slice(0, 10), v: h.net_worth }));
  const last = pts.length ? new Date(pts.at(-1).d) : new Date();
  const back = { "1W": 7, "1M": 30, "3M": 91, "1Y": 365 }[state.nwRange];
  const cut = state.nwRange === "YTD" ? `${last.getFullYear()}-01-01` : back ? iso(new Date(last - back * 864e5)) : "0000";
  let sel = pts.filter(p => p.d >= cut);
  if (sel.length < 2) sel = pts.length >= 2 ? pts.slice(-2) : [{ d: iso(new Date()), v: s.net_worth }, { d: iso(new Date()), v: s.net_worth }];
  slot.innerHTML = rangeSel("nw-range", ["1W", "1M", "3M", "YTD", "1Y", "All"], state.nwRange, pts.length < 2 ? `History starts today. A snapshot is taken every 6 hours.` : "A snapshot every 6 hours");
  Charts.line(box, { labels: sel.map(p => p.d), series: [{ name: "Net worth", values: sel.map(p => p.v) }], format: v => money(v, 0), tickFormat: kmoney, height, endLabel: true, min: fitMin(sel.map(p => p.v)), xAt: fiveDates(sel.length) });
  slot.querySelector("#nw-range").addEventListener("click", e => {
    const b = e.target.closest("[data-range]"); if (!b || b.dataset.range === state.nwRange) return;
    state.nwRange = b.dataset.range;
    drawNetWorth(hist, s, document, height); $(`#nw-range [data-range="${state.nwRange}"]`)?.focus();
  });
  placeFilaments(slot);
}

// positions combined across the accounts in view
function aggregate(accts) {
  const by = {}, assets = state.summary.assets || 1;
  accts.forEach(a => a.holdings.forEach(h => {
    const r = by[h.symbol] ||= { symbol: h.symbol, name: h.name, quantity: 0, value: 0, cost_basis: 0, day_change_pct: h.day_change_pct, accounts: [] };
    r.quantity += h.quantity; r.value += h.value; r.cost_basis += h.cost_basis; if (!r.accounts.includes(a.institution)) r.accounts.push(a.institution);
  }));
  return Object.values(by).map(r => ({ ...r, gain: r.value - r.cost_basis, gain_pct: r.cost_basis ? (r.value / r.cost_basis - 1) * 100 : 0, weight: r.value / assets * 100 }));
}

// III. Cash
views.cash = async (root) => {
  const [s, mv] = await Promise.all([summary(), opt(moves(), { moves: [] })]);
  if (!s.accounts.length) { root.innerHTML = `${vhead("cash")}${noAccounts("your income and spending")}${onward("cash")}`; return; }
  const cf = s.cashflow, cats = cf.categories, out = -cf.out;
  const today = new Date(), first = new Date(today - 29 * 864e5);
  const days = Array.from({ length: 30 }, (_, i) => iso(new Date(first.getTime() + i * 864e5)));
  const byDay = Object.fromEntries(days.map(d => [d, 0])), topTx = {};
  s.transactions.forEach(t => { if (t.amount < 0 && t.date in byDay) { byDay[t.date] += -t.amount; if (!topTx[t.date] || -t.amount > -topTx[t.date].amount) topTx[t.date] = t; } });
  const vals = days.map(d => +byDay[d].toFixed(2)), maxI = vals.indexOf(Math.max(...vals));
  const acctName = Object.fromEntries(s.accounts.map(a => [a.id, `${a.institution} ${a.name}`]));
  const used = [...new Set(s.transactions.map(t => t.account_id))].map(id => acctName[id] || id);
  const cat = cats.some(c => c.name === state.cashCat) ? state.cashCat : "";
  const tx = s.transactions.filter(t => !cat || t.category === cat);
  const total = tx.reduce((a, t) => a + cents(t.amount), 0) / 100;
  const rate = cf.in ? Math.round((cf.net / cf.in) * 100) : 0;
  const top = cats[0];
  root.innerHTML = `
    ${vhead("cash", { sub: `The last 30 days, from ${used.map(esc).join(", ") || "no spending accounts"}.`, sample: isSample(s),
      finding: top && out > 0 ? `${esc(top.name)} took ${Math.round((top.amount / out) * 100)}% of what you spent.` : "",
      actions: `<button type="button" class="btn" data-export>Export CSV</button>` })}
    <div class="figures" aria-label="Last 30 days">
      <div class="fig"><div class="fig-l">Came in</div><div class="fig-v num">${money(cf.in)}</div></div>
      <div class="fig"><div class="fig-l">Went out</div><div class="fig-v num">${money(out)}</div></div>
      <div class="fig"><div class="fig-l">Kept</div><div class="fig-v num ${cf.net < 0 ? "down" : ""}">${smoney(cf.net)}</div></div>
      <div class="fig"><div class="fig-l">Savings rate</div><div class="fig-v num">${cf.in ? rate + "%" : dash}</div><div class="fig-d">What you kept, as a share of what came in</div></div>
    </div>
    ${(c => c.length ? `<div class="moves">${c.map((x, i) => moveBlock(x, i)).join("")}</div>` : "")((mv.moves || []).filter(x => ["save", "deploy", "open"].includes(x.kind)))}
    <div class="split">
      ${section("Spending by day", `<div class="chart" id="spend"></div>`, { id: "ds-h", cls: "wide" })}
      ${section("By category", cats.length ? `<div class="list">${cats.map((c, i) => `<button type="button" class="li act" data-cat="${esc(c.name)}" data-fk="cat:${esc(c.name)}" aria-pressed="${c.name === cat}"><span class="t"><span class="lbl">${esc(c.name)}</span><span class="bar2 ${i ? "" : "lead"}" style="width:${(c.amount / cats[0].amount * 100).toFixed(1)}%"></span></span><span class="r num"><span class="muted">${out ? Math.round(c.amount / out * 100) : 0}%</span> ${money(c.amount)}</span></button>`).join("")}</div>`
        : '<div class="empty">No spending in the last 30 days.</div>', { id: "bc-h", meta: cat ? '<button type="button" class="btn text" data-cat="">Show all</button>' : "" })}
    </div>
    ${section(`Transactions${cat ? `, ${esc(cat)}` : ""}`, tx.length ? `<div class="table-wrap"><table class="rt"><thead><tr><th>Date</th><th>Description</th><th class="hide-md">Category</th><th class="hide-md">Account</th><th class="n">Amount</th></tr></thead><tbody>
      ${tx.map(t => `<tr data-key="t:${esc(t.date + t.description + t.amount)}"><td class="num meta">${esc(t.date)}</td><td>${esc(t.description)}<span class="sub md-only">${esc(t.category)}, ${esc(acctName[t.account_id] || t.account_id)}</span></td><td class="hide-md"><span class="pill">${esc(t.category)}</span></td><td class="meta hide-md">${esc(acctName[t.account_id] || t.account_id)}</td><td class="n num ${t.amount > 0 ? "up" : ""}">${smoney(t.amount)}</td></tr>`).join("")}
      <tr class="total"><td colspan="4">Total of ${tx.length} transactions</td><td class="n num">${smoney(total)}</td></tr></tbody></table></div>`
      : `<div class="empty">No ${esc(cat)} transactions in the last 30 days.</div>`, { id: "tx-h" })}
    ${onward("cash")}`;
  const ann = maxI >= 0 && vals[maxI] > 0 && topTx[days[maxI]] ? [{ at: maxI, label: `${topTx[days[maxI]].description} ${money(-topTx[days[maxI]].amount)}`, short: topTx[days[maxI]].description }] : [];
  Charts.bars($("#spend", root), { labels: days.map(d => d.slice(5)), values: vals, format: v => money(v, 0), tickFormat: kmoney, height: 220, highlight: maxI, xAt: days.map((_, i) => i).filter(i => i % 7 === 0), annotations: ann });
  root.querySelectorAll("[data-cat]").forEach(b => b.addEventListener("click", () => { state.cashCat = b.dataset.cat === cat ? "" : b.dataset.cat; render(); }));
  root.querySelector("[data-export]").addEventListener("click", () => download(`transactions-${iso(new Date())}.csv`, [["Date", "Description", "Category", "Account", "Amount"], ...tx.map(t => [t.date, t.description, t.category, acctName[t.account_id] || t.account_id, t.amount])]));
};

// IV. Future: where the money is heading, and the what-if bot
const FC_RANGES = [["10", "10 years"], ["20", "20 years"], ["30", "30 years"], ["50", "50 years"]];
const fcLabel = y => (y === 0 ? "Today" : y === 1 ? "1 year" : `${y} years`);
const bigMoney = v => (Math.abs(v) >= 1e6 ? kmoney(v) : money(v, 0));
const WHATIF_EXAMPLES = ["$625 a month in VOO for 40 years", "What if I put $1,000 in NVDA in 2018?", "$500 a month in VOO for 30 years", "$10k in AAPL vs MSFT for 10 years", "What if I bought bitcoin 5 years ago with $2k?"];
const fcSaved = () => { try { return JSON.parse(localStorage.getItem("fc") || "{}"); } catch { return {}; } };
Object.assign(state, { fc: { monthly: 0, real: false, range: "30", ...fcSaved() }, fcData: null, whatifs: [], fcOverlay: null });

async function loadForecast() {
  const f = state.fc;
  const data = await api(`/api/forecast?${new URLSearchParams({ monthly: f.monthly || 0, real: f.real })}`);
  state.fcData = data;
  return data;
}

function fcHead(s, fc) {
  const has = s.accounts.length > 0, f = state.fc, far = fc.horizons.at(-1);
  const finding = has ? `Median outcome: <span class="num">${bigMoney(fc.horizons.find(h => h.year === 10)?.mid ?? far.mid)}</span> in ten years and <span class="num">${bigMoney(far.mid)}</span> in ${far.year} years, if you ${f.monthly ? `add <span class="num">${money(f.monthly, 0)}</span> a month and ` : ""}leave it invested.`
    : "Connect an account to forecast your own money. Until then this starts from $0 and grows what you add each month.";
  return vhead("future", { finding, sub: `Starting from ${has ? `your net worth of <span class="num">${money(fc.start, 0)}</span>` : "nothing"}, ${f.real ? "in today’s dollars" : "in future dollars"}.`, sample: fc.sample });
}

views.future = async (root) => {
  const [s, fc, mv] = await Promise.all([summary(), loadForecast(), opt(moves(), {})]);
  const f = state.fc;
  root.innerHTML = `
    ${fcHead(s, fc)}
    ${mv.fees?.per_year ? `<a class="next-move" href="#moves" data-view="moves"><span class="nm-k">Fees</span><span class="nm-t">Fund fees take ${money(mv.fees.per_year, 0)} a year. Left invested, that is ${money(mv.fees.thirty_years, 0)} over 30 years.</span></a>` : ""}
    ${nextMove(mv.moves?.filter(x => x.kind === "open" || x.kind === "deploy"), "Grows this line")}
    <form class="filters fc-controls" id="fc-form" autocomplete="off">
      <label class="fld"><span>Add each month</span><input class="f num" name="monthly" data-fk="fc:monthly" type="number" min="0" step="50" inputmode="decimal" value="${f.monthly || ""}" placeholder="0"></label>
      <div class="chips" role="group" aria-label="Quick amounts">${[0, 100, 250, 500, 1000].map(v => `<button type="button" class="chip" data-monthly="${v}" aria-pressed="${+f.monthly === v}">${v ? "$" + v : "Nothing"}</button>`).join("")}</div>
      ${tabs("fc-real", [{ key: "nominal", label: "Future dollars" }, { key: "real", label: "Today’s dollars" }], f.real ? "real" : "nominal", "Dollars")}
    </form>
    <div class="figures six" id="fc-kpis" aria-label="Forecast by horizon"></div>
    ${section("Where it’s heading", `<div class="chart" id="fc-chart"></div><div id="fc-range-slot"></div><p class="foot" id="fc-how"></p>`, { id: "fc-h", meta: '<span id="fc-legend"></span>' })}
    ${section("What if…", `<div class="wi-log" id="wi-log" aria-live="polite"></div>
        <div class="chips wi-examples" id="wi-examples">${WHATIF_EXAMPLES.map(q => `<button type="button" class="chip" data-ask="${esc(q)}">${esc(q)}</button>`).join("")}</div>
        <form class="wi-ask" id="wi-form" autocomplete="off"><input class="f" id="wi-input" name="q" maxlength="300" placeholder="What if I invested $5,000 in Costco in 2016?" aria-label="Ask a what-if question"><button class="btn primary" type="submit">Ask</button></form>`, { id: "wi-h", meta: "Ask about any stock", cls: "whatif" })}
    <p class="disclaimer">Forecasts are estimates from long-run averages and past swings, not promises or advice. Markets can do much better or much worse.</p>
    ${onward("future")}`;
  drawForecast(fc, root);
  drawWhatifLog(root);
  wireForecast(root);
  if (state.pendingAsk) { const q = state.pendingAsk; state.pendingAsk = null; setTimeout(() => askWhatif(q), 0); }
};

function drawForecast(fc, root = document) {
  $("#fc-kpis", root).innerHTML = fc.horizons.map(h => `<div class="fig"><div class="fig-l">${h.year === 1 ? "In a year" : `In ${h.year} years`}</div>
    <div class="fig-v num">${bigMoney(h.mid)}</div><div class="fig-d num">${kmoney(h.low)} to ${kmoney(h.high)}</div></div>`).join("");
  const n = +state.fc.range, path = fc.path.slice(0, n + 1), labels = path.map(p => fcLabel(p.year));
  const series = [{ name: "Median", values: path.map(p => p.mid) }, { name: "What you put in", values: path.map(p => p.contributed), colour: "var(--smoke)", dash: true }];
  const ov = state.fcOverlay;
  if (ov) series.push({ name: ov.name, values: path.map(p => ov.path[p.year]?.mid ?? null), colour: "var(--gain)" });
  const box = $("#fc-chart", root);
  const lg = Charts.line(box, { labels, series, band: { lo: path.map(p => p.low), hi: path.map(p => p.high), name: "Range", opacity: 0.1 }, format: v => money(v, 0), tickFormat: kmoney, height: 300, endLabel: true, xAt: [...new Set([0, n <= 10 ? 1 : 5, 10, 20, 30, 50].filter(y => y <= n))] });
  const leg = $("#fc-legend", root); leg.innerHTML = ""; if (lg.legend) leg.appendChild(lg.legend);
  const slot = $("#fc-range-slot", root);
  slot.innerHTML = rangeSel("fc-range", FC_RANGES, state.fc.range, "Shaded band: 10th to 90th percentile");
  slot.querySelector("#fc-range").addEventListener("click", e => { const b = e.target.closest("[data-range]"); if (!b || b.dataset.range === state.fc.range) return; state.fc.range = b.dataset.range; saveFc(); drawForecast(state.fcData, document); placeFilaments(document); });
  const top = fc.holdings.slice(0, 3).map(h => `${esc(h.symbol)} ${(h.expected_return * 100).toFixed(1)}%`).join(", ");
  $("#fc-how", root).innerHTML = `Assumes an average <span class="num">${(fc.expected_return * 100).toFixed(1)}%</span> a year with <span class="num">${(fc.volatility * 100).toFixed(0)}%</span> yearly swings, from what you hold${top ? ` (${top}, and the rest)` : ""}. Each stock’s return is mostly a long-run market average, nudged by its own past.${fc.real ? ` Today’s dollars take out <span class="num">${(fc.inflation * 100).toFixed(1)}%</span> inflation a year.` : ""} All figures come from 2,000 simulated paths.`;
  placeFilaments(slot, false);
}

function saveFc() { const { monthly, real, range } = state.fc; localStorage.setItem("fc", JSON.stringify({ monthly, real, range })); }
let fcTimer = null;
function refreshForecast() {
  clearTimeout(fcTimer);
  fcTimer = setTimeout(async () => {
    saveFc();
    $("#fc-chart")?.classList.add("busy");
    try {
      const fc = await loadForecast();
      if (state.view !== "future" || !$("#fc-kpis")) return;
      $("#view header.vh").outerHTML = fcHead(state.summary || await summary(), fc);
      $$("#view [data-monthly]").forEach(b => b.setAttribute("aria-pressed", String(+b.dataset.monthly === +state.fc.monthly)));
      const inp = $("#fc-form input[name=monthly]"); if (document.activeElement !== inp) inp.value = state.fc.monthly || "";
      $$("#fc-real [data-tab]").forEach(b => { const on = (b.dataset.tab === "real") === state.fc.real; b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1; });
      $("#fc-chart").classList.remove("busy");
      drawForecast(fc, document); placeFilaments(document);
    }
    catch (e) { $("#fc-how") && ($("#fc-how").innerHTML = blockError("the forecast", e)); }
  }, 250);
}

function wireForecast(root) {
  const form = $("#fc-form", root);
  form.addEventListener("submit", e => e.preventDefault());
  form.monthly.addEventListener("input", () => { state.fc.monthly = Math.max(0, +form.monthly.value || 0); refreshForecast(); });
  root.querySelectorAll("[data-monthly]").forEach(b => b.addEventListener("click", () => { state.fc.monthly = +b.dataset.monthly; refreshForecast(); }));
  root.querySelectorAll("#fc-real [data-tab]").forEach(b => b.addEventListener("click", () => { state.fc.real = b.dataset.tab === "real"; refreshForecast(); }));
  $("#wi-form", root).addEventListener("submit", e => { e.preventDefault(); const i = $("#wi-input"); const q = i.value.trim(); if (q) { i.value = ""; askWhatif(q); } });
  root.querySelectorAll("[data-ask]").forEach(b => b.addEventListener("click", () => askWhatif(b.dataset.ask)));
}

async function askWhatif(q) {
  const entry = { q, pending: true };
  state.whatifs.push(entry);
  drawWhatifLog();
  try { Object.assign(entry, await post("/api/forecast/whatif", { question: q, real: state.fc.real }), { pending: false }); }
  catch (e) { Object.assign(entry, { pending: false, ok: false, answer: `Couldn't run that: ${e.message || e}` }); }
  drawWhatifLog();
}

function whatifCard(w, i) {
  if (w.pending) return `<div class="wi-a"><span class="busy-dot" aria-hidden="true"></span> Running the numbers</div>`;
  if (!w.ok) return `<div class="wi-a muted">${esc(w.answer)}</div>`;
  const cols = [...new Set([1, 5, 10, 20, 30, w.years].filter(y => y <= w.years))].slice(-3);
  const rows = w.results.map(r => {
    const bt = r.backtest;
    return `<div class="wi-res">
      ${bt ? `<p class="wi-bt"><b>${esc(r.symbol)}</b> since ${esc(bt.from.slice(0, 4))}: <span class="num">${money(bt.put_in, 0)}</span> became <span class="num"><b>${bigMoney(bt.value)}</b></span> <span class="num ${dir(bt.gain_pct)}">${spct(bt.gain_pct, 0)}</span></p>` : ""}
      <table class="wi-table"><thead><tr><th>${esc(r.symbol)}</th>${cols.map(y => `<th class="n">${y === 1 ? "1 year" : `${y} years`}</th>`).join("")}</tr></thead>
      <tbody><tr><td class="muted">Median</td>${cols.map(y => `<td class="n num">${kmoney(r.path[y].mid)}</td>`).join("")}</tr>
      <tr><td class="muted">Range</td>${cols.map(y => `<td class="n num muted">${kmoney(r.path[y].low)} to ${kmoney(r.path[y].high)}</td>`).join("")}</tr></tbody></table>
      <button type="button" class="btn text" data-plot="${i}:${esc(r.symbol)}">${state.fcOverlay?.key === `${i}:${r.symbol}` ? "Hide from the chart" : "Show on the chart"}</button></div>`;
  }).join("");
  return `<div class="wi-a"><p>${esc(w.answer)}</p>${rows}</div>`;
}

function drawWhatifLog(root = document) {
  const log = $("#wi-log", root); if (!log) return;
  $("#wi-examples", root)?.classList.toggle("hidden", state.whatifs.length > 0);
  log.innerHTML = state.whatifs.length ? state.whatifs.map((w, i) => `<div class="wi-q">${esc(w.q)}</div>${whatifCard(w, i)}`).join("")
    : `<p class="muted wi-hint">Ask what an investment could become. Name a stock and an amount, a year you could have bought it, or how long to hold.</p>`;
  log.scrollTop = log.scrollHeight;
  log.querySelectorAll("[data-plot]").forEach(b => b.addEventListener("click", () => {
    const [i, sym] = b.dataset.plot.split(":"), r = state.whatifs[+i].results.find(x => x.symbol === sym), key = `${i}:${sym}`;
    state.fcOverlay = state.fcOverlay?.key === key ? null : { key, name: `What if: ${sym}`, path: r.path };
    if (state.fcOverlay && +state.fc.range < r.path.length - 1) state.fc.range = String(FC_RANGES.map(x => +x[0]).find(y => y >= r.path.length - 1) || 50);
    drawForecast(state.fcData, document); drawWhatifLog(document); placeFilaments(document);
  }));
}

// V. Markets: Today, Screener and Wire are tabs of one chapter
const subnav = (id, label, items) => sel => `<nav class="tabs subnav" id="${id}-tabs" aria-label="${label}">${items.map(([k, l]) => `<a href="#${k}" data-view="${k}" data-fk="${id}:${k}" ${k === sel ? 'aria-selected="true"' : 'aria-selected="false"'}><span class="lbl">${l}</span></a>`).join("")}<i class="filament" aria-hidden="true"></i></nav>`;
const marketTabs = subnav("mk", "Markets", [["markets", "Today"], ["screener", "Screener"], ["filings", "10-K"], ["wire", "Wire"]]);
const researchTabs = subnav("rs", "Research", [["research", "Desk"], ["scoreboard", "AI vs SPY"]]);

views.markets = async (root) => {
  const [idx, wl, heat, mv] = await Promise.all([api("/api/market/indices"), opt(api("/api/market/watchlist")), opt(api("/api/market/heatmap")), opt(moves(), { moves: [] })]);
  const fillers = [...new Set((mv.moves || []).filter(x => x.kind === "add").map(x => x.symbol))];
  const fq = (await Promise.all(fillers.map(sym => api(`/api/market/quote/${encodeURIComponent(sym)}`).then(r => r.quote).catch(() => null)))).filter(Boolean);
  const src = idx[0]?.source || "the market feed";
  const sample = idx.some(q => q.source === "demo");
  let wrows = failed(wl) ? [] : [...wl];
  wrows.sort(state.watchSort === "change" ? (a, b) => b.change_pct - a.change_pct : (a, b) => a.symbol.localeCompare(b.symbol));
  const moved = failed(heat) ? null : heat.flatMap(g => g.tickers).sort((a, b) => Math.abs(b.change_pct) - Math.abs(a.change_pct))[0];
  root.innerHTML = `
    ${vhead("markets", { finding: moved ? `The biggest large-cap move today is ${esc(moved.symbol)}, <span class="num ${dir(moved.change_pct)}">${spct(moved.change_pct)}</span>.` : "", sub: `Quotes from ${esc(src === "demo" ? "the sample feed" : src)} at ${hhmm(new Date())}.`, sample })}
    ${marketTabs("markets")}
    <div class="figures click" role="group" aria-label="Indices">${idx.slice(0, 8).map(q => `<button type="button" class="fig" data-sym="${esc(q.symbol)}" data-key="ix:${esc(q.symbol)}"><div class="fig-l">${esc(q.name)}</div><div class="fig-v num" data-live="ix:${esc(q.symbol)}">${price(q.price)}</div><div class="fig-d num ${dir(q.change_pct)}">${spct(q.change_pct)}</div></button>`).join("")}</div>
    <div class="split">
      ${section("Sectors", failed(heat) ? blockError("the heatmap", heat.__error) : `<div class="heat">${heat.map(g => `<div class="heat-sector"><div class="name">${esc(g.sector)}</div><div class="heat-cells">${g.tickers.map(t => {
          const a = (0.12 + Math.min(Math.abs(t.change_pct) / 3, 1) * 0.5).toFixed(2);
          return `<button type="button" class="tile ${t.change_pct > 0 ? "up" : t.change_pct < 0 ? "down" : ""}" style="--a:${a}" data-sym="${esc(t.symbol)}" title="${esc(t.symbol)} ${spct(t.change_pct)}">${esc(t.symbol)}<small class="num">${spct(t.change_pct)}</small></button>`; }).join("")}</div></div>`).join("")}
          <div class="heat-legend" aria-hidden="true"><i class="l1"></i>${MINUS}3%<i class="l2"></i>0<i class="l3"></i>+3%</div></div>`, { id: "hm-h", meta: "Large caps, change today", cls: "wide" })}
      ${section("Watchlist", `${tabs("wl-sort", [{ key: "change", label: "Biggest move" }, { key: "ticker", label: "Ticker" }], state.watchSort, "Sort watchlist")}
        ${failed(wl) ? blockError("the watchlist", wl.__error) : wrows.length ? `<div class="list">${wrows.map(q => `<button type="button" class="li act three" data-sym="${esc(q.symbol)}" data-key="w:${esc(q.symbol)}"><span class="t">${esc(q.symbol)}</span><span class="num muted" data-live="w:${esc(q.symbol)}">${price(q.price)}</span><span class="num ${dir(q.change_pct)}">${spct(q.change_pct)}</span></button>`).join("")}</div>` : '<div class="empty">The watchlist is empty.</div>'}
        <p class="foot">Set WATCHLIST in .env to change these tickers.</p>`, { id: "wl-h" })}
    </div>
    ${fq.length ? section("Funds that fill your gaps", `<div class="list">${fq.map(q => `<button type="button" class="li act three" data-sym="${esc(q.symbol)}" data-key="g:${esc(q.symbol)}"><span class="t">${esc(q.symbol)} <span class="muted">${esc((mv.moves.find(x => x.symbol === q.symbol) || {}).title || "")}</span></span><span class="num muted">${price(q.price)}</span><span class="num ${dir(q.change_pct)}">${spct(q.change_pct)}</span></button>`).join("")}</div>`, { id: "gf-h", meta: "From Moves" }) : ""}
    ${onward("markets")}`;
  root.querySelectorAll("#wl-sort [data-tab]").forEach(b => b.addEventListener("click", () => { state.watchSort = b.dataset.tab; render(); }));
};

const SECTORS = ["Technology", "Communication", "Consumer Cyclical", "Consumer Defensive", "Financials", "Healthcare", "Energy"];
const PRESETS = { custom: "Custom", gainers: "Top gainers", losers: "Top losers", under50: "Under $50" };
views.screener = async (root) => {
  const f = state.screener;
  const params = Object.fromEntries(["sort", "desc", "sector", "min_change", "max_change", "min_price", "max_price"].map(k => [k, f[k]]).filter(([, x]) => x !== "" && x != null));
  const rows = await api(`/api/market/screener?${new URLSearchParams(params)}`);
  const head = (k, label, n) => `<th class="sort ${n ? "n" : ""}" ${f.sort === k ? `aria-sort="${f.desc ? "descending" : "ascending"}"` : ""}><button type="button" data-sort="${k}" data-fk="scr:sort:${k}"><span class="lbl">${label}</span>${f.sort === k ? `<span class="arrow" aria-hidden="true">${f.desc ? "↓" : "↑"}</span>` : ""}</button></th>`;
  const field = (name, label, type = "number", step = "") => `<label class="fld"><span>${label}</span><input class="f num" name="${name}" type="${type}" ${step} value="${esc(f[name] ?? "")}" inputmode="decimal"></label>`;
  root.innerHTML = `
    ${vhead("screener", { sub: `${rows.length} large ${rows.length === 1 ? "company matches" : "companies match"}${f.sector ? ` in ${esc(f.sector)}` : ""}.`, sample: rows.some(r => r.source === "demo") })}
    ${marketTabs("screener")}
    ${tabs("scr-presets", Object.entries(PRESETS).map(([key, label]) => ({ key, label })), f.preset, "Presets")}
    <form class="filters" id="scr">
      <label class="fld wide"><span>Sector</span><select class="f" name="sector"><option value="">Any sector</option>${SECTORS.map(x => `<option ${f.sector === x ? "selected" : ""}>${x}</option>`).join("")}</select></label>
      ${field("min_change", "Change at least, %", "number", 'step="0.1"')}${field("max_change", "Change at most, %", "number", 'step="0.1"')}
      ${field("min_price", "Price at least, $")}${field("max_price", "Price at most, $")}
      <button class="btn primary" type="submit">Screen</button><button class="btn text" type="button" data-clear>Clear</button>
    </form>
    <section class="sec" aria-label="Results">${rows.length ? `<div class="table-wrap"><table class="rt"><thead><tr>${head("symbol", "Ticker")}<th class="hide-md">Sector</th>${head("price", "Price", 1)}${head("change", "Change", 1)}${head("change_pct", "Change %", 1)}${head("volume", "Volume", 1)}</tr></thead>
      <tbody>${rows.map(r => `<tr class="click" tabindex="0" data-sym="${esc(r.symbol)}" data-key="s:${esc(r.symbol)}" aria-label="${esc(r.symbol)}, open quote"><td class="sym">${esc(r.symbol)}<span class="sub md-only">${esc(r.sector)}</span></td><td class="meta hide-md">${esc(r.sector)}</td><td class="n num">${price(r.price)}</td><td class="n num">${smoney(r.change).replace("$", "")}</td><td class="n num strong ${dir(r.change_pct)}">${spct(r.change_pct)}</td><td class="n num">${compact(r.volume)}</td></tr>`).join("")}</tbody></table></div>`
      : '<div class="empty">No large caps match. Widen the change or price range.</div>'}</section>
    ${onward("markets")}`;
  const apply = (patch, preset = "custom") => { Object.assign(f, patch, { preset }); render(); };
  $("#scr", root).addEventListener("submit", e => { e.preventDefault(); const fd = new FormData(e.target); const patch = {}; for (const [k, x] of fd) patch[k] = x; apply(patch); });
  root.querySelector("[data-clear]").addEventListener("click", () => apply({ sector: "", min_change: "", max_change: "", min_price: "", max_price: "", sort: "change_pct", desc: true }));
  root.querySelectorAll("#scr-presets [data-tab]").forEach(b => b.addEventListener("click", () => {
    const base = { sector: "", min_change: "", max_change: "", min_price: "", max_price: "" };
    const p = b.dataset.tab;
    if (p === "custom") return apply({}, "custom");
    if (p === "gainers") apply({ ...base, sort: "change_pct", desc: true, min_change: 0 }, p);
    if (p === "losers") apply({ ...base, sort: "change_pct", desc: false, max_change: 0 }, p);
    if (p === "under50") apply({ ...base, sort: "price", desc: false, max_price: 50 }, p);
  }));
  root.querySelectorAll("[data-sort]").forEach(b => b.addEventListener("click", () => { const k = b.dataset.sort; f.desc = f.sort === k ? !f.desc : true; f.sort = k; render(); }));
};

views.wire = async (root) => {
  const items = await api("/api/news?limit=120");
  const sources = [...new Set(items.map(i => i.source))];
  const pick = sources.includes(state.newsSource) ? state.newsSource : "";
  const shown = items.filter(i => !pick || i.source === pick);
  root.innerHTML = `
    ${vhead("wire", { sub: `${items.length} headlines. The wire refreshes every 10 minutes.` })}
    ${marketTabs("wire")}
    ${tabs("news-tabs", [{ key: "", label: "All", count: items.length }, ...sources.map(s => ({ key: s, label: s, count: items.filter(i => i.source === s).length }))], pick, "Sources")}
    <section class="sec" aria-label="Headlines">${shown.length ? `<div class="list wire">${shown.map(n => `<a class="news-row" data-key="n:${esc(n.link || n.title)}" href="${esc(n.link)}" target="_blank" rel="noopener"><span class="num muted">${n.ts ? ago(n.ts * 1000) : "–"}</span><span class="t">${esc(n.title)}</span><span class="src">${esc(n.source)}</span></a>`).join("")}</div>`
      : `<div class="empty">No headlines from ${esc(pick || "any source")} right now.</div>`}</section>
    ${onward("markets")}`;
  root.querySelectorAll("#news-tabs [data-tab]").forEach(b => b.addEventListener("click", () => { state.newsSource = b.dataset.tab; render(); }));
};

// VI. Markets, 10-K: ratio analysis of a company's annual filings, and whether it suits buy and hold
const GRADE = { good: ["pos", "Strong"], ok: ["warn", "Fair"], bad: ["neg", "Weak"] };
const CALL = { fits: "up", mixed: "warn-t", avoid: "down" };
const big = v => v == null ? dash : kmoney(v);
const RATIOS = [
  ["Profitability", [["gross_margin", "Gross margin", "%"], ["operating_margin", "Operating margin", "%"], ["net_margin", "Net margin", "%"], ["roic", "Return on invested capital", "%"], ["roe", "Return on equity", "%"], ["roa", "Return on assets", "%"]]],
  ["Cash flow", [["fcf_margin", "Free cash flow margin", "%"], ["fcf_conversion", "Free cash flow / net income", "%"], ["capex_to_revenue", "Capex / revenue", "%"], ["payout", "Dividends and buybacks / FCF", "%"]]],
  ["Liquidity", [["current_ratio", "Current ratio", "x"], ["quick_ratio", "Quick ratio", "x"]]],
  ["Leverage", [["debt_to_equity", "Debt / equity", "x"], ["net_debt_to_ebitda", "Net debt / EBITDA", "x"], ["interest_coverage", "Interest coverage", "x"]]],
  ["Efficiency", [["asset_turnover", "Asset turnover", "x"]]],
];
const LINES = [
  ["Income statement", [["revenue", "Revenue"], ["gross_profit", "Gross profit"], ["operating_income", "Operating income"], ["net_income", "Net income"], ["eps", "Diluted EPS", "eps"], ["shares", "Diluted shares", "n"]]],
  ["Balance sheet", [["assets", "Total assets"], ["liabilities", "Total liabilities"], ["equity", "Shareholders’ equity"], ["cash", "Cash"], ["debt", "Debt"], ["current_assets", "Current assets"], ["current_liabilities", "Current liabilities"]]],
  ["Cash flow", [["cfo", "Cash from operations"], ["capex", "Capital spending"], ["fcf", "Free cash flow"], ["dividends", "Dividends paid"], ["buybacks", "Buybacks"]]],
];
const FA_PICKS = ["AAPL", "MSFT", "NVDA", "AMZN", "GOOGL", "COST", "KO", "JNJ"];
const rfmt = (v, u) => v == null ? dash : u === "%" ? `${nf(1).format(v)}%` : `${nf(2).format(v)}x`;
const lfmt = (v, u) => v == null ? dash : u === "eps" ? price(v) : u === "n" ? compact(v) : big(v);

function analyzeFiling(sym) {
  state.fa = { sym: String(sym).toUpperCase().trim() };
  if (state.view === "filings") render(); else go("filings");
}

views.filings = async (root) => {
  const fa = state.fa || {};
  if (fa.sym && !fa.data && !fa.err) {
    try { fa.data = await api(`/api/filings/${encodeURIComponent(fa.sym)}`); } catch (e) { fa.err = e.message || String(e); }
  }
  const d = fa.data;
  const stocks = (state.summary?.top_holdings || []).filter(h => h.asset_class === "equity").map(h => h.symbol);
  const picks = [...new Set([...stocks, ...FA_PICKS])].slice(0, 10);
  const years = d ? [...d.years].reverse() : [];
  const head = `<thead><tr><th></th>${years.map(y => `<th class="n">${y.fy}</th>`).join("")}</tr></thead>`;
  const v = d?.valuation || {};
  root.innerHTML = `
    ${vhead("filings", d ? { finding: `<span class="${CALL[d.verdict.call]}">${esc(d.verdict.label)}.</span> ${esc(d.verdict.summary)}`,
        sub: `${esc(d.name)}, ${d.years.length} annual reports to fiscal year ending ${esc(d.fiscal_year_end)}. Figures as filed with the SEC.` }
      : { sub: "Pick a company. Ferminal reads its 10-Ks from SEC EDGAR and runs the ratios." })}
    ${marketTabs("filings")}
    <form class="filters" id="fa-form" autocomplete="off">
      <label class="fld"><span>Ticker</span><input class="f" name="sym" value="${esc(fa.sym || "")}" maxlength="10" placeholder="AAPL" autocapitalize="characters" spellcheck="false"></label>
      <button class="btn primary" type="submit">Analyze</button>
      ${picks.length ? `<div class="chips" aria-label="Quick picks">${picks.map(t => `<button type="button" class="chip" data-pick="${esc(t)}" aria-pressed="${t === fa.sym}">${esc(t)}</button>`).join("")}</div>` : ""}
    </form>
    ${fa.err ? `<div class="err" role="status">Couldn't analyze ${esc(fa.sym)}: ${esc(fa.err)}.</div>` : ""}
    ${d ? `
    <div class="figures" aria-label="Headline figures">
      <div class="fig"><div class="fig-l">Quality</div><div class="fig-v num">${d.verdict.quality}</div><div class="fig-d">out of 100, from the checks below</div></div>
      <div class="fig"><div class="fig-l">Revenue growth</div><div class="fig-v num">${d.growth.revenue_cagr != null ? spct(d.growth.revenue_cagr, 1) : dash}</div><div class="fig-d">a year over ${d.growth.years} years</div></div>
      <div class="fig"><div class="fig-l">Piotroski F-score</div><div class="fig-v num">${d.piotroski ? `${d.piotroski.score}<span class="muted">/${d.piotroski.out_of}</span>` : dash}</div><div class="fig-d">7 or more is strong</div></div>
      <div class="fig"><div class="fig-l">Altman Z</div><div class="fig-v num">${d.altman ? nf(2).format(d.altman.z) : dash}</div><div class="fig-d">${d.altman ? { safe: "Safe zone, above 2.99", grey: "Grey zone, 1.81 to 2.99", distress: "Distress zone, below 1.81" }[d.altman.zone] : "Needs a live price"}</div></div>
    </div>
    ${section("Buy-and-hold checks", `<div class="table-wrap"><table class="rt verdicts"><thead><tr><th>Check</th><th>Grade</th><th>Measured</th><th>What it means</th></tr></thead><tbody>
      ${d.scorecard.map(c => `<tr><td>${esc(c.check)}</td><td><span class="pill ${GRADE[c.grade][0]}">${GRADE[c.grade][1]}</span></td><td class="num">${esc(c.value)}</td><td class="why">${esc(c.why)}</td></tr>`).join("")}</tbody></table></div>
      ${d.financial_company ? '<p class="foot">This looks like a bank or insurer, so it is judged on return on equity, book value growth and earnings yield. Free cash flow, current ratio and the Piotroski and Altman scores don’t fit lenders.</p>' : ""}`, { id: "fa-sc", meta: "Strong 2, fair 1, weak 0; price is judged apart from quality" })}
    ${v.price ? section("Price today", `<dl class="facts">
      <div><dt>Price</dt><dd class="num">${price(v.price)}</dd></div><div><dt>Market value</dt><dd class="num">${big(v.market_cap)}</dd></div>
      <div><dt>Price / earnings</dt><dd class="num">${v.pe != null ? nf(1).format(v.pe) : dash}</dd></div><div><dt>Price / book</dt><dd class="num">${v.pb != null ? nf(1).format(v.pb) : dash}</dd></div>
      <div><dt>Price / sales</dt><dd class="num">${v.ps != null ? nf(1).format(v.ps) : dash}</dd></div><div><dt>EV / EBITDA</dt><dd class="num">${v.ev_ebitda != null ? nf(1).format(v.ev_ebitda) : dash}</dd></div>
      <div><dt>Free cash flow yield</dt><dd class="num">${v.fcf_yield != null ? nf(1).format(v.fcf_yield) + "%" : dash}</dd></div><div><dt>Earnings yield</dt><dd class="num">${v.earnings_yield != null ? nf(1).format(v.earnings_yield) + "%" : dash}</dd></div></dl>`, { id: "fa-px", meta: "Latest fiscal year against today’s quote" }) : ""}
    ${section("Ratios", `<div class="table-wrap"><table class="rt">${head}<tbody>${RATIOS.map(([g, rows]) => `<tr class="grp"><th colspan="${years.length + 1}">${g}</th></tr>${rows.map(([k, label, u]) =>
      `<tr><td>${label}</td>${years.map(y => `<td class="n num">${rfmt(y.ratios[k], u)}</td>`).join("")}</tr>`).join("")}`).join("")}</tbody></table></div>`, { id: "fa-r", cls: "wide", meta: "Each fiscal year" })}
    ${section("Statements", `<div class="table-wrap"><table class="rt">${head}<tbody>${LINES.map(([g, rows]) => `<tr class="grp"><th colspan="${years.length + 1}">${g}</th></tr>${rows.map(([k, label, u]) =>
      `<tr><td>${label}</td>${years.map(y => `<td class="n num">${lfmt(y[k], u)}</td>`).join("")}</tr>`).join("")}`).join("")}</tbody></table></div>
      <div class="ext">${d.filing_url ? `<a class="btn text" target="_blank" rel="noopener" href="${esc(d.filing_url)}">Latest 10-K</a>` : ""}<a class="btn text" target="_blank" rel="noopener" href="${esc(d.filings_url)}">Every 10-K on EDGAR</a></div>`, { id: "fa-st", cls: "wide", meta: "Condensed, as filed" })}
    <p class="disclaimer">Research, not advice. Grades are fixed rules on the company’s own filings; check the 10-K before you buy.</p>` : ""}
    ${onward("markets")}`;
  $("#fa-form", root).addEventListener("submit", e => { e.preventDefault(); const t = e.target.sym.value.trim(); if (t) analyzeFiling(t); });
  root.querySelectorAll("[data-pick]").forEach(b => b.addEventListener("click", () => analyzeFiling(b.dataset.pick)));
};

// VI. Research
const agentPill = a => {
  if (a.external) return '<span class="pill">Posted from Claude Code</span>';
  if (a.status === "needs setup") return '<span class="pill warn">Needs sign-in</span>';
  if (a.status === "running") return '<span class="pill warn">Running, about 2 minutes</span>';
  if (a.status === "error") return `<span class="pill neg">Failed${a.last_run ? " at " + hhmm(new Date(a.last_run)) : ""}</span>`;
  if (a.status === "ok" && a.last_run) return `<span class="pill pos">Ran ${ago(Date.parse(a.last_run))} ago</span>`;
  return `<span class="pill">${a.status === "never run" || !a.status ? "Not run yet" : esc(a.status)}</span>`;
};
const wfPill = w => {
  const on = w.message ? ` ${esc(w.message)}` : "", when = w.last_run ? ` ${ago(Date.parse(w.last_run))} ago` : "";
  if (w.status === "needs setup") return '<span class="pill warn">Needs sign-in</span>';
  if (w.status === "running") return `<span class="pill warn">Running${on}, a few minutes</span>`;
  if (w.status === "error") return `<span class="pill neg">Failed${when}</span>`;
  if (w.status === "ok") return `<span class="pill pos">Ran${on}${when}</span>`;
  return '<span class="pill">Not run yet</span>';
};
async function runWorkflow(key, subject) {
  try { await post(`/api/workflows/${key}/run`, { subject }); return null; } catch (e) { return e.message; }
}
function pollWorkflows() {
  clearTimeout(state.wfPoll);
  state.wfPoll = setTimeout(() => { if (state.view === "research") render(); }, 15000);
}
const wfCard = (w, setup, holdings) => `<form class="agent wf" data-wf="${esc(w.key)}" autocomplete="off">
  <h3>${esc(w.label)}</h3><p>${esc(w.description)}</p>
  ${w.input ? `<label class="fld wide"><span>${w.input === "ticker" ? "Ticker" : "Theme, style or sector"}</span><input class="f" name="subject" required
    ${w.input === "ticker" ? `maxlength="10" placeholder="${esc(holdings[0] || "AAPL")}" list="wf-held" autocapitalize="characters" spellcheck="false"` : `maxlength="120" placeholder="${w.key === "sector" ? "Semiconductors" : "Quality compounders under $50B"}"`}></label>` : ""}
  <div class="line">${wfPill(w)}</div>
  ${w.status === "error" && w.message ? `<div class="line muted">${esc(w.message)}</div>` : ""}
  <button type="submit" class="btn" data-fk="wf:${esc(w.key)}" ${setup || w.status === "running" ? "disabled" : ""}>${w.status === "running" ? "Running" : "Run"}</button></form>`;

views.research = async (root) => {
  const [res, wfs] = await Promise.all([api("/api/research?limit=200"), api("/api/workflows").catch(() => [])]);
  const holdings = (state.summary?.top_holdings || []).filter(h => h.asset_class === "equity").map(h => h.symbol);
  const setup = res.agents.some(a => a.status === "needs setup");
  api("/api/alerts/seen", { method: "POST" }).then(() => alertBadge(0)).catch(() => {});
  const f = ["", "pinned", "trades", "workflows", ...res.agents.map(a => a.key)].includes(state.researchFilter) ? state.researchFilter : "";
  const notes = res.notes.filter(n => !f || (f === "pinned" ? n.pinned : f === "trades" ? n.tags.includes("trade") : n.agent === f)).sort((a, b) => (b.pinned - a.pinned) || Date.parse(b.created_at) - Date.parse(a.created_at));
  const label = k => AGENTS[k] || res.agents.find(a => a.key === k)?.label || k;
  root.innerHTML = `
    ${vhead("research", { sub: setup ? "The agents are off until Claude is signed in." : `${res.notes.length} notes. Agents run on a schedule while the app is open.` })}
    ${researchTabs("research")}
    ${setup ? section("Turn on the research agents", `<p class="muted">The agents use Claude to research the web. Sign in once in Git Bash, then restart the app:</p><div class="code">ant auth login</div>
      <p class="muted">Or put <span class="code-in">ANTHROPIC_API_KEY</span> in Ferminal's .env file.</p>`, { id: "setup-h" }) : ""}
    ${wfs.length ? section("Workflows", `<p class="muted wf-lede">Analyst playbooks from Claude for Financial Services, run on your holdings when you ask. A report takes a few minutes and lands in the notes below.</p>
      <datalist id="wf-held">${holdings.map(t => `<option value="${esc(t)}">`).join("")}</datalist>
      <div class="agents wfs">${wfs.map(w => wfCard(w, setup, holdings)).join("")}</div>`, { id: "wf-h", meta: `${wfs.length} playbooks` }) : ""}
    <div class="agents" aria-label="Agents">${res.agents.map(a => `<div class="agent" data-agent="${esc(a.key)}">
      <h3>${esc(label(a.key))}</h3><p>${esc(a.description)}</p>
      <div class="line">${agentPill(a)}${a.external ? "" : `<span class="muted">${every(a.interval_min)}</span>`}</div>${!setup && a.message ? `<div class="line muted">${esc(a.message)}</div>` : ""}
      ${a.key === "hustle" ? `<form id="me-form" class="rb-ask" autocomplete="off"><label class="fld wide"><span>About you: skills, hours a week, what you sell</span><textarea class="f" name="text" maxlength="600" rows="3" data-fk="me">${esc(res.profile)}</textarea></label>
        <button type="submit" class="btn text">Save</button></form>` : ""}
      ${a.external ? "" : `<button type="button" class="btn" data-run="${esc(a.key)}" data-fk="run:${esc(a.key)}" ${setup ? 'disabled title="Sign in to Claude first"' : ""}>Run now</button>`}</div>`).join("")}</div>
    ${tabs("res-tabs", [{ key: "", label: "All", count: res.notes.length }, ...res.agents.map(a => ({ key: a.key, label: label(a.key), count: res.notes.filter(n => n.agent === a.key).length })), { key: "workflows", label: "Workflows", count: res.notes.filter(n => n.agent === "workflows").length }, { key: "trades", label: "Trade log", count: res.notes.filter(n => n.tags.includes("trade")).length }, { key: "pinned", label: "Pinned", count: res.notes.filter(n => n.pinned).length }], f, "Filter notes")}
    <section class="sec notes" aria-label="Notes">${notes.length ? notes.map(n => `<article class="note" data-key="note:${n.id}">
        <h3><span class="t">${esc(n.title)}</span>
          <button type="button" class="icon-btn" data-pin="${n.id}" data-on="${n.pinned}" data-fk="pin:${n.id}" aria-pressed="${!!n.pinned}" aria-label="${n.pinned ? "Unpin note" : "Pin note"}"><span aria-hidden="true">${n.pinned ? "★" : "☆"}</span></button></h3>
        <div class="meta"><span>${esc(label(n.agent))}</span><span class="num">${esc(n.created_at.slice(0, 16).replace("T", " "))}</span>${n.tags.map(t => `<span class="pill">${esc(t)}</span>`).join("")}</div>
        <div class="body md">${md(n.body)}</div></article>`).join("")
        : `<div class="empty">${f === "pinned" ? "No notes pinned. Pin a note to keep it at the top." : f === "trades" ? "No trades logged yet. Each trade the Robinhood desk makes is recorded here with its reasoning." : "No notes yet. Run an agent or wait for its next scheduled run."}</div>`}
      <p class="disclaimer">Research only, not financial advice. Agents never place trades.</p></section>
    ${onward("research")}`;
  root.querySelectorAll("#res-tabs [data-tab]").forEach(b => b.addEventListener("click", () => { state.researchFilter = b.dataset.tab; render(); }));
  root.querySelectorAll("form[data-wf]").forEach(fm => fm.addEventListener("submit", async e => {
    e.preventDefault();
    const b = fm.querySelector("button"), pill = fm.querySelector(".pill");
    b.disabled = true; b.textContent = "Starting";
    const err = await runWorkflow(fm.dataset.wf, fm.subject?.value);
    if (err) { pill.className = "pill neg"; pill.textContent = err; b.disabled = false; b.textContent = "Run"; return; }
    state.researchFilter = "workflows"; render();
  }));
  if (wfs.some(w => w.status === "running")) pollWorkflows();
  $("#me-form").addEventListener("submit", async e => {
    e.preventDefault();
    const b = e.target.querySelector("button");
    try { await post("/api/research/profile", { text: e.target.text.value }); b.textContent = "Saved"; } catch (err) { b.textContent = err.message; }
  });
  root.querySelectorAll("[data-run]").forEach(b => b.addEventListener("click", async () => {
    b.disabled = true; b.textContent = "Running";
    const pill = b.closest(".agent").querySelector(".pill"); pill.className = "pill warn"; pill.textContent = "Running, about 2 minutes";
    try { await api(`/api/research/${b.dataset.run}/run`, { method: "POST" }); } catch (e) { pill.className = "pill neg"; pill.textContent = "Couldn't start"; b.disabled = false; b.textContent = "Run now"; return; }
    setTimeout(render, 4000);
  }));
  root.querySelectorAll("[data-pin]").forEach(b => b.addEventListener("click", async () => {
    b.setAttribute("aria-pressed", String(b.dataset.on !== "true"));
    await api(`/api/research/notes/${b.dataset.pin}/pin?pinned=${b.dataset.on !== "true"}`, { method: "POST" }).catch(() => {});
    render();
  }));
};

// VII. Research, AI vs SPY: each pick against the same dollars in SPY from the same moment
const lead = v => Math.abs(v) < 0.005 ? "level with SPY" : `<span class="num ${dir(v)}">${money(Math.abs(v))}</span> ${v > 0 ? "ahead of" : "behind"} SPY`;
const monthDay = d => new Date(d + "T12:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
const PICK_STATUS = { open: "Held", trimmed: "Partly sold", sold: "Sold", pending: "Fills at the next open", "no price": "No price found" };

views.scoreboard = async (root) => {
  const res = await api("/api/picks");
  const f = state.sbKind || (res.real.picks.length ? "real" : "paper"), b = res[f], now = b.history.at(-1);
  const gap = now ? now.ai - now.spy : 0;
  root.innerHTML = `
    ${vhead("scoreboard", { finding: now ? `The AI's ${f === "real" ? "real-money" : "paper"} picks are ${lead(gap)}.` : "",
      sub: now ? `${b.history.length} trading day${b.history.length === 1 ? "" : "s"} so far.${b.history.length < 252 ? " Under a year, luck decides most of this." : ""}` : "Every AI pick, against the same dollars in SPY from the same moment." })}
    ${researchTabs("scoreboard")}
    ${tabs("sb-kind", [{ key: "real", label: "Real money", count: res.real.picks.length }, { key: "paper", label: "On paper", count: res.paper.picks.length }], f, "Which picks")}
    ${res.error ? blockError("prices", res.error) : ""}
    ${now ? `<div class="figures" aria-label="Score">
      <div class="fig"><div class="fig-l">AI picks</div><div class="fig-v num ${dir(now.ai)}">${smoney(now.ai)}</div><div class="fig-d">gain, dividends included</div></div>
      <div class="fig"><div class="fig-l">Same dollars in SPY</div><div class="fig-v num ${dir(now.spy)}">${smoney(now.spy)}</div><div class="fig-d">bought and sold at the same times</div></div>
      <div class="fig"><div class="fig-l">Picks ahead of SPY</div><div class="fig-v num">${b.ahead}<span class="muted"> of ${b.scored}</span></div><div class="fig-d">by at least 0.1%</div></div></div>
    ${b.history.length > 1 ? section("Gain over time", '<div id="sb-chart"></div><div id="sb-legend"></div>', { id: "sb-c", cls: "wide", meta: `Since ${esc(b.history[0].date)}` }) : ""}` : ""}
    ${b.picks.length ? section("Every pick", `<div class="table-wrap"><table class="rt verdicts"><thead><tr><th>Stock</th><th class="n">Bought at</th><th class="n">Amount</th><th class="n">Pick</th><th class="n">SPY</th><th class="n">Lead</th><th>Why</th></tr></thead><tbody>
      ${b.picks.map(p => `<tr><td><button type="button" class="btn text" data-sym="${esc(p.symbol)}">${esc(p.symbol)}</button><div class="muted">${esc(PICK_STATUS[p.status])}</div></td>
        ${p.gain == null ? `<td class="n">${dash}</td>`.repeat(5) : `<td class="n num">${price(p.price)}<div class="muted">${monthDay(p.day)}</div></td><td class="n num">${money(p.dollars)}</td>
        <td class="n num ${dir(p.gain)}">${spct(p.gain_pct)}</td><td class="n num ${dir(p.spy_gain)}">${spct(p.spy_pct)}</td><td class="n num ${dir(p.gain - p.spy_gain)}">${smoney(p.gain - p.spy_gain)}</td>`}
        <td class="why">${md(p.reason || "No reason was recorded.")}${p.sold_reason ? `<div class="muted">Sold: ${esc(p.sold_reason)}</div>` : ""}</td></tr>`).join("")}</tbody></table></div>`, { id: "sb-p", cls: "wide", meta: "Newest first. Picks can't be edited or removed" })
      : `<div class="empty">${f === "paper" ? "No paper picks yet. Ask Claude for a stock pick, or turn on the Investing agent, and each one is logged here." : "No real trades by the AI logged yet."}</div>`}
    <p class="disclaimer">${f === "paper" ? "Each paper pick is $100, bought at the first market open after it is logged." : "Only trades the AI placed; what you bought yourself and idle cash are left out."} Research, not advice.</p>
    ${onward("scoreboard")}`;
  const box = $("#sb-chart", root);
  if (box) {
    const h = b.history, all = h.flatMap(d => [d.ai, d.spy]);
    const lg = Charts.line(box, { labels: h.map(d => monthDay(d.date)), series: [{ name: "AI picks", values: h.map(d => d.ai) }, { name: "Same dollars in SPY", values: h.map(d => d.spy), colour: "var(--smoke)", dash: true }], format: v => smoney(v), tickFormat: v => money(v, 0), height: 260, endLabel: true, min: Math.min(0, ...all), xAt: narrow.matches ? [0, h.length - 1] : fiveDates(h.length) });
    if (lg.legend) $("#sb-legend", root).appendChild(lg.legend);
  }
  root.querySelectorAll("#sb-kind [data-tab]").forEach(t => t.addEventListener("click", () => { state.sbKind = t.dataset.tab; render(); }));
};

// Accounts: outside the journey
views.accounts = async (root) => {
  const c = await api("/api/connect");
  const linked = ["robinhood", "schwab", "plaid", "csv"].filter(k => c[k].state === "connected").length + (c.robinhood_mcp.as_of ? 1 : 0);
  const rm = c.robinhood_mcp;
  const status = st => st === "connected" ? '<span class="pill pos">Connected</span>' : st === "idle" ? '<span class="pill">Not connected</span>' : st === "keys" ? '<span class="pill warn">Keys saved</span>' : '<span class="pill warn">In progress</span>';
  const card = (key, name, desc, st, detail) => `
    <section class="conn" aria-labelledby="c-${key}">
      <div class="conn-head"><h2 id="c-${key}">${name}</h2>${status(st)}</div><p>${desc}</p>
      ${detail ? `<div class="conn-detail">${detail}</div>` : ""}
      <div class="conn-actions">${st === "idle" ? `<button type="button" class="btn primary" data-open="${key}" data-fk="open:${key}">Connect</button>`
        : `<button type="button" class="btn" data-open="${key}" data-fk="open:${key}">Manage</button><button type="button" class="btn text danger" data-disconnect="${key}">Disconnect</button>`}</div>
    </section>`;
  root.innerHTML = `
    ${vhead("accounts", { finding: linked ? `${linked} of 5 connections linked.` : "No accounts linked yet. Start with your broker.",
      sub: `Read-only: nothing here can place trades or move money. Credentials stay in your ${esc(c.vault)} on this computer and go only to the institution they belong to.` })}
    <div class="conns">
      ${card("robinhood", "Robinhood", "Stocks, ETFs, crypto and cash", c.robinhood.state, c.robinhood.account ? `Signed in as <span class="num">${esc(c.robinhood.account)}</span>` : "")}
      <section class="conn" aria-labelledby="c-rhmcp">
        <div class="conn-head"><h2 id="c-rhmcp">Robinhood through Claude</h2>${rm.running ? '<span class="pill warn">Syncing</span>' : rm.as_of ? '<span class="pill pos">Connected</span>' : '<span class="pill">Not synced</span>'}</div>
        <p>Every Robinhood account, read through Claude's Robinhood connector. Refreshes every 4 hours while Ferminal is open.</p>
        <div class="conn-detail">${rm.as_of ? `<span class="num">${rm.accounts}</span> account${rm.accounts === 1 ? "" : "s"}, as of <span class="num">${esc(new Date(rm.as_of).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }))}</span>` : rm.can_sync ? "Not synced yet." : "Needs Claude Code on this PC."}${rm.error ? `<br>Last sync failed: ${esc(rm.error)}` : ""}</div>
        <div class="conn-actions">${rm.can_sync ? `<button type="button" class="btn${rm.as_of ? "" : " primary"}" data-rhsync ${rm.running ? "disabled" : ""}>${rm.running ? "Syncing" : "Sync now"}</button>` : ""}</div>
      </section>
      ${card("schwab", "Charles Schwab", "Brokerage, IRA and 401(k) positions", c.schwab.state, c.schwab.state === "connected" ? "Schwab asks for a fresh login every 7 days. Use Manage to renew." : "")}
      ${card("plaid", "Banks and credit cards", "Chase, Ally, Amex and others through Plaid", c.plaid.state === "keys" ? "keys" : c.plaid.state, c.plaid.banks.length ? c.plaid.banks.map(b => `<span class="pill">${esc(b.institution)}</span>`).join("") : c.plaid.state === "keys" ? "Keys saved. Link your first bank." : "")}
      ${card("csv", "Upload a statement", "A CSV export from any bank, no sign-up needed", c.csv.state, c.csv.files.map(f => `<span class="pill">${esc(f.institution)}, ${esc(f.account)}</span>`).join(""))}
    </div>
    <a class="onward" href="#nexus" data-view="nexus"><span class="on-n">I</span><span class="on-t">Back to the journey</span><span class="on-l">Where your money stands</span></a>`;
  root.querySelectorAll("[data-open]").forEach(b => b.addEventListener("click", () => openConnect(b.dataset.open, b)));
  root.querySelector("[data-rhsync]")?.addEventListener("click", async e => {
    e.target.disabled = true; e.target.textContent = "Syncing";
    await post("/api/robinhood/sync", {}).catch(() => {});
    const wait = async () => { const s = await api("/api/robinhood/sync").catch(() => ({})); if (s.running) return setTimeout(wait, 3000); accountsChanged(); render(); };
    setTimeout(wait, 3000);
  });
  root.querySelectorAll("[data-disconnect]").forEach(b => b.addEventListener("click", async () => {
    b.disabled = true; b.textContent = "Disconnecting"; await del(`/api/connect/${b.dataset.disconnect}`).catch(() => {}); accountsChanged(); render();
  }));
};

function accountsChanged() { state.summary = null; feedWorld(false); }

const field = (name, label, type = "text", extra = "") => `<label class="fld"><span>${label}</span><input class="f" name="${name}" type="${type}" ${extra} autocomplete="off" spellcheck="false"></label>`;
const msg = (text, kind = "") => `<div class="conn-msg ${kind}" role="status">${text}</div>`;
const busy = text => msg(`<span class="busy-dot" aria-hidden="true"></span>${text}`);
const drawer = (title, html, trigger) => openDrawer(`<h2>${title}</h2>`, html, trigger);

async function openConnect(key, trigger) {
  const c = await api("/api/connect");
  ({ robinhood: connectRobinhood, schwab: connectSchwab, plaid: connectPlaid, csv: connectCsv })[key](c, trigger);
}

function connectRobinhood(c, trigger) {
  const st = c.robinhood;
  drawer("Connect Robinhood", `
    <ol class="steps"><li class="on">Sign in</li><li>Verify</li><li>Done</li></ol>
    ${st.state === "connected" ? msg(`Connected as ${esc(st.account)}. Sign in again below to switch accounts.`, "ok") : ""}
    <form id="rh-form" class="stack">
      ${field("username", "Robinhood email", "email", "required")}
      ${field("password", "Password", "password", "required")}
      ${field("mfa_code", "Authenticator code, only if you use an authenticator app", "text", 'inputmode="numeric" maxlength="8"')}
      <div><button class="btn primary">Sign in to Robinhood</button></div>
    </form>
    <div id="rh-status"></div>
    <p class="disclaimer">Robinhood has no official API for personal apps, so this uses the open-source robin_stocks library to read your positions and balances. Your login is kept in your ${esc(c.vault)} and used only to talk to Robinhood.</p>`, trigger);
  const poll = async () => {
    const s = await api("/api/connect/robinhood");
    const box = $("#rh-status"); if (!box) return;
    const steps = $$(".steps li");
    if (s.state === "working") { box.innerHTML = busy(esc(s.message)); setTimeout(poll, 1500); }
    else if (s.state === "need_code") {
      steps[1].classList.add("on");
      $("#rh-form").classList.add("hidden");
      box.innerHTML = `${msg(esc(s.prompt))}<form id="rh-code" class="stack">${field("code", "Verification code", "text", 'inputmode="numeric" required autofocus')}<div><button class="btn primary">Verify</button></div></form>`;
      $("#rh-code").addEventListener("submit", async e => { e.preventDefault(); await post("/api/connect/robinhood/code", { code: e.target.code.value }); poll(); });
    } else if (s.state === "connected") {
      steps.forEach(l => l.classList.add("on"));
      $("#rh-form").classList.add("hidden");
      box.innerHTML = msg(`Robinhood is connected (${esc(s.account)}). Your holdings are coming in now.`, "ok");
      accountsChanged(); if (state.view === "accounts") render();
    } else if (s.state === "error") { $("#rh-form").classList.remove("hidden"); box.innerHTML = msg(esc(s.message), "err"); }
  };
  $("#rh-form").addEventListener("submit", async e => {
    e.preventDefault(); const f = e.target;
    $("#rh-status").innerHTML = busy("Starting");
    await post("/api/connect/robinhood", { username: f.username.value, password: f.password.value, mfa_code: f.mfa_code.value });
    f.password.value = ""; poll();
  });
}

function connectSchwab(c, trigger) {
  const st = c.schwab;
  drawer("Connect Charles Schwab", `
    <ol class="steps"><li class="on">Developer app</li><li>Log in</li><li>Paste link</li></ol>
    ${st.state === "connected" ? msg("Connected. Run these steps again any time to renew the weekly login.", "ok") : ""}
    <div class="step-box"><b>1. Create your free Schwab app, one time, about 5 minutes</b>
      <p>Schwab only lets personal tools in through its official developer program.</p>
      <ul><li>Sign up at <a class="link" href="https://developer.schwab.com" target="_blank" rel="noopener">developer.schwab.com</a> with your normal Schwab login</li>
      <li>Create an app for Accounts and Trading Production</li>
      <li>Set the callback URL to <span class="code-in">${esc(st.callback)}</span></li>
      <li>Wait until the app's status reads Ready For Use (Schwab can take a few days to approve it)</li></ul></div>
    <form id="sw-begin" class="stack step-box"><b>2. Enter your app's keys and log in</b>
      ${field("app_key", st.has_keys ? "App key (saved, leave blank to keep)" : "App key", "text", st.has_keys ? "" : "required")}
      ${field("app_secret", st.has_keys ? "Secret (saved, leave blank to keep)" : "Secret", "password", st.has_keys ? "" : "required")}
      ${field("callback", "Callback URL", "text", `value="${esc(st.callback)}"`)}
      <div><button class="btn primary">Open Schwab login</button></div></form>
    <form id="sw-finish" class="stack step-box hidden"><b>3. Paste the address you landed on</b>
      <p>After you approve access, Schwab sends your browser to <span class="code-in">${esc(st.callback)}</span>. That page shows an error, which is expected. Copy the full address from the address bar and paste it here.</p>
      ${field("received_url", "Address from your browser", "text", 'required placeholder="https://127.0.0.1:8182/?code=..."')}
      <div><button class="btn primary">Finish connecting</button></div></form>
    <div id="sw-status"></div>`, trigger);
  $("#sw-begin").addEventListener("submit", async e => {
    e.preventDefault(); const f = e.target;
    try {
      const r = await post("/api/connect/schwab/begin", { app_key: f.app_key.value, app_secret: f.app_secret.value, callback: f.callback.value });
      window.open(r.authorization_url, "_blank", "noopener");
      $$(".steps li")[1].classList.add("on");
      $("#sw-finish").classList.remove("hidden");
      $("#sw-status").innerHTML = msg(`A Schwab login tab opened. If it didn't, <a class="link" target="_blank" rel="noopener" href="${esc(r.authorization_url)}">open it here</a>.`);
    } catch (err) { $("#sw-status").innerHTML = msg(esc(err.message), "err"); }
  });
  $("#sw-finish").addEventListener("submit", async e => {
    e.preventDefault();
    $("#sw-status").innerHTML = busy("Finishing");
    try {
      await post("/api/connect/schwab/finish", { received_url: e.target.received_url.value });
      $$(".steps li").forEach(l => l.classList.add("on"));
      $("#sw-status").innerHTML = msg("Schwab is connected. Your positions are coming in now.", "ok");
      accountsChanged(); if (state.view === "accounts") render();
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

function connectPlaid(c, trigger) {
  const st = c.plaid, keys = st.state !== "idle";
  drawer("Connect banks and credit cards", `
    <ol class="steps"><li class="on">Plaid keys</li><li class="${keys ? "on" : ""}">Link banks</li></ol>
    <form id="pl-keys" class="stack step-box ${keys ? "hidden" : ""}"><b>1. Get free Plaid keys, one time</b>
      <p>Plaid reads bank accounts on behalf of apps like this one. Sign up at <a class="link" href="https://dashboard.plaid.com/signup" target="_blank" rel="noopener">dashboard.plaid.com</a>, then copy the client ID and secret from Developers, Keys. Use Sandbox to try it with test banks, and request Production access for your real ones.</p>
      ${field("client_id", "Client ID", "text", "required")}
      ${field("secret", "Secret", "password", "required")}
      <label class="fld"><span>Environment</span><select class="f" name="env"><option value="sandbox">Sandbox (test banks)</option><option value="production">Production (real banks)</option></select></label>
      <div><button class="btn primary">Save keys</button></div></form>
    <div class="step-box ${keys ? "" : "hidden"}" id="pl-link"><b>2. Link your banks <span class="pill">${esc(st.env)}</span></b>
      <p>Each bank opens in Plaid's own window. Your bank password goes to Plaid and your bank, never to this app.</p>
      <div class="list" id="pl-banks">${st.banks.map(b => `<div class="li"><span>${esc(b.institution)}</span><button type="button" class="btn text danger" data-rm="${esc(b.item_id)}">Remove</button></div>`).join("") || '<div class="empty">No banks linked yet.</div>'}</div>
      <div class="conn-actions"><button type="button" class="btn primary" id="pl-open">Link a bank</button><button type="button" class="btn text" id="pl-rekey">Change keys</button></div>
      ${st.env === "sandbox" ? '<p class="disclaimer">Sandbox test login: user_good / pass_good</p>' : ""}</div>
    <div id="pl-status"></div>`, trigger);
  $("#pl-keys").addEventListener("submit", async e => {
    e.preventDefault(); const f = e.target;
    $("#pl-status").innerHTML = busy("Checking keys with Plaid");
    try { await post("/api/connect/plaid/keys", { client_id: f.client_id.value, secret: f.secret.value, env: f.env.value }); openConnect("plaid"); render(); }
    catch (err) { $("#pl-status").innerHTML = msg(esc(err.message), "err"); }
  });
  $("#pl-rekey")?.addEventListener("click", () => { $("#pl-keys").classList.remove("hidden"); });
  $$("[data-rm]").forEach(b => b.addEventListener("click", async () => { await del(`/api/connect/plaid/bank/${encodeURIComponent(b.dataset.rm)}`); accountsChanged(); openConnect("plaid"); render(); }));
  $("#pl-open")?.addEventListener("click", async () => {
    $("#pl-status").innerHTML = busy("Opening Plaid");
    try {
      await loadPlaidScript();
      const { link_token } = await post("/api/connect/plaid/link-token");
      const handler = window.Plaid.create({
        token: link_token,
        onSuccess: async (public_token, meta) => {
          $("#pl-status").innerHTML = busy("Saving");
          await post("/api/connect/plaid/exchange", { public_token, institution: meta?.institution?.name || "Bank" });
          accountsChanged(); openConnect("plaid"); render();
        },
        onExit: err => { $("#pl-status").innerHTML = err ? msg(esc(err.display_message || err.error_message || "Plaid closed"), "err") : ""; },
      });
      handler.open(); $("#pl-status").innerHTML = "";
    } catch (err) { $("#pl-status").innerHTML = msg(esc(err.message), "err"); }
  });
}

function connectCsv(c, trigger) {
  drawer("Upload a bank statement", `
    <form id="csv-form" class="stack step-box"><b>Add a CSV export</b>
      <p>In your bank's website, download transactions as CSV. Columns are detected automatically (date, description, amount or debit and credit, optional balance). Upload a newer file any time to refresh it.</p>
      ${field("institution", "Bank", "text", 'required placeholder="Chase"')}
      ${field("account", "Account name", "text", 'required placeholder="Checking"')}
      <label class="fld"><span>Type</span><select class="f" name="kind">${["checking", "savings", "credit", "brokerage", "retirement", "loan"].map(k => `<option>${k}</option>`).join("")}</select></label>
      <label class="fld"><span>CSV file</span><input class="f" name="file" type="file" accept=".csv,text/csv" required></label>
      <div><button class="btn primary">Upload</button></div></form>
    <div id="csv-status"></div>
    <div class="step-box"><b>Uploaded</b><div class="list">${c.csv.files.map(f => `<div class="li"><span>${esc(f.institution)}, ${esc(f.account)}</span><button type="button" class="btn text danger" data-rmcsv="${esc(f.name)}">Remove</button></div>`).join("") || '<div class="empty">Nothing uploaded yet.</div>'}</div></div>`, trigger);
  $("#csv-form").addEventListener("submit", async e => {
    e.preventDefault();
    try { await api("/api/connect/csv", { method: "POST", body: new FormData(e.target) }); accountsChanged(); openConnect("csv"); render(); }
    catch (err) { $("#csv-status").innerHTML = msg(esc(err.message), "err"); }
  });
  $$("[data-rmcsv]").forEach(b => b.addEventListener("click", async () => { await del(`/api/connect/csv/${encodeURIComponent(b.dataset.rmcsv)}`); accountsChanged(); openConnect("csv"); render(); }));
}

// ---------- updates from the project's GitHub branch ----------
async function checkUpdate() {
  const u = await api("/api/update").catch(() => null), btn = $("#update-btn");
  if (!u || !u.supported || !u.behind) { if (btn.dataset.mode !== "restart") btn.classList.add("hidden"); return; }
  btn.textContent = `Update ready, ${u.behind} new change${u.behind > 1 ? "s" : ""}`;
  btn.title = u.changes.join("\n");
  btn.classList.remove("hidden");
}
$("#update-btn").addEventListener("click", async () => {
  const btn = $("#update-btn");
  if (btn.dataset.mode === "restart") { if (window.pywebview?.api?.restart_app) { btn.textContent = "Restarting"; window.pywebview.api.restart_app(); } else btn.textContent = "Close and reopen Ferminal to finish"; return; }
  btn.disabled = true; btn.textContent = "Updating. Ferminal restarts in a moment";
  try {
    await post("/api/update");
    if (window.pywebview?.api?.restart_app) { btn.textContent = "Restarting"; window.pywebview.api.restart_app(); }
    else { btn.textContent = "Updated. Restart Ferminal to finish"; }
  } catch (err) { btn.disabled = false; btn.textContent = "Update failed. Try again"; btn.title = err.message; }
});

// which code is running, so it's easy to confirm an update took
async function showVersion() {
  const v = await api("/api/version").catch(() => null);
  if (!v) return;
  $("#refresh").title = `Refresh every source. Running version ${v.running}`;
  if (v.stale) { const btn = $("#update-btn"); btn.dataset.mode = "restart"; btn.disabled = false; btn.textContent = "Restart to finish the update"; btn.classList.remove("hidden"); }
}

// ---------- the living world ----------
const seen = new Set();
const drawerClosed = () => $("#drawer").classList.contains("hidden");
const panelScroll = () => Object.fromEntries($$(".workspace .panel-b").map(el => [el.id, el.scrollTop]));
let lastCheck = null;

async function feedWorld(firstLoad) {
  // each source is optional: a slow feed shouldn't keep the rest from showing
  const o = (p, empty) => p.catch(() => empty);
  const [s, newsItems, res] = await Promise.all([o(summary(!firstLoad), null), o(api("/api/news?limit=40"), []), o(api("/api/research?limit=60"), { notes: [] })]);
  const mv = s ? await o(moves(), { moves: [] }) : { moves: [] };
  lastCheck = new Date();
  if (!s) return;
  // the cosmos feels the day: gains warm and brighten it, drawdowns dim it
  Cosmos.setMood(pctClamp(s.day_change_pct));
  const ids = [...mv.moves.map(m => "mv:" + m.id + ":" + Math.round(m.amount)), ...newsItems.map(n => "n:" + (n.link || n.title)), ...res.notes.map(n => "r:" + n.id)];
  const fresh = ids.filter(id => !seen.has(id));
  ids.forEach(id => seen.add(id));
  if (firstLoad) setTimeout(() => Cosmos.pulse(0.7), 500);
  else if (fresh.length) Cosmos.pulse(Math.min(1, 0.4 + fresh.length * 0.1));
  if (!firstLoad && state.view === "nexus" && drawerClosed()) {   // a quiet redraw: focus, and each panel's scroll, stay where they are
    const keep = panelScroll();
    await render();
    $$(".workspace .panel-b").forEach(el => { el.scrollTop = keep[el.id] || 0; });
  }
}

function pickItem(it) {
  if (!it || !it.action) return;
  if (it.action.quote) openQuote(it.action.quote);
  else if (it.action.link) window.open(it.action.link, "_blank", "noopener");
  else if (it.action.view) { if (it.action.agent) state.researchFilter = it.action.agent; go(it.action.view); }
}

// ---------- rendering: build offscreen, swap in, keep identity, focus and scroll ----------
let renderSeq = 0;
const LIVE = document.getElementById("view");

const numOf = t => parseFloat(String(t).replace(MINUS, "-").replace(/[^0-9.\-]/g, "")) || 0;
function snapshot(root) {
  const rects = new Map(), live = new Map();
  $$("[data-key]", root).forEach(el => rects.set(el.dataset.key, el.getBoundingClientRect().top));
  $$("[data-live]", root).forEach(el => live.set(el.dataset.live, el.textContent));
  return { rects, live, fk: document.activeElement?.dataset?.fk || null, scroll: root.scrollTop };
}
// rows that stay slide to their new place; rows that arrive fade in
function flipFrom(prev, root) {
  $$("[data-key]", root).forEach(el => {
    const was = prev.get(el.dataset.key);
    if (was == null) { el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: "cubic-bezier(.16,1,.3,1)" }); return; }
    const dy = was - el.getBoundingClientRect().top;
    if (Math.abs(dy) > 1) el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 200, easing: "cubic-bezier(.16,1,.3,1)" });
  });
}
const skeleton = view => `${vhead(view, { sub: '<span class="sk"></span>' })}<div class="figures">${'<div class="fig"><div class="fig-l"><span class="sk"></span></div><div class="fig-v"><span class="sk v"></span></div></div>'.repeat(4)}</div>`;

// the cut: between chapters the screen clears to the world, the chapter's numeral and name hold for a beat
// while the camera travels, then the page arrives. Data loads during the card, so it costs no time.
const CUT_MS = 820;
function showCut(card) {
  const el = $("#cut");
  if (!card || reducedMotion) return Promise.resolve();
  el.innerHTML = `<span class="cut-n">${card.n}</span><span class="cut-t">${esc(card.name)}</span>${card.line ? `<span class="cut-l">${esc(card.line)}</span>` : ""}`;
  el.classList.remove("go"); void el.offsetWidth; el.classList.add("go");
  return new Promise(r => setTimeout(r, CUT_MS));
}

// unread alerts from the Robinhood desk: a small count beside Research in the reel
function alertBadge(n) {
  const a = $('.reel a[data-view="research"]'); if (!a) return;
  let b = $(".alert-n", a);
  if (!n) { b?.remove(); return; }
  if (!b) { b = document.createElement("span"); b.className = "alert-n"; a.append(b); }
  b.textContent = n; b.setAttribute("aria-label", `${n} unread alerts`);
}

async function render(transition, cut) {
  const real = LIVE, seq = ++renderSeq, view = state.view;
  const wasEmpty = !real.childElementCount, quiet = !transition && !wasEmpty;
  const before = quiet ? snapshot(real) : null;
  if (transition && !reducedMotion) { real.classList.remove("entering"); real.classList.add("leaving"); }
  const card = showCut(cut);
  // each render builds offscreen in its own stage of the same size; a newer render discards older stages
  $$("main.stage").forEach(x => x.remove());
  const stage = document.createElement("main");
  stage.className = "stage canvas"; stage.style.width = real.clientWidth + "px"; stage.style.height = real.clientHeight + "px";
  stage.setAttribute("aria-hidden", "true"); real.parentNode.prepend(stage);
  const loading = setTimeout(() => {
    if (seq !== renderSeq || view === "nexus" || quiet) return; // quiet refreshes keep the old values on screen
    real.classList.remove("leaving"); real.classList.remove("nexus-view");
    real.innerHTML = skeleton(view);
  }, cut && !reducedMotion ? CUT_MS + 200 : 280);
  let failedErr = null;
  try { await views[view](stage); state.lastGood[view] = new Date(); } catch (e) { if (seq === renderSeq) console.error(e); failedErr = e; }
  await card;
  clearTimeout(loading);
  stage.remove();
  if (seq !== renderSeq) return; // the person already moved on
  real.classList.remove("leaving");
  real.classList.toggle("nexus-view", view === "nexus");
  if (failedErr) real.innerHTML = `${vhead(view)}${blockError(TITLES[view].toLowerCase(), failedErr)}`;
  else real.replaceChildren(...stage.childNodes);
  wire(real);
  if (view !== "research") api("/api/alerts").then(r => alertBadge(r.unread)).catch(() => {});
  if (quiet) {
    real.scrollTop = before.scroll;
    if (!reducedMotion) {
      flipFrom(before.rects, real);
      $$("[data-live]", real).forEach(el => { const was = before.live.get(el.dataset.live); if (was != null && was !== el.textContent) el.classList.add(numOf(el.textContent) >= numOf(was) ? "tick-up" : "tick-down"); });
    }
    if (before.fk) $(`[data-fk="${CSS.escape(before.fk)}"]`, real)?.focus({ preventScroll: true });
    placeFilaments(real, true);
  } else {
    real.scrollTop = 0;
    if (transition && !reducedMotion) { real.classList.remove("entering"); void real.offsetWidth; real.classList.add("entering"); }
    placeFilaments(real, false);
  }
}

function wire(v) {
  v.querySelectorAll("[data-sym]").forEach(r => {
    r.addEventListener("click", () => openQuote(r.dataset.sym, r));
    if (r.tagName === "TR") r.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openQuote(r.dataset.sym, r); } });
  });
  v.querySelectorAll("[data-retry]").forEach(b => b.addEventListener("click", () => { state.summary = null; render(); }));
}

addEventListener("resize", () => { placeBead(); placeFilaments(document, false); });
document.fonts?.ready.then(() => { placeBead(); placeFilaments(document, false); });

// a phone gets the short placeholder; the example fits only on wider screens
const narrow = matchMedia("(max-width: 720px)");
const placeholder = () => { $("#cmd-input").placeholder = narrow.matches ? "Ticker or question" : "A ticker, or ask “what if I had bought…”"; };
narrow.addEventListener("change", placeholder); placeholder();

(function boot() {
  Cosmos.init($("#cosmos"));
  tickClock(); setInterval(tickClock, 15_000);
  const h = location.hash.slice(1); state.view = views[ALIAS[h] || h] ? (ALIAS[h] || h) : "nexus";
  // the opening: the name holds on a title card while the camera descends and the first data loads
  state.booting = true;
  const first = state.view;
  state.view = "";
  go(first);
  window.addEventListener("hashchange", () => { const v = location.hash.slice(1); if ((ALIAS[v] || v) !== state.view) go(v); });
  feedWorld(true);
  setInterval(() => feedWorld(false), 90_000);
  setInterval(() => { if (["holdings", "markets"].includes(state.view) && $("#drawer").classList.contains("hidden")) render(); }, 120_000);
  // housekeeping waits until the screen is up
  setTimeout(() => { checkUpdate(); showVersion(); }, 4000);
  setInterval(checkUpdate, 6 * 3600 * 1000); setInterval(showVersion, 10 * 60 * 1000);
})();
