// Trading Feeds: streaming prices, alerts and the earnings / economic calendar.
// Loaded after app.js and reuses its helpers ($, api, post, del, esc, pct, cls, views, go, COMMANDS).
const Feeds = (() => {
  const S = {
    rows: new Map(), seq: 0, source: "starting", es: null, connected: false,
    filter: "all", holdings: new Set(), watch: new Set(), unseen: 0, lastTick: 0,
  };
  const SOURCE_LABEL = {
    finnhub: ["LIVE", "Finnhub trade stream", "open"],
    yfinance: ["DELAYED", "Yahoo 1-minute bars, polled", "warn"],
    demo: ["DEMO", "Simulated ticks (no data feed reachable)", "closed"],
    starting: ["…", "Starting feed", "closed"],
  };
  const fmt = v => v == null ? "—" : Number(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: v < 10 ? 4 : 2 });
  const visible = () => state.view === "feeds" && document.getElementById("feeds-board");

  // ---------- event stream (runs on every screen so alerts always pop) ----------
  function connect() {
    if (S.es) S.es.close();
    S.es = new EventSource(`/api/feeds/stream?since=${S.seq}`);
    S.es.addEventListener("hello", e => { S.connected = true; S.source = JSON.parse(e.data).source; paintStatus(); });
    S.es.addEventListener("ticks", e => {
      const d = JSON.parse(e.data);
      S.seq = d.seq; S.source = d.source; S.lastTick = Date.now();
      for (const r of d.rows) applyTick(r);
      paintStatus();
    });
    S.es.addEventListener("alert", e => onAlert(JSON.parse(e.data)));
    S.es.onerror = () => { S.connected = false; paintStatus(); };  // EventSource reconnects by itself
  }

  function applyTick(t) {
    const row = S.rows.get(t.symbol) || { symbol: t.symbol, spark: [] };
    const dir = row.price == null ? 0 : Math.sign(t.price - row.price);
    Object.assign(row, t);
    row.spark.push(t.price); if (row.spark.length > 120) row.spark.shift();
    S.rows.set(t.symbol, row);
    if (!visible()) return;
    const tr = document.querySelector(`#feeds-board tr[data-row="${CSS.escape(t.symbol)}"]`);
    if (!tr) { if (passes(row)) paintBoard(); return; }
    tr.querySelector(".px").textContent = fmt(t.price);
    const ch = tr.querySelector(".ch"); ch.textContent = pct(t.change_pct); ch.className = `r num ch ${cls(t.change_pct)}`;
    tr.querySelector(".age").textContent = "now";
    drawSpark(tr.querySelector("canvas"), row.spark, row.change_pct);
    if (dir) { tr.classList.remove("flash-up", "flash-down"); void tr.offsetWidth; tr.classList.add(dir > 0 ? "flash-up" : "flash-down"); }
  }

  // ---------- alerts ----------
  function onAlert(a) {
    S.unseen += 1; paintBadge();
    toast(a);
    if (window.Notification && Notification.permission === "granted" && document.hidden) {
      new Notification(`Fermin alert: ${a.symbol}`, { body: a.message, tag: `fa-${a.id}` });
    }
    if (state.view === "feeds") loadAlerts();
  }

  function toast(a) {
    let box = document.getElementById("feed-toasts");
    if (!box) { box = document.createElement("div"); box.id = "feed-toasts"; document.body.appendChild(box); }
    const el = document.createElement("div");
    el.className = `feed-toast ${cls(a.change_pct)}`;
    el.innerHTML = `<b class="sym">${esc(a.symbol)}</b><span>${esc(a.message)}</span>`;
    el.addEventListener("click", () => { el.remove(); openQuote(a.symbol); });
    box.prepend(el);
    setTimeout(() => el.classList.add("out"), 7000);
    setTimeout(() => el.remove(), 7600);
    while (box.children.length > 4) box.lastChild.remove();
  }

  function paintBadge() {
    const a = document.querySelector('#rail a[data-view="feeds"]'); if (!a) return;
    let b = a.querySelector(".feed-badge");
    if (!S.unseen) { b?.remove(); return; }
    if (!b) { b = document.createElement("span"); b.className = "feed-badge"; a.appendChild(b); }
    b.textContent = S.unseen > 99 ? "99+" : S.unseen;
  }

  function paintStatus() {
    const el = document.getElementById("feeds-status"); if (!el) return;
    const [tag, text, tone] = SOURCE_LABEL[S.source] || SOURCE_LABEL.starting;
    const since = S.lastTick ? `last tick ${Math.max(0, Math.round((Date.now() - S.lastTick) / 1000))}s ago` : "waiting for ticks";
    el.innerHTML = `<span class="pill ${tone}">${S.connected ? tag : "RECONNECTING"}</span> <span class="dim small">${esc(text)} · ${since}</span>`;
  }

  // ---------- board ----------
  function passes(r) {
    if (S.filter === "watch") return S.watch.has(r.symbol);
    if (S.filter === "hold") return S.holdings.has(r.symbol);
    if (S.filter === "movers") return Math.abs(r.change_pct) >= 2;
    return true;
  }

  function paintBoard() {
    const tb = document.querySelector("#feeds-board tbody"); if (!tb) return;
    const rows = [...S.rows.values()].filter(passes).sort((a, b) =>
      S.filter === "movers" ? Math.abs(b.change_pct) - Math.abs(a.change_pct) : a.symbol.startsWith("^") - b.symbol.startsWith("^") || a.symbol.localeCompare(b.symbol));
    tb.innerHTML = rows.length ? rows.map(r => `
      <tr class="click" data-row="${esc(r.symbol)}">
        <td class="sym">${esc(r.symbol)}${S.holdings.has(r.symbol) ? ' <span class="tag">own</span>' : ""}</td>
        <td><canvas width="120" height="26"></canvas></td>
        <td class="r num px">${fmt(r.price)}</td>
        <td class="r num ch ${cls(r.change_pct)}">${pct(r.change_pct)}</td>
        <td class="r dim small age">${r.ts ? ago(r.ts * 1000) : ""}</td>
      </tr>`).join("") : `<tr><td colspan="5" class="empty">Nothing matches this filter yet.</td></tr>`;
    tb.querySelectorAll("tr[data-row]").forEach(tr => {
      const r = S.rows.get(tr.dataset.row);
      drawSpark(tr.querySelector("canvas"), r.spark, r.change_pct);
      tr.addEventListener("click", () => openQuote(r.symbol));
    });
  }

  function drawSpark(c, pts, chg) {
    if (!c || !pts || pts.length < 2) return;
    const g = c.getContext("2d"), w = c.width, h = c.height;
    const lo = Math.min(...pts), hi = Math.max(...pts), span = hi - lo || 1;
    g.clearRect(0, 0, w, h);
    g.beginPath();
    pts.forEach((p, i) => { const x = i / (pts.length - 1) * (w - 2) + 1, y = h - 2 - (p - lo) / span * (h - 4); i ? g.lineTo(x, y) : g.moveTo(x, y); });
    const css = getComputedStyle(document.documentElement);
    g.strokeStyle = css.getPropertyValue(chg >= 0 ? "--green" : "--red").trim() || (chg >= 0 ? "green" : "red"); g.lineWidth = 1.4; g.stroke();
  }

  // ---------- alerts panel ----------
  const KIND_LABEL = { move: "Day move ≥", above: "Price above", below: "Price below", spike: "Moves in 5 min ≥" };
  const ruleText = r => `${r.symbol === "*" ? "Any ticker" : r.symbol} · ${KIND_LABEL[r.kind]} ${["move", "spike"].includes(r.kind) ? r.value + "%" : fmt(r.value)}`;

  async function loadAlerts() {
    const [rules, hist] = await Promise.all([api("/api/feeds/rules"), api("/api/feeds/alerts?limit=40")]);
    const rl = document.getElementById("feeds-rules"), hl = document.getElementById("feeds-alerts");
    if (!rl || !hl) return;
    rl.innerHTML = rules.map(r => `
      <div class="rule ${r.enabled ? "" : "off"}">
        <label><input type="checkbox" data-rule="${r.id}" ${r.enabled ? "checked" : ""}> ${esc(ruleText(r))}</label>
        <button class="ghost small" data-del="${r.id}" title="Delete rule">✕</button>
      </div>`).join("") || '<div class="empty">No rules yet.</div>';
    rl.querySelectorAll("[data-rule]").forEach(cb => cb.addEventListener("change", async () => { await post(`/api/feeds/rules/${cb.dataset.rule}/enabled?enabled=${cb.checked}`); loadAlerts(); }));
    rl.querySelectorAll("[data-del]").forEach(b => b.addEventListener("click", async () => { await del(`/api/feeds/rules/${b.dataset.del}`); loadAlerts(); }));
    hl.innerHTML = hist.map(a => `
      <div class="alert-row ${a.seen ? "" : "new"}" data-fsym="${esc(a.symbol)}">
        <span class="num ${cls(a.change_pct)}">${pct(a.change_pct)}</span>
        <span>${esc(a.message)}</span>
        <span class="dim small">${ago(Date.parse(a.created_at))}</span>
      </div>`).join("") || '<div class="empty">No alerts have fired yet. They show up here and as pop-ups on any screen.</div>';
    hl.querySelectorAll("[data-fsym]").forEach(r => r.addEventListener("click", () => openQuote(r.dataset.fsym)));
    if (hist.some(a => !a.seen)) { await post("/api/feeds/alerts/seen"); }
    S.unseen = 0; paintBadge();
  }

  function wireRuleForm() {
    const f = document.getElementById("rule-form"); if (!f) return;
    const kind = f.querySelector("[name=kind]"), val = f.querySelector("[name=value]");
    kind.addEventListener("change", () => { val.placeholder = ["move", "spike"].includes(kind.value) ? "% e.g. 3" : "price"; });
    f.addEventListener("submit", async e => {
      e.preventDefault();
      const body = { symbol: f.symbol.value.trim().toUpperCase() || "*", kind: kind.value, value: parseFloat(val.value) };
      const msg = document.getElementById("rule-msg");
      try { await post("/api/feeds/rules", body); f.reset(); msg.textContent = ""; loadAlerts(); }
      catch (err) { msg.textContent = err.message; }
    });
  }

  // ---------- calendar ----------
  async function loadCalendar() {
    const el = document.getElementById("feeds-cal"); if (!el) return;
    const { earnings, economic } = await api("/api/feeds/calendar");
    const day = iso => new Date(iso.length <= 10 ? iso + "T12:00:00" : iso).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
    const time = iso => iso.length > 10 ? new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : "";
    const demo = rows => rows.some(r => r.source === "demo") ? ' <span class="tag">demo</span>' : "";
    let lastDay = "";
    const econ = economic.map(e => {
      const d = day(e.time), head = d !== lastDay ? `<tr class="cal-day"><td colspan="5">${esc(d)}</td></tr>` : ""; lastDay = d;
      const done = e.actual ? `<b class="${e.forecast && parseFloat(e.actual) >= parseFloat(e.forecast) ? "up" : ""}">${esc(e.actual)}</b>` : "";
      return `${head}<tr><td class="dim num">${esc(time(e.time))}</td><td><span class="impact ${esc(e.impact)}" title="${esc(e.impact)} impact"></span>${esc(e.title)}</td>
        <td class="r num">${done}</td><td class="r num dim">${esc(e.forecast)}</td><td class="r num dim">${esc(e.previous)}</td></tr>`;
    }).join("");
    lastDay = "";
    const earn = earnings.map(e => {
      const d = day(e.date), head = d !== lastDay ? `<tr class="cal-day"><td colspan="3">${esc(d)}</td></tr>` : ""; lastDay = d;
      return `${head}<tr class="click" data-fsym="${esc(e.symbol)}"><td class="sym">${esc(e.symbol)}${S.holdings.has(e.symbol) ? ' <span class="tag">own</span>' : ""}</td>
        <td class="dim small">${esc(e.when)}</td><td class="r num">${e.eps_estimate != null ? "EPS est " + Number(e.eps_estimate).toFixed(2) : ""}</td></tr>`;
    }).join("");
    el.innerHTML = `
      <div class="panel"><div class="panel-h">Economic calendar · US, this week${demo(economic)} <span class="dim small">actual / forecast / prior</span></div>
        <div class="cal-scroll"><table><tbody>${econ || '<tr><td class="empty">No releases this week.</td></tr>'}</tbody></table></div></div>
      <div class="panel"><div class="panel-h">Earnings · next 45 days${demo(earnings)} <span class="dim small">your holdings and watchlist</span></div>
        <div class="cal-scroll"><table><tbody>${earn || '<tr><td class="empty">No earnings for your tickers in the window.</td></tr>'}</tbody></table></div></div>`;
    el.querySelectorAll("[data-fsym]").forEach(r => r.addEventListener("click", () => openQuote(r.dataset.fsym)));
  }

  // ---------- view ----------
  async function view() {
    const [snap, sum] = await Promise.all([api("/api/feeds/snapshot"), summary().catch(() => null)]);
    S.source = snap.source; S.seq = Math.max(S.seq, snap.seq);
    for (const r of snap.rows) S.rows.set(r.symbol, { ...r, spark: r.spark || [] });
    S.holdings = new Set((sum?.top_holdings || []).map(h => h.symbol));
    S.watch = new Set((await api("/api/market/watchlist").catch(() => [])).map(q => q.symbol));
    const notify = window.Notification && Notification.permission !== "granted"
      ? '<button class="ghost" id="feeds-notify">Desktop alerts</button>' : "";
    $("#view").innerHTML = `${vhead("Trading Feeds", "live prices, alerts and the market calendar")}
      <div class="feeds-head"><div id="feeds-status"></div><div class="tools">${notify}</div></div>
      <div class="grid g-21">
        <div class="panel" id="feeds-board">
          <div class="panel-h">Live prices
            <div class="chips" style="margin:0">${[["all", "All"], ["watch", "Watchlist"], ["hold", "Holdings"], ["movers", "Movers ≥2%"]]
              .map(([k, l]) => `<button class="chip ${S.filter === k ? "on" : ""}" data-filter="${k}">${l}</button>`).join("")}</div></div>
          <table><thead><tr><th>Symbol</th><th>Last 2 min</th><th class="r">Last</th><th class="r">Day</th><th class="r">Tick</th></tr></thead><tbody></tbody></table>
        </div>
        <div class="panel">
          <div class="panel-h">Alerts</div>
          <div id="feeds-alerts" class="alerts-list"></div>
          <div class="panel-h" style="margin-top:14px">Rules</div>
          <div id="feeds-rules"></div>
          <form id="rule-form" class="rule-form" autocomplete="off">
            <input class="f" name="symbol" placeholder="Ticker or *" maxlength="15">
            <select class="f" name="kind">${Object.entries(KIND_LABEL).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select>
            <input class="f" name="value" type="number" step="any" min="0" placeholder="% e.g. 3" required>
            <button class="btn">Add</button>
          </form>
          <div id="rule-msg" class="down small"></div>
        </div>
      </div>
      <div class="grid g-2" id="feeds-cal" style="margin-top:14px"><div class="panel"><div class="empty">Loading calendar…</div></div></div>`;
    document.querySelectorAll("[data-filter]").forEach(b => b.addEventListener("click", () => {
      S.filter = b.dataset.filter;
      document.querySelectorAll("[data-filter]").forEach(x => x.classList.toggle("on", x === b));
      paintBoard();
    }));
    $("#feeds-notify")?.addEventListener("click", async () => { await Notification.requestPermission(); $("#feeds-notify")?.remove(); });
    paintStatus(); paintBoard(); wireRuleForm();
    await Promise.all([loadAlerts(), loadCalendar().catch(e => { $("#feeds-cal").innerHTML = `<div class="panel empty">Calendar unavailable: ${esc(e.message)}</div>`; })]);
  }

  function init() {
    views.feeds = view;
    if (!VIEW_ORDER.includes("feeds")) VIEW_ORDER.push("feeds");
    TITLES.feeds = "Trading Feeds";
    Object.assign(COMMANDS, { FEED: "feeds", FEEDS: "feeds", LIVE: "feeds", ALERT: "feeds", ALERTS: "feeds", CAL: "feeds", EARN: "feeds", ECO: "feeds" });
    document.addEventListener("keydown", e => {
      if (e.key === "0" && !["INPUT", "SELECT", "TEXTAREA"].includes(e.target.tagName)) go("feeds");
    });
    setInterval(paintStatus, 5000);
    connect();
    // app.js boots (and rewrites the hash) before this file loads, so read the address the page opened with
    const opened = (performance.getEntriesByType("navigation")[0]?.name || "").split("#")[1];
    if ((opened === "feeds" || location.hash === "#feeds") && state.view !== "feeds") go("feeds");
    api("/api/feeds/alerts?unseen=true&limit=100").then(a => { S.unseen = a.length; paintBadge(); }).catch(() => {});
  }
  return { init, state: S };
})();
Feeds.init();
