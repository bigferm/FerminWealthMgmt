// Forecast screen + the per-symbol forecast section of the quote drawer.
// Loaded before app.js; uses app.js globals ($, api, usd, esc, vhead, state, summary ...) only at call time.
// Also exposes window.FC: small SVG helpers (bandChart, gauge) that plays.js reuses.
const FC = (() => {
  const NS = "http://www.w3.org/2000/svg";
  const svgEl = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const BLUE = "#8cc8ff", AMBER = "#ffd27a", GREEN = "#2bd486", RED = "#ff5468";

  const compact = v => {
    const a = Math.abs(v), s = v < 0 ? "-" : "";
    if (a >= 1e9) return `${s}$${(a / 1e9).toFixed(2)}B`;
    if (a >= 1e7) return `${s}$${(a / 1e6).toFixed(0)}M`;
    if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(2)}M`;
    if (a >= 1e4) return `${s}$${(a / 1e3).toFixed(0)}k`;
    if (a >= 1e3) return `${s}$${(a / 1e3).toFixed(1)}k`;
    return `${s}$${a.toFixed(0)}`;
  };
  const niceStep = x => { const p = Math.pow(10, Math.floor(Math.log10(x))), f = x / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; };
  const store = {
    get(k, d) { try { return { ...d, ...JSON.parse(localStorage.getItem(k) || "{}") }; } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} },
  };

  // ---- fan / band chart: nested bands, median line, optional baseline + history; hover and arrow keys ----
  // rows: [{t, label, <keys>}]; o: {mid, bands:[{lo,hi,a}], base, history:[{t,v}], tip(row)->html, aria, height, yFormat, animate}
  function bandChart(box, rows, o = {}) {
    box.classList.add("fx-chart");
    const state = { rows, o, idx: null };
    box._chart = state;
    const draw = () => {
      const { rows, o } = state;
      box.innerHTML = "";
      if (!rows.length) { box.innerHTML = '<div class="empty">No data</div>'; return; }
      const w = Math.max(box.clientWidth, 260), h = o.height || 260, pad = { l: 8, r: 58, t: 14, b: 26 };
      const mid = o.mid || "p50", yFmt = o.yFormat || compact;
      const hist = o.history || [];
      const vals = [];
      rows.forEach(r => { (o.bands || []).forEach(b => vals.push(r[b.lo], r[b.hi])); vals.push(r[mid]); if (o.base) vals.push(r[o.base]); });
      hist.forEach(p => vals.push(p.v));
      const clean = vals.filter(Number.isFinite);
      let lo = Math.min(...clean), hi = Math.max(...clean);
      if (hi === lo) { hi += 1; lo -= 1; }
      const step = niceStep((hi - lo) / 4), y0 = Math.floor(lo / step) * step, y1 = Math.ceil(hi / step) * step;
      const t0 = hist.length ? hist[0].t : rows[0].t, t1 = rows[rows.length - 1].t;
      const x = t => pad.l + ((t - t0) / (t1 - t0 || 1)) * (w - pad.l - pad.r);
      const y = v => pad.t + (1 - (v - y0) / (y1 - y0 || 1)) * (h - pad.t - pad.b);
      const svg = svgEl("svg", { width: w, height: h, viewBox: `0 0 ${w} ${h}`, role: "img", tabindex: 0, "aria-label": o.aria || "Forecast chart. Use the left and right arrow keys to read values." });
      for (let v = y0; v <= y1 + step / 2; v += step) {
        svg.append(svgEl("line", { x1: pad.l, x2: w - pad.r, y1: y(v), y2: y(v), stroke: "rgba(140,190,255,.10)", "stroke-dasharray": "2 5" }));
        const t = svgEl("text", { x: w - pad.r + 6, y: y(v) + 3 }); t.textContent = yFmt(v); svg.append(t);
      }
      const reveal = svgEl("g", { class: o.animate && !reduced ? "fx-wipe" : "" });
      const poly = (b, r = rows) => `M${r.map(p => `${x(p.t).toFixed(1)},${y(p[b.hi]).toFixed(1)}`).join("L")}L${[...r].reverse().map(p => `${x(p.t).toFixed(1)},${y(p[b.lo]).toFixed(1)}`).join("L")}Z`;
      (o.bands || []).forEach(b => reveal.append(svgEl("path", { d: poly(b), fill: o.color || BLUE, "fill-opacity": b.a })));
      if (o.base) reveal.append(svgEl("path", { d: `M${rows.map(p => `${x(p.t).toFixed(1)},${y(p[o.base]).toFixed(1)}`).join("L")}`, fill: "none", stroke: "#9aa8b8", "stroke-width": 1.2, "stroke-dasharray": "4 4" }));
      reveal.append(svgEl("path", { d: `M${rows.map(p => `${x(p.t).toFixed(1)},${y(p[mid]).toFixed(1)}`).join("L")}`, fill: "none", stroke: AMBER, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
      svg.append(reveal);
      if (hist.length) {
        svg.append(svgEl("path", { d: `M${hist.map(p => `${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join("L")}`, fill: "none", stroke: "#d8dee6", "stroke-width": 1.6, "stroke-linejoin": "round" }));
        svg.append(svgEl("line", { x1: x(rows[0].t), x2: x(rows[0].t), y1: pad.t, y2: h - pad.b, stroke: "rgba(216,222,230,.35)", "stroke-dasharray": "2 3" }));
        const nt = svgEl("text", { x: x(rows[0].t) + 4, y: pad.t + 8 }); nt.textContent = "today"; svg.append(nt);
      }
      // sparse x labels
      const n = w < 480 ? 3 : 6, picks = new Set();
      for (let i = 0; i < n; i++) picks.add(Math.round((i / (n - 1)) * (rows.length - 1)));
      [...picks].forEach((i, k, arr) => {
        const t = svgEl("text", { x: x(rows[i].t), y: h - 6, "text-anchor": k === 0 ? "start" : k === arr.length - 1 ? "end" : "middle" });
        t.textContent = rows[i].label; svg.append(t);
      });
      // hover / keyboard layer
      const cross = svgEl("line", { y1: pad.t, y2: h - pad.b, stroke: "rgba(216,222,230,.55)", visibility: "hidden" });
      const dot = svgEl("circle", { r: 4, fill: AMBER, stroke: "#07090c", "stroke-width": 2, visibility: "hidden" });
      svg.append(cross, dot);
      const tip = document.createElement("div"); tip.className = "fx-tip hidden";
      box.append(svg, tip);
      const show = i => {
        i = Math.max(0, Math.min(rows.length - 1, i)); state.idx = i;
        const r = rows[i], xi = x(r.t);
        cross.setAttribute("x1", xi); cross.setAttribute("x2", xi); dot.setAttribute("cx", xi); dot.setAttribute("cy", y(r[mid]));
        cross.setAttribute("visibility", "visible"); dot.setAttribute("visibility", "visible");
        tip.innerHTML = o.tip ? o.tip(r) : `<b>${esc(r.label)}</b> ${yFmt(r[mid])}`;
        tip.classList.remove("hidden");
        const tw = tip.offsetWidth; tip.style.left = Math.max(4, Math.min(w - tw - 4, xi - tw / 2)) + "px";
      };
      const hide = () => { state.idx = null; [cross, dot].forEach(n => n.setAttribute("visibility", "hidden")); tip.classList.add("hidden"); };
      svg.addEventListener("mousemove", e => {
        const rect = svg.getBoundingClientRect(), t = t0 + ((e.clientX - rect.left - pad.l) / (w - pad.l - pad.r)) * (t1 - t0);
        let best = 0; rows.forEach((r, i) => { if (Math.abs(r.t - t) < Math.abs(rows[best].t - t)) best = i; });
        show(best);
      });
      svg.addEventListener("mouseleave", () => { if (document.activeElement !== svg) hide(); });
      svg.addEventListener("focus", () => show(state.idx ?? rows.length - 1));
      svg.addEventListener("blur", hide);
      svg.addEventListener("keydown", e => {
        const d = { ArrowLeft: -1, ArrowRight: 1, Home: -1e9, End: 1e9 }[e.key];
        if (d) { e.preventDefault(); e.stopPropagation(); show((state.idx ?? rows.length - 1) + d); }
      });
      if (state.idx != null && document.activeElement === svg) show(state.idx);
    };
    state.draw = draw;
    draw();
    if (!box._ro && window.ResizeObserver) {
      let lw = box.clientWidth;
      box._ro = new ResizeObserver(() => { if (Math.abs(box.clientWidth - lw) > 2) { lw = box.clientWidth; box._chart.draw(); } });
      box._ro.observe(box);
    }
  }

  // ---- ring gauge 0-100 ----
  function gauge(box, value, { label = "", size = 148, color } = {}) {
    const r = size / 2 - 10, cx = size / 2, cy = size / 2, a0 = 135, sweep = 270;
    const pt = a => { const t = (a * Math.PI) / 180; return [cx + r * Math.cos(t), cy + r * Math.sin(t)]; };
    const arc = (from, to) => { const [x1, y1] = pt(from), [x2, y2] = pt(to); return `M${x1.toFixed(2)},${y1.toFixed(2)}A${r},${r} 0 ${to - from > 180 ? 1 : 0} 1 ${x2.toFixed(2)},${y2.toFixed(2)}`; };
    const v = Math.max(0, Math.min(100, value)), c = color || (v >= 75 ? GREEN : v >= 50 ? AMBER : RED);
    box.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${esc(label)} ${Math.round(v)} out of 100">
      <path d="${arc(a0, a0 + sweep)}" fill="none" stroke="rgba(140,190,255,.14)" stroke-width="9" stroke-linecap="round"/>
      ${v > 0 ? `<path class="fx-arc" d="${arc(a0, a0 + sweep * (v / 100) + 0.01)}" fill="none" stroke="${c}" stroke-width="9" stroke-linecap="round" style="filter:drop-shadow(0 0 6px ${c}88)"/>` : ""}
      <text x="${cx}" y="${cy + 6}" text-anchor="middle" class="fx-gnum">${Math.round(v)}</text>
      <text x="${cx}" y="${cy + 26}" text-anchor="middle" class="fx-glab">${esc(label)}</text></svg>`;
  }

  // ---- panel loading helper with Retry ----
  async function load(box, fetcher, drawer, soft) {
    const seq = box._seq = (box._seq || 0) + 1;
    if (soft && box.firstElementChild && !box.querySelector(".fx-load,.fx-err")) box.classList.add("busy");
    else box.innerHTML = '<div class="fx-load"><span class="spin"></span>Loading…</div>';
    try {
      const data = await fetcher();
      if (seq !== box._seq) return;
      box.classList.remove("busy");
      box.innerHTML = "";
      drawer(box, data);
      box._did = true;
    } catch (e) {
      if (seq !== box._seq) return;
      console.error(e);
      box.classList.remove("busy");
      box.innerHTML = `<div class="fx-err" role="alert"><span class="down">Couldn't load this.</span> <span class="dim">${esc(e.message)}.</span> <button class="ghost small" type="button">Retry</button></div>`;
      box.querySelector("button").addEventListener("click", () => load(box, fetcher, drawer, false));
    }
  }

  const NOTE = "Scenarios built from historical volatility and stated assumptions. Not a prediction or a guarantee.";
  const disc = d => `<p class="fx-disc">${esc(d || NOTE)}</p>`;
  return { svgEl, bandChart, gauge, load, compact, store, disc, NOTE, reduced, BLUE, AMBER, GREEN, RED };
})();

// ---------------------------------------------------------------------------------------------
(() => {
  const KEY = "fermin.forecast";
  const F = FC.store.get(KEY, { years: 20, monthly: 500, real: false, target: 0, goalYears: 20 });
  const save = () => FC.store.set(KEY, F);
  const INFL = 0.025;
  const thisYear = new Date().getFullYear();
  const mmmYY = d => new Date(d + "T00:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const niceTarget = v => { const x = Math.max(v, 10000) * 4, p = Math.pow(10, Math.floor(Math.log10(x)) - 1); return Math.round(x / p) * p; };
  const signed = v => (v >= 0 ? "+" : "-") + usd(Math.abs(v));

  function view() {
    return async () => {
      const s = await summary();
      const v = $("#view");
      if (!s.accounts.length) { v.innerHTML = `${vhead("Forecast", "where your money could go")}${emptyAccounts("a forecast")}`; return; }
      if (!F.target) F.target = niceTarget(s.assets || s.net_worth);
      v.innerHTML = `
        ${vhead("Forecast", "where your money could go, shown as a range and never as a promise")}
        <div class="panel fx-controls" role="group" aria-label="Forecast settings">
          <div class="fx-ctl"><span class="fx-lab" id="fx-hz-l">Horizon</span>
            <div class="seg" id="fx-hz" role="group" aria-labelledby="fx-hz-l">${[1, 5, 10, 20].map(y => `<button type="button" data-y="${y}" class="${y === F.years ? "on" : ""}" aria-pressed="${y === F.years}">${y}y</button>`).join("")}</div></div>
          <div class="fx-ctl fx-grow"><label class="fx-lab" for="fx-mo">Add each month</label>
            <div class="fx-slide"><input id="fx-mo" type="range" min="0" max="10000" step="50" value="${F.monthly}"><output id="fx-mo-o" class="num" for="fx-mo">${usd(F.monthly)}</output></div></div>
          <div class="fx-ctl"><span class="fx-lab" id="fx-inf-l">Inflation</span>
            <button type="button" id="fx-inf" class="fx-switch ${F.real ? "on" : ""}" role="switch" aria-checked="${F.real}" aria-labelledby="fx-inf-l"><i></i><span>Today's dollars</span></button></div>
        </div>
        <div class="grid g-21" style="margin-top:14px">
          <div class="panel"><div class="panel-h">Portfolio outlook <span class="dim small" id="fx-src"></span></div><div id="fx-fan"></div></div>
          <div class="panel"><div class="panel-h">Will you hit your goal?</div><div id="fx-goal"></div></div>
        </div>
        <div class="panel" style="margin-top:14px"><div class="panel-h">Stress tests <span class="dim small">what a bad year would do to what you hold today</span></div><div id="fx-stress"></div></div>
        <div class="panel" style="margin-top:14px"><div class="panel-h">Risk <span class="dim small" id="fx-risk-src"></span></div><div id="fx-risk"></div></div>
        <div class="grid g-2" style="margin-top:14px">
          <div class="panel"><div class="panel-h">Cash, next 90 days</div><div id="fx-cash"></div></div>
          <div class="panel"><div class="panel-h">Net worth trajectory</div><div id="fx-nw"></div></div>
        </div>
        <p class="fx-disc fx-foot">${esc(FC.NOTE)} Past volatility does not repeat on schedule.</p>`;
      const el = id => $("#" + id, v);
      const boxes = { fan: el("fx-fan"), goal: el("fx-goal"), stress: el("fx-stress"), risk: el("fx-risk"), cash: el("fx-cash"), nw: el("fx-nw") };
      const scenP = api("/api/forecast/scenarios"); scenP.catch(() => {});
      const srcEl = el("fx-src"), riskSrc = el("fx-risk-src"), hz = el("fx-hz"), mo = el("fx-mo"), moOut = el("fx-mo-o");
      const infl = () => (F.real ? INFL : 0);
      const run = {
        fan: soft => FC.load(boxes.fan, () => api(`/api/forecast/portfolio?years=${F.years}&monthly_contribution=${F.monthly}&inflation=${infl()}&paths=1000`), (b, d) => drawFan(b, d, srcEl), soft),
        goal: soft => FC.load(boxes.goal, () => api(`/api/forecast/goal?target=${F.target}&years=${F.goalYears}&monthly=${F.monthly}&inflation=${F.real ? INFL : 0}`), drawGoal, soft),
        stress: () => FC.load(boxes.stress, () => api("/api/forecast/scenarios"), drawStress),
        risk: () => FC.load(boxes.risk, async () => ({ risk: await api("/api/forecast/risk"), value: (await scenP.catch(() => null))?.portfolio_value || 0 }), (b, d) => drawRisk(b, d, riskSrc)),
        cash: () => FC.load(boxes.cash, () => api("/api/forecast/cashflow?days=90"), drawCash),
        nw: soft => FC.load(boxes.nw, () => api(`/api/forecast/networth?years=${Math.max(5, F.years)}&monthly_contribution=${F.monthly}`), drawNw, soft),
      };
      // the initial render waits for everything, so the screen change settles once; later control changes update in place
      boxes.stress.innerHTML = ""; await Promise.all(Object.values(run).map(f => f(false)));

      let timer;
      const later = () => { clearTimeout(timer); timer = setTimeout(() => { run.fan(true); run.goal(true); run.nw(true); }, 240); };
      hz.addEventListener("click", e => {
        const b = e.target.closest("button"); if (!b) return;
        F.years = +b.dataset.y; save();
        hz.querySelectorAll("button").forEach(x => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); });
        run.fan(true); run.nw(true);
      });
      mo.addEventListener("input", e => { F.monthly = +e.target.value; moOut.textContent = usd(F.monthly); save(); later(); });
      el("fx-inf").addEventListener("click", e => {
        F.real = !F.real; save(); e.currentTarget.classList.toggle("on", F.real); e.currentTarget.setAttribute("aria-checked", F.real);
        run.fan(true); run.goal(true); run.nw(true);
      });
      boxes.goal.addEventListener("goal-change", () => run.goal(true));
    };
  }

  // ---------- fan ----------
  function drawFan(box, d, srcEl) {
    const last = d.fan[d.fan.length - 1], hz = d.horizons.find(h => h.years === d.years) || d.horizons[d.horizons.length - 1];
    const rows = d.fan.map(r => ({ ...r, t: r.year, label: r.year === 0 ? "Now" : String(thisYear + r.year) }));
    srcEl.textContent = d.history_source === "demo" ? "demo price history" : "";
    box.innerHTML = `
      <div class="fx-kpis">
        <div><div class="label">Median in ${d.years}y${d.real_dollars ? ", today's $" : ""}</div><div class="fx-big num">${usd(last.p50)}</div></div>
        <div><div class="label">Likely range <span class="dim">(90%)</span></div><div class="fx-mid num">${FC.compact(last.p5)} to ${FC.compact(last.p95)}</div></div>
        <div><div class="label">You'd put in</div><div class="fx-mid num">${usd(last.contributed)}</div></div>
        ${hz ? `<div><div class="label">Chance of ending below that</div><div class="fx-mid num">${Math.round(hz.prob_loss * 100)}%</div></div>` : ""}
      </div>
      <div class="fx-legend"><span><i style="background:${FC.AMBER}"></i>Median</span><span><i class="b2"></i>Middle 50%</span><span><i class="b1"></i>Middle 90%</span><span><i class="dash"></i>Money put in</span></div>
      <div class="fx-plot" id="fx-fan-plot"></div>
      <table class="fx-hz"><caption class="sr">Outcomes by horizon</caption><thead><tr><th>In</th><th class="r">Weak (5%)</th><th class="r">Median</th><th class="r">Strong (95%)</th><th class="r">Chance of loss</th></tr></thead>
      <tbody>${d.horizons.map(h => `<tr><td class="num">${h.years}y</td><td class="r num">${usd(h.p5)}</td><td class="r num">${usd(h.p50)}</td><td class="r num">${usd(h.p95)}</td><td class="r num">${Math.round(h.prob_loss * 100)}%</td></tr>`).join("")}</tbody></table>
      ${FC.disc(d.disclaimer)}`;
    FC.bandChart(box.querySelector("#fx-fan-plot"), rows, {
      mid: "p50", base: "contributed", height: 270, animate: !box._did,
      bands: [{ lo: "p5", hi: "p95", a: 0.13 }, { lo: "p25", hi: "p75", a: 0.27 }],
      aria: `Fan chart of your portfolio over ${d.years} years. Median ends near ${usd(last.p50)}, with a likely range of ${usd(last.p5)} to ${usd(last.p95)}. Use arrow keys to step through years.`,
      tip: r => `<b>${r.year === 0 ? "Today" : `Year ${r.year} (${thisYear + r.year})`}</b>
        <div><i style="background:${FC.AMBER}"></i>Median <span class="num">${usd(r.p50)}</span></div>
        <div class="dim">Middle 50% <span class="num">${FC.compact(r.p25)} to ${FC.compact(r.p75)}</span></div>
        <div class="dim">Middle 90% <span class="num">${FC.compact(r.p5)} to ${FC.compact(r.p95)}</span></div>
        <div class="dim">Money put in <span class="num">${usd(r.contributed)}</span></div>`,
    });
  }

  // ---------- goal ----------
  function drawGoal(box, d) {
    const when = thisYear + Math.round(F.goalYears), pc = Math.round(d.probability * 100);
    const verdict = { "on track": ["On track", "up", "▲"], borderline: ["Borderline", "amber", "●"], behind: ["Behind", "down", "▼"] }[d.verdict] || ["", "", ""];
    const need = d.required_monthly_for_desired, pbc = d.probability_by_contribution || [];
    box.innerHTML = `
      <form class="fx-goalform" id="fx-gform">
        <label>Target <span class="fx-inp"><b>$</b><input class="f num" name="target" type="number" min="1000" step="any" value="${Math.round(F.target)}" inputmode="numeric"></span></label>
        <label>In <span class="fx-inp"><input class="f num" name="years" type="number" min="1" max="60" step="1" value="${F.goalYears}" inputmode="numeric"><b>years</b></span></label>
      </form>
      <div class="fx-goalp"><div class="fx-pnum num" aria-live="polite">${pc}<small>%</small></div>
        <div><span class="fx-chip ${verdict[1]}">${verdict[2]} ${verdict[0]}</span><div class="dim small" style="margin-top:6px">chance you reach <b class="num">${usd(d.target)}</b> by ${when}${d.real_dollars ? " in today's dollars" : ""}, adding <span class="num">${usd(d.monthly_contribution)}</span>/mo</div></div></div>
      <div class="fx-need">${need === 0 ? `<b class="up">Already likely</b> with no extra savings.`
        : `For ${Math.round(d.desired_probability * 100)}% confidence, add about <b class="num">${usd(need)}</b>/mo${d.extra_monthly_needed > 0 ? ` <span class="dim">(<span class="num">${usd(d.extra_monthly_needed)}</span> more than now)</span>` : ""}.`}</div>
      <div class="fx-final"><div class="label">Where you'd land</div>
        <div class="list-row"><span class="dim">Weak case (10%)</span><span class="num">${usd(d.final_value.p10)}</span></div>
        <div class="list-row"><span class="dim">Median</span><span class="num">${usd(d.final_value.p50)}</span></div>
        <div class="list-row"><span class="dim">Strong case (90%)</span><span class="num">${usd(d.final_value.p90)}</span></div></div>
      ${pbc.length ? `<div class="label" style="margin-top:12px">Chance by monthly amount</div><div class="fx-pbc" role="list">${pbc.map(p => `<div role="listitem" class="${Math.abs(p.monthly - F.monthly) < 1 ? "on" : ""}" title="${usd(p.monthly)}/mo gives ${Math.round(p.probability * 100)}%"><span class="num">${Math.round(p.probability * 100)}%</span><i style="height:${Math.max(3, p.probability * 56)}px"></i><b class="num">${FC.compact(p.monthly)}</b></div>`).join("")}</div>` : ""}`;
    const f = box.querySelector("#fx-gform"); let t;
    const apply = () => {
      const tg = +f.target.value, yr = +f.years.value;
      if (!(tg > 0) || !(yr >= 1)) return;
      if (tg === F.target && yr === F.goalYears) return;
      F.target = tg; F.goalYears = Math.min(60, yr); save(); box.dispatchEvent(new Event("goal-change"));
    };
    f.addEventListener("input", () => { clearTimeout(t); t = setTimeout(apply, 450); });
    f.addEventListener("change", () => { clearTimeout(t); apply(); });
    f.addEventListener("submit", e => { e.preventDefault(); clearTimeout(t); apply(); });
  }

  // ---------- stress ----------
  function drawStress(box, d) {
    const max = Math.max(...d.scenarios.map(s => Math.abs(s.change_pct)), 1);
    box.innerHTML = `<div class="fx-scn">${d.scenarios.map(s => {
      const gain = s.change >= 0, w = (Math.abs(s.change_pct) / max) * 50;
      return `<article class="fx-sc ${gain ? "gain" : "loss"}">
        <h3>${esc(s.label)}</h3><p class="dim small">${esc(s.description)}</p>
        <div class="fx-sc-n"><span class="num ${gain ? "up" : "down"}">${gain ? "▲" : "▼"} ${signed(s.change)}</span><span class="num ${gain ? "up" : "down"}">${pct(s.change_pct)}</span></div>
        <div class="fx-div" role="img" aria-label="${esc(s.label)}: ${pct(s.change_pct)}"><i style="${gain ? `left:50%;width:${w}%` : `right:50%;width:${w}%`}"></i></div>
        <div class="dim small">Portfolio would be <span class="num">${usd(s.new_value)}</span> (now <span class="num">${usd(d.portfolio_value)}</span>)</div>
        <div class="fx-hit"><div class="label">${gain ? "Biggest gainers" : "Hardest hit"}</div>${(s.worst_hit || []).slice(0, 3).map(w => `<div class="list-row"><span class="sym">${esc(w.symbol)}</span><span class="num dim">${w.shock_pct > 0 ? "+" : ""}${w.shock_pct.toFixed(0)}%</span><span class="num">${signed(w.change)}</span></div>`).join("")}</div></article>`;
    }).join("")}</div>`;
  }

  // ---------- risk ----------
  const volWords = v => v < 6 ? "very steady" : v < 12 ? "moderate, like a balanced fund" : v < 20 ? "about as bumpy as the stock market" : "very bumpy";
  const betaWords = b => b == null ? "Not enough S&P 500 history to measure." : b < 0.5 ? "Moves far less than the stock market." : b < 0.9 ? "Moves somewhat less than the stock market." : b <= 1.1 ? "Moves about as much as the stock market." : "Moves more than the stock market.";
  const divWords = s => s >= 80 ? "Well spread. No single holding dominates the result." : s >= 60 ? "Reasonably spread, with some concentration." : s >= 40 ? "Concentrated. A few holdings drive most of the result." : "Highly concentrated. One or two holdings decide your outcome.";
  function drawRisk(box, { risk: r, value }, srcEl) {
    if (r.empty) { box.innerHTML = '<div class="empty">Nothing to measure yet. Connect an account with holdings.</div>'; return; }
    srcEl.textContent = r.history_source === "demo" ? "demo price history, illustrative" : "";
    const swing = value ? ` About ${usd(value * r.volatility_pct / 100)} up or down in a typical year.` : "";
    box.innerHTML = `
      <div class="fx-risk">
        <div class="fx-rg"><div id="fx-div"></div><p class="fx-read">${esc(divWords(r.diversification_score))}</p>
          <p class="dim small">Behaves like <span class="num">${r.effective_positions.toFixed(1)}</span> equal-sized holdings across ${r.asset_classes.length} asset class${r.asset_classes.length > 1 ? "es" : ""}.</p></div>
        <div class="fx-rk">
          <div><div class="label">Volatility</div><div class="fx-mid num">${r.volatility_pct.toFixed(1)}%</div><p class="dim small">A year's typical swing is ${volWords(r.volatility_pct)}.${swing}</p></div>
          <div><div class="label">Beta</div><div class="fx-mid num">${r.beta == null ? "n/a" : r.beta.toFixed(2)}</div><p class="dim small">${esc(betaWords(r.beta))}</p></div>
          <div><div class="label">Bad-month loss (1 in 20)</div><div class="fx-mid num">${r.var95_1m_pct.toFixed(1)}%</div><p class="dim small">${value ? `Roughly <span class="num">${usd(value * r.var95_1m_pct / 100)}</span> or more` : "More"} in the worst 1 month out of 20.</p></div>
          <div><div class="label">Top 3 holdings</div><div class="fx-mid num">${r.top3_weight_pct.toFixed(0)}%</div><p class="dim small">of the portfolio${r.cash_pct ? `, with ${r.cash_pct.toFixed(0)}% in cash` : ""}.</p></div>
        </div>
        <div class="fx-rp"><div class="label">Largest positions</div>${r.positions.slice(0, 7).map(p => `<div class="fx-pos"><span class="sym">${esc(p.symbol)}</span><div class="bar"><i style="width:${Math.min(100, p.weight_pct * 2.2)}%"></i></div><span class="num">${p.weight_pct.toFixed(1)}%</span></div>`).join("")}</div>
      </div>
      ${r.warnings.length ? `<ul class="fx-warn">${r.warnings.map(w => `<li><span aria-hidden="true">⚠</span> ${esc(w)}</li>`).join("")}</ul>` : ""}`;
    FC.gauge(box.querySelector("#fx-div"), r.diversification_score, { label: "of 100" });
  }

  // ---------- cash ----------
  function drawCash(box, d) {
    if (d.empty) { box.innerHTML = '<div class="empty">Not enough transactions yet to project your cash. Connect a bank or upload a statement.</div>'; return; }
    const rows = d.daily.map((r, i) => ({ ...r, t: i + 1, label: mmmYY(r.date) }));
    rows.unshift({ date: d.today, balance: d.start_balance, low: d.start_balance, high: d.start_balance, t: 0, label: mmmYY(d.today) });
    box.innerHTML = `
      <div class="fx-kpis k3">
        <div><div class="label">Now</div><div class="fx-mid num">${usd(d.start_balance)}</div></div>
        <div><div class="label">End of month</div><div class="fx-mid num">${usd(d.end_of_month.balance)}</div></div>
        <div><div class="label">In ${d.days} days</div><div class="fx-mid num">${usd(d.end_of_horizon.balance)}</div></div>
      </div>
      <div class="fx-plot" id="fx-cash-plot"></div>
      <div class="dim small fx-cap">${d.monthly_net >= 0 ? `Saving about <b class="num up">${usd(d.monthly_net)}</b> a month (${usd(d.monthly_income)} in, ${usd(d.monthly_spend)} out).` : `Spending about <b class="num down">${usd(-d.monthly_net)}</b> more than comes in each month.`}
        ${d.runway_months != null ? ` Runway ${d.runway_months.toFixed(1)} months.` : d.runway_months_no_income != null ? ` Without income, cash would cover ${d.runway_months_no_income.toFixed(1)} months of spending.` : ""}</div>
      ${d.upcoming.length ? `<div class="label" style="margin-top:10px">Coming up</div>${d.upcoming.slice(0, 5).map(u => `<div class="list-row"><span><span class="num dim">${mmmYY(u.date)}</span> &nbsp;${esc(u.description)}</span><span class="num ${cls(u.amount)}">${signed(u.amount)}</span></div>`).join("")}` : ""}`;
    FC.bandChart(box.querySelector("#fx-cash-plot"), rows, {
      mid: "balance", height: 200, animate: !box._did, bands: [{ lo: "low", hi: "high", a: 0.22 }],
      aria: `Projected cash balance over ${d.days} days, from ${usd(d.start_balance)} to about ${usd(d.end_of_horizon.balance)}.`,
      tip: r => `<b>${esc(r.label)}</b><div><i style="background:${FC.AMBER}"></i>Balance <span class="num">${usd(r.balance)}</span></div><div class="dim">Range <span class="num">${FC.compact(r.low)} to ${FC.compact(r.high)}</span></div>`,
    });
  }

  // ---------- net worth ----------
  function drawNw(box, d) {
    const rows = d.projection.map(r => ({ ...r, t: Date.parse(r.date), label: new Date(r.date + "T00:00:00").toLocaleDateString(undefined, { month: "short", year: "numeric" }) }));
    const hist = d.history.map(h => ({ t: Date.parse(h.date), v: h.net_worth }));
    const last = d.projection[d.projection.length - 1];
    box.innerHTML = `
      <div class="fx-kpis k3">
        <div><div class="label">Today</div><div class="fx-mid num">${usd(d.start_value)}</div></div>
        <div><div class="label">Median in ${d.years}y</div><div class="fx-mid num">${usd(last.p50)}</div></div>
        <div><div class="label">Range (90%)</div><div class="fx-mid num">${FC.compact(last.p5)} to ${FC.compact(last.p95)}</div></div>
      </div>
      <div class="fx-plot" id="fx-nw-plot"></div>
      <div class="dim small fx-cap">${d.basis === "prior" ? "Too little history yet, so this uses a standard 5% drift and 8% volatility." : `Built from ${esc(d.basis)}.`} Adds ${usd(d.monthly_contribution)} a month.</div>`;
    FC.bandChart(box.querySelector("#fx-nw-plot"), rows, {
      mid: "p50", height: 210, animate: !box._did, history: hist,
      bands: [{ lo: "p5", hi: "p95", a: 0.13 }, { lo: "p25", hi: "p75", a: 0.27 }],
      aria: `Net worth history and projection. Median reaches ${usd(last.p50)} in ${d.years} years.`,
      tip: r => `<b>${esc(r.label)}</b><div><i style="background:${FC.AMBER}"></i>Median <span class="num">${usd(r.p50)}</span></div><div class="dim">Middle 90% <span class="num">${FC.compact(r.p5)} to ${FC.compact(r.p95)}</span></div>`,
    });
  }

  (window.EXTRA_VIEWS ||= {}).forecast = { title: "Forecast", fn: view() };

  // ---------- quote drawer: per-symbol forecast ----------
  const OUTLOOK = { Constructive: ["up", "▲"], "Mildly constructive": ["up", "▲"], Neutral: ["dim", "●"], "Mildly cautious": ["down", "▼"], Cautious: ["down", "▼"] };
  async function quote(sym, box) {
    box.innerHTML = '<div class="fx-load"><span class="spin"></span>Loading forecast…</div>';
    try {
      const d = await api(`/api/forecast/symbol/${encodeURIComponent(sym)}`);
      if (!d.available) { box.innerHTML = `<div class="dim small">No forecast for ${esc(sym)}: ${esc(d.reason || "not enough price history")}.</div>`; return; }
      const o = d.outlook, [oc, oi] = OUTLOOK[o.label] || ["dim", "●"], p = d.last_price;
      const rows = [{ t: 0, label: "Now", median: p, low_1s: p, high_1s: p, low_2s: p, high_2s: p }, ...d.cones.map(c => ({ ...c, t: c.days, label: c.days + "d" }))];
      const m = d.momentum || {}, mv = v => v == null ? "n/a" : `<span class="${cls(v)}">${pct(v)}</span>`;
      box.innerHTML = `
        <div class="fx-qhead"><span class="fx-chip ${oc}">${oi} ${esc(o.label)}</span><span class="dim small">confidence <b>${esc(o.confidence_level)}</b> (${Math.round(o.confidence * 100)}%)
          <span class="fx-conf" aria-hidden="true"><i style="width:${Math.round(o.confidence / 0.7 * 100)}%"></i></span></span></div>
        <p class="fx-read">${esc(o.summary)}</p>
        <div class="fx-plot" id="fx-q-plot"></div>
        <table class="fx-hz"><thead><tr><th>In</th><th class="r">Median</th><th class="r">Likely range</th><th class="r">Chance up</th></tr></thead><tbody>
        ${d.cones.map(c => `<tr><td class="num">${c.days}d</td><td class="r num">${c.median.toFixed(2)}</td><td class="r num">${c.low_1s.toFixed(2)} to ${c.high_1s.toFixed(2)}</td><td class="r num">${Math.round(c.prob_up * 100)}%</td></tr>`).join("")}</tbody></table>
        <div class="fx-qstats">
          <div><span class="dim">Trend</span><span>${esc(d.trend.direction)}, ${d.trend.vs_long_pct >= 0 ? "+" : ""}${d.trend.vs_long_pct.toFixed(1)}% vs ${d.trend.long_window}-day average</span></div>
          <div><span class="dim">Momentum</span><span class="num">1m ${mv(m.ret_1m_pct)} · 3m ${mv(m.ret_3m_pct)} · 6m ${mv(m.ret_6m_pct)}</span></div>
          <div><span class="dim">Volatility</span><span>${d.volatility.annual_pct.toFixed(0)}% a year, ${esc(d.volatility.regime)} lately</span></div>
          <div><span class="dim">Drawdown</span><span class="num">${d.current_drawdown_pct.toFixed(1)}% now, worst ${d.max_drawdown_pct.toFixed(1)}%</span></div>
        </div>
        <p class="fx-disc">${esc(o.caveat)} ${esc(d.disclaimer)}</p>`;
      FC.bandChart(box.querySelector("#fx-q-plot"), rows, {
        mid: "median", height: 190, animate: true, yFormat: v => "$" + v.toFixed(v >= 100 ? 0 : 2),
        bands: [{ lo: "low_2s", hi: "high_2s", a: 0.13 }, { lo: "low_1s", hi: "high_1s", a: 0.27 }],
        aria: `Price cone for ${sym} over 180 days. Median ${d.cones[2].median.toFixed(2)}.`,
        tip: r => `<b>${r.t ? `In ${r.t} days` : "Now"}</b><div><i style="background:${FC.AMBER}"></i>Median <span class="num">${r.median.toFixed(2)}</span></div>${r.t ? `<div class="dim">Likely <span class="num">${r.low_1s.toFixed(2)} to ${r.high_1s.toFixed(2)}</span></div><div class="dim">Wide <span class="num">${r.low_2s.toFixed(2)} to ${r.high_2s.toFixed(2)}</span></div>` : ""}`,
      });
    } catch (e) {
      box.innerHTML = `<div class="fx-err" role="alert"><span class="down">Couldn't load the forecast.</span> <span class="dim">${esc(e.message)}.</span> <button class="ghost small" type="button">Retry</button></div>`;
      box.querySelector("button").addEventListener("click", () => quote(sym, box));
    }
  }
  window.Forecast = { quote };

  // ---------- overview teaser: 10-year median ----------
  window.Forecast.teaser = async () => {
    const d = await api("/api/forecast/portfolio?years=10&paths=400&monthly_contribution=" + F.monthly);
    const last = d.fan[d.fan.length - 1];
    return { start: d.start_value, p50: last.p50, p5: last.p5, p95: last.p95, monthly: F.monthly };
  };
})();
