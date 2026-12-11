// Rebalance screen: target allocation editor, drift table, what-if builder and suggested trades.
// Educational only: nothing here places, routes or schedules a trade. Loaded before app.js; uses app.js globals at call time.
(() => {
  const put = (path, body) => api(path, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  const LABELS = { equity: "Stocks", etf: "Funds & ETFs", crypto: "Crypto", cash: "Cash", bond: "Bonds", option: "Options" };
  const DEFAULT_CLASSES = ["equity", "etf", "crypto", "cash"];
  const HUE = { equity: 1, etf: 3, crypto: 7, cash: 5, bond: 6, option: 4 };
  const col = k => Charts.PALETTE[(HUE[k] ?? 2) % 8];
  const lab = (k, d) => d?.classes?.find(c => c.key === k)?.label || LABELS[k] || k;
  const n1 = v => (v == null ? "n/a" : (+v).toFixed(1));
  const sgn1 = v => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(1)}`;
  const R = { drift: null, band: 5, edit: {}, wi: { type: "sell", unit: "dollars", symbol: "", amount: "", invSym: "" }, last: null, planView: "class", contribution: 0, holdings: [] };
  const sumOf = o => Object.values(o).reduce((a, v) => a + (Number.isFinite(+v) ? +v : 0), 0);

  // ---------- targets editor ----------
  function drawTargets(box, d, reload) {
    const keys = [...new Set([...DEFAULT_CLASSES, ...d.classes.map(c => c.key), ...Object.keys(d.targets.asset_class || {})])];
    R.edit = Object.fromEntries(keys.map(k => [k, d.targets.asset_class?.[k] ?? 0]));
    const now = k => d.classes.find(c => c.key === k)?.pct ?? 0;
    box.innerHTML = `<p class="dim small rb-help">Set the mix you want for your investable accounts (cash included, manual assets left out). The lines below must add up to 100%.</p>
      <div class="rb-rows">${keys.map(k => `<div class="rb-row" data-k="${esc(k)}">
        <label class="rb-lab" for="rb-n-${esc(k)}"><i style="background:${col(k)}" aria-hidden="true"></i>${esc(lab(k, d))}<span class="dim small">now ${n1(now(k))}%</span></label>
        <input type="range" min="0" max="100" step="0.5" value="${R.edit[k]}" data-s="${esc(k)}" aria-label="${esc(lab(k, d))} target, slider">
        <span class="rb-num"><input class="f num" id="rb-n-${esc(k)}" type="number" inputmode="decimal" min="0" max="100" step="0.5" value="${R.edit[k]}" data-n="${esc(k)}" aria-describedby="rb-sum"><span class="dim">%</span></span></div>`).join("")}</div>
      <div class="rb-sumbar" aria-hidden="true" id="rb-segs"></div>
      <div class="rb-sum" id="rb-sum" role="status"></div>
      <div class="rb-acts"><button class="btn" type="button" id="rb-save">Save targets</button>
        <button class="ghost small" type="button" id="rb-cur">Use my current mix</button><button class="ghost small" type="button" id="rb-scale">Scale to 100%</button><button class="ghost small" type="button" id="rb-clear">Clear targets</button></div>
      <div id="rb-tmsg"></div>`;
    const paint = () => {
      const t = sumOf(R.edit), ok = Math.abs(t - 100) <= 0.5, diff = +(100 - t).toFixed(1);
      $("#rb-segs", box).innerHTML = keys.map(k => `<i style="width:${Math.min(100, Math.max(0, R.edit[k]))}%;background:${col(k)}"></i>`).join("");
      const s = $("#rb-sum", box); s.className = `rb-sum ${ok ? "ok" : "bad"}`;
      s.innerHTML = `<span class="num">Total ${+t.toFixed(1)}%</span> ${ok ? '<span class="up"><span aria-hidden="true">✓</span> Adds up to 100%</span>' : `<span class="amber"><span aria-hidden="true">▲</span> ${diff > 0 ? `${diff}% short of 100%` : `${-diff}% over 100%`}</span>`}`;
      $("#rb-save", box).disabled = !ok && t !== 0;
      keys.forEach(k => { const i = $(`[data-n="${k}"]`, box); i.setAttribute("aria-invalid", ok || t === 0 ? "false" : "true"); });
    };
    box.oninput = e => {
      const k = e.target.dataset.s || e.target.dataset.n; if (!k) return;
      let v = e.target.value === "" ? 0 : +e.target.value; v = Math.max(0, Math.min(100, isFinite(v) ? v : 0));
      R.edit[k] = v;
      if (e.target.dataset.s) $(`[data-n="${k}"]`, box).value = v; else $(`[data-s="${k}"]`, box).value = v;
      paint();
    };
    const setAll = o => { keys.forEach(k => { R.edit[k] = o[k] ?? 0; $(`[data-n="${k}"]`, box).value = R.edit[k]; $(`[data-s="${k}"]`, box).value = R.edit[k]; }); paint(); };
    $("#rb-cur", box).addEventListener("click", () => {
      const r = Object.fromEntries(keys.map(k => [k, Math.round(now(k) * 2) / 2])); const diff = +(100 - sumOf(r)).toFixed(1);
      const big = keys.reduce((a, k) => (r[k] > r[a] ? k : a), keys[0]); r[big] = +(r[big] + diff).toFixed(1); setAll(r);
    });
    $("#rb-scale", box).addEventListener("click", () => { const t = sumOf(R.edit); if (!t) return; setAll(Object.fromEntries(keys.map(k => [k, Math.round(R.edit[k] / t * 200) / 2]))); const d2 = +(100 - sumOf(R.edit)).toFixed(1); if (d2) { const big = keys.reduce((a, k) => (R.edit[k] > R.edit[a] ? k : a), keys[0]); R.edit[big] = +(R.edit[big] + d2).toFixed(1); setAll(R.edit); } });
    $("#rb-clear", box).addEventListener("click", async e => { await save({}, e.currentTarget, "Targets cleared."); });
    $("#rb-save", box).addEventListener("click", async e => {
      const body = Object.fromEntries(keys.filter(k => R.edit[k] > 0).map(k => [k, +(+R.edit[k]).toFixed(2)]));
      await save(body, e.currentTarget, "Targets saved.");
    });
    async function save(body, btn, ok) {
      const old = btn.textContent; btn.disabled = true; btn.textContent = "Saving…"; $("#rb-tmsg", box).innerHTML = "";
      try { await put("/api/rebalance/targets", { asset_class: body }); toast(ok); announce(ok); await reload(); }
      catch (err) { $("#rb-tmsg", box).innerHTML = msg(esc(friendly(err)), "err"); btn.textContent = old; paint(); }
    }
    paint();
  }

  // ---------- drift table ----------
  const STATUS = { over: ["▲", "Over"], under: ["▼", "Under"], ok: ["●", "On target"] };
  function drawDrift(box, d, setBand) {
    const band = d.band_pts, max = Math.max(10, band * 2, ...d.classes.map(c => Math.abs(c.drift_pts || 0))) * 1.1;
    const seg = `<div class="seg" role="group" aria-label="Tolerance band">${[3, 5, 10].map(b => `<button type="button" data-band="${b}" class="${b === band ? "on" : ""}" aria-pressed="${b === band}">&plusmn;${b} pts</button>`).join("")}</div>`;
    if (!d.has_targets) {
      box.innerHTML = `<div class="rb-bandrow"><span class="dim small">Current mix</span></div>${emptyBlock("No targets yet", "Set a target on the left and the drift, in points and dollars, shows up here. Your current mix is shown below.", "")}
        <div class="rb-cur">${d.classes.map(c => `<div class="rb-cr"><span><i style="background:${col(c.key)}" aria-hidden="true"></i>${esc(c.label)}</span><div class="bar" aria-hidden="true"><i style="width:${c.pct}%;background:${col(c.key)}"></i></div><span class="num">${n1(c.pct)}%</span></div>`).join("")}</div>`;
      return;
    }
    const out = d.classes.filter(c => c.target_pct != null && Math.abs(c.drift_pts) > band);
    box.innerHTML = `<div class="rb-bandrow"><div class="rb-verdict ${d.needs_rebalance ? "warn" : "ok"}" role="status"><span aria-hidden="true">${d.needs_rebalance ? "▲" : "✓"}</span> ${d.needs_rebalance ? `${out.length} of ${d.classes.filter(c => c.target_pct != null).length} classes outside the band. Largest gap ${n1(d.max_abs_drift_pts)} pts.` : `Within the ${band}-point band. Largest gap ${n1(d.max_abs_drift_pts)} pts.`}</div>${seg}</div>
      <table class="rb-tbl"><caption class="sr">Allocation drift by asset class, band ${band} points</caption><thead><tr><th scope="col">Class</th><th scope="col" class="r">Now</th><th scope="col" class="r">Target</th><th scope="col" class="rb-dh">Drift <span class="dim">(band &plusmn;${band})</span></th><th scope="col" class="r">To reach target</th></tr></thead><tbody>
      ${d.classes.map(c => {
        const t = c.target_pct, dr = c.drift_pts || 0, st = STATUS[c.status] || STATUS.ok, outside = t != null && Math.abs(dr) > band, w = Math.min(50, Math.abs(dr) / max * 50);
        const dollars = c.dollars_to_target || 0;
        return `<tr><td><i class="rb-sw" style="background:${col(c.key)}" aria-hidden="true"></i>${esc(c.label)}</td><td class="r num">${n1(c.pct)}%</td><td class="r num ${t == null ? "dim" : ""}">${t == null ? "none" : n1(t) + "%"}</td>
        <td>${t == null ? '<span class="dim small">no target</span>' : `<div class="rb-drift"><div class="rb-dbar" role="img" aria-label="${esc(c.label)} ${sgn1(dr)} points, ${st[1].toLowerCase()}${outside ? ", outside the band" : ""}"><span class="rb-band" style="left:${50 - band / max * 50}%;width:${band / max * 100}%"></span><span class="rb-mid"></span><i class="${outside ? "out" : "in"}" style="${dr >= 0 ? `left:50%;width:${w}%` : `left:${50 - w}%;width:${w}%`}"></i></div>
          <span class="num rb-dv ${outside ? "amber" : ""}">${sgn1(dr)}</span><span class="rb-chip ${c.status}"><span aria-hidden="true">${st[0]}</span> ${st[1]}</span></div>`}</td>
        <td class="r num">${t == null || !Math.abs(dollars) ? '<span class="dim">–</span>' : dollars < 0 ? `Sell ${usd(-dollars)}` : `Buy ${usd(dollars)}`}</td></tr>`;
      }).join("")}</tbody></table>
      ${d.symbols?.length ? `<p class="dim small rb-note">Holding-level targets are also set (${d.symbols.map(s => esc(s.key)).join(", ")}); see Suggested trades.</p>` : ""}
      <p class="fx-disc">Target allocation is measured against your investable accounts (${usd(d.total_value)}). Manual assets are excluded.</p>`;
    box.querySelectorAll("[data-band]").forEach(b => b.addEventListener("click", () => setBand(+b.dataset.band)));
  }

  // ---------- what-if builder ----------
  const holdingFor = s => R.holdings.find(h => h.symbol === (s || "").trim().toUpperCase());
  function drawBuilder(box, run) {
    const w = R.wi, sell = w.type === "sell";
    box.innerHTML = `<form class="rb-form" id="rb-form" novalidate>
      <div class="seg" role="group" aria-label="What-if type"><button type="button" data-type="sell" class="${sell ? "on" : ""}" aria-pressed="${sell}">Sell a holding</button><button type="button" data-type="invest" class="${sell ? "" : "on"}" aria-pressed="${!sell}">Invest new money</button></div>
      ${sell ? `<div class="rb-f2"><label class="fld"><span>Holding</span><input class="f" id="rb-sym" name="symbol" list="rb-syms" value="${esc(w.symbol)}" placeholder="PLTR" autocomplete="off" spellcheck="false" autocapitalize="characters" required></label>
          <datalist id="rb-syms">${R.holdings.map(h => `<option value="${esc(h.symbol)}">${esc(h.name)}</option>`).join("")}</datalist>
          <div class="fld"><span>Amount in</span><div class="seg" role="group" aria-label="Amount unit"><button type="button" data-unit="dollars" class="${w.unit === "dollars" ? "on" : ""}" aria-pressed="${w.unit === "dollars"}">Dollars</button><button type="button" data-unit="shares" class="${w.unit === "shares" ? "on" : ""}" aria-pressed="${w.unit === "shares"}">Shares</button></div></div></div>
        <div class="rb-held dim small" id="rb-held" aria-live="polite"></div>
        <label class="fld"><span>${w.unit === "dollars" ? "Dollars to sell" : "Shares to sell"}</span><input class="f" id="rb-amt" name="amount" type="number" inputmode="decimal" min="0" step="any" value="${esc(w.amount)}" placeholder="${w.unit === "dollars" ? "2000" : "10"}" required></label>
        <div class="chips rb-pre" role="group" aria-label="Quick amounts">${(w.unit === "dollars" ? [1000, 5000, 10000] : [5, 10, 50]).map(v => `<button class="chip" type="button" data-pre="${v}">${w.unit === "dollars" ? usd(v) : v}</button>`).join("")}<button class="chip" type="button" data-pre="half">Half the position</button></div>`
        : `<label class="fld"><span>Dollars to invest</span><input class="f" id="rb-amt" name="amount" type="number" inputmode="decimal" min="0" step="any" value="${esc(w.amount)}" placeholder="5000" required></label>
        <label class="fld"><span>Into (optional)</span><input class="f" name="symbol" list="rb-syms" value="${esc(w.invSym)}" placeholder="VOO, or leave blank" autocomplete="off" spellcheck="false" autocapitalize="characters"></label>
        <datalist id="rb-syms">${R.holdings.map(h => `<option value="${esc(h.symbol)}">${esc(h.name)}</option>`).join("")}</datalist>
        <p class="dim small">Left blank, the money goes to the asset classes that are under target. Needs targets on the left.</p>
        <div class="chips rb-pre" role="group" aria-label="Quick amounts">${[1000, 5000, 10000].map(v => `<button class="chip" type="button" data-pre="${v}">${usd(v)}</button>`).join("")}</div>`}
      <div id="rb-ferr" role="alert"></div>
      <div class="rb-go"><button class="btn" type="submit" id="rb-run">Run what-if</button><span class="dim small">Nothing is bought or sold.</span></div></form>`;
    const f = $("#rb-form", box), held = $("#rb-held", box), amt = $("#rb-amt", box), symIn = f.symbol;
    const upd = () => {
      if (sell) { R.wi.symbol = symIn.value.toUpperCase(); const h = holdingFor(symIn.value); held.textContent = h ? `You hold ${h.quantity.toLocaleString(undefined, { maximumFractionDigits: 4 })} shares worth ${usd(h.value)} (${h.weight.toFixed(1)}% of assets).` : symIn.value ? "That symbol is not in your holdings." : ""; }
      else R.wi.invSym = symIn.value.toUpperCase();
      R.wi.amount = amt.value;
    };
    f.addEventListener("input", upd); upd();
    box.querySelectorAll("[data-type]").forEach(b => b.addEventListener("click", () => { R.wi.type = b.dataset.type; R.wi.amount = ""; drawBuilder(box, run); }));
    box.querySelectorAll("[data-unit]").forEach(b => b.addEventListener("click", () => { R.wi.unit = b.dataset.unit; R.wi.amount = ""; drawBuilder(box, run); }));
    box.querySelectorAll("[data-pre]").forEach(b => b.addEventListener("click", () => {
      let v = b.dataset.pre; if (v === "half") { const h = holdingFor(symIn.value); if (!h) { $("#rb-ferr", box).innerHTML = msg("Pick one of your holdings first.", "err"); symIn.focus(); return; } v = w.unit === "dollars" ? Math.floor(h.value / 2) : +(h.quantity / 2).toFixed(4); }
      amt.value = v; upd(); amt.focus();
    }));
    f.addEventListener("submit", async e => {
      e.preventDefault(); upd();
      const err = $("#rb-ferr", box); err.innerHTML = "";
      const a = +amt.value;
      if (!(a > 0)) { err.innerHTML = msg("Enter an amount greater than zero.", "err"); amt.focus(); return; }
      if (sell && !symIn.value.trim()) { err.innerHTML = msg("Enter the symbol you would sell.", "err"); symIn.focus(); return; }
      const action = sell ? { type: "sell", symbol: symIn.value.trim().toUpperCase(), [w.unit === "dollars" ? "dollars" : "shares"]: a } : { type: "invest", amount: a, ...(symIn.value.trim() ? { symbol: symIn.value.trim().toUpperCase() } : {}) };
      const btn = $("#rb-run", box); btn.disabled = true; btn.innerHTML = '<span class="spin"></span>Running…';
      try { await run(action); } catch (er) { err.innerHTML = msg(esc(friendly(er)), "err"); }
      finally { btn.disabled = false; btn.textContent = "Run what-if"; }
    });
  }

  function bars(res) {
    const keys = [...new Set([...res.before.classes.map(c => c.key), ...res.after.classes.map(c => c.key)])];
    const by = (o, k) => o.classes.find(c => c.key === k)?.pct ?? 0, tgt = k => res.drift?.find(x => x.key === k)?.target_pct;
    const max = Math.max(10, ...keys.map(k => Math.max(by(res.before, k), by(res.after, k), tgt(k) ?? 0))) * 1.05;
    const label = k => R.drift?.classes.find(c => c.key === k)?.label || LABELS[k] || k;
    return `<div class="rb-ba" role="group" aria-label="Allocation before and after">
      <div class="rb-leg"><span><i class="b" aria-hidden="true"></i>Before</span><span><i class="a" aria-hidden="true"></i>After</span>${res.drift?.length ? '<span><i class="t" aria-hidden="true"></i>Target</span>' : ""}</div>
      ${keys.map(k => { const b = by(res.before, k), a = by(res.after, k), t = tgt(k), dlt = a - b;
        return `<div class="rb-ar"><div class="rb-an">${esc(label(k))}</div><div class="rb-at" role="img" aria-label="${esc(label(k))}: before ${n1(b)}%, after ${n1(a)}%${t != null ? `, target ${n1(t)}%` : ""}">
          <i class="b" style="width:${b / max * 100}%"></i><i class="a" style="width:${a / max * 100}%;background:${col(k)}"></i>${t != null ? `<span class="t" style="left:${t / max * 100}%"></span>` : ""}</div>
          <div class="rb-av num"><span class="dim">${n1(b)}%</span> <span aria-hidden="true">&rarr;</span> <b>${n1(a)}%</b> <span class="${Math.abs(dlt) < 0.05 ? "dim" : ""} small">${Math.abs(dlt) < 0.05 ? "no change" : sgn1(dlt)}</span></div></div>`; }).join("")}</div>`;
  }
  function conc(res) {
    const b = res.before.concentration, a = res.after.concentration, row = (l, x, y, f = n1, u = "%") => `<tr><th scope="row">${l}</th><td class="r num dim">${f(x)}${u}</td><td class="r num">${f(y)}${u}</td><td class="r num ${Math.abs(y - x) < 0.005 ? "dim" : y < x ? "up" : "amber"}">${Math.abs(y - x) < 0.005 ? "–" : sgn1(y - x).replace(/(\.\d)\d*$/, "$1") + u}</td></tr>`;
    return `<table class="rb-ct"><caption class="sr">Concentration before and after</caption><thead><tr><th scope="col"></th><th scope="col" class="r">Before</th><th scope="col" class="r">After</th><th scope="col" class="r">Change</th></tr></thead><tbody>
      <tr><th scope="row">Largest position</th><td class="r num dim">${esc(b.top_symbol)} ${n1(b.top_pct)}%</td><td class="r num">${esc(a.top_symbol)} ${n1(a.top_pct)}%</td><td class="r num ${Math.abs(a.top_pct - b.top_pct) < 0.05 ? "dim" : a.top_pct < b.top_pct ? "up" : "amber"}">${Math.abs(a.top_pct - b.top_pct) < 0.05 ? "–" : sgn1(a.top_pct - b.top_pct) + " pts"}</td></tr>
      ${row("Top 3 positions", b.top3_pct, a.top3_pct)}
      <tr><th scope="row">Concentration index <span class="dim small" title="Herfindahl index of position weights; lower is more spread out">(HHI)</span></th><td class="r num dim">${b.hhi.toFixed(4)}</td><td class="r num">${a.hhi.toFixed(4)}</td><td class="r num ${Math.abs(res.change.hhi) < 0.00005 ? "dim" : res.change.hhi < 0 ? "up" : "amber"}">${Math.abs(res.change.hhi) < 0.00005 ? "–" : (res.change.hhi > 0 ? "+" : "−") + Math.abs(res.change.hhi).toFixed(4)}</td></tr>
      <tr><th scope="row">Positions</th><td class="r num dim">${b.positions}</td><td class="r num">${a.positions}</td><td class="r num dim">${a.positions === b.positions ? "–" : sgn1(a.positions - b.positions).replace(".0", "")}</td></tr></tbody></table>`;
  }
  const assumptions = a => `<dl class="rb-assume"><dt>Long-term rate</dt><dd class="num">${(a.long_term_rate * 100).toFixed(1)}%</dd><dt>Short-term rate</dt><dd class="num">${(a.short_term_rate * 100).toFixed(1)}%</dd><dt>Cost basis</dt><dd>${esc(a.cost_method)}</dd><dt>Holding period</dt><dd>${esc(a.holding_period)}</dd></dl>`;
  function drawResult(box, res) {
    const ac = res.action || {};
    const what = ac.type === "sell" ? `Sell ${(+ac.shares).toLocaleString(undefined, { maximumFractionDigits: 4 })} ${esc(ac.symbol)}, about ${usd(ac.dollars, 2)} at ${usd(ac.price, 2)}`
      : ac.type === "buy" ? `Invest ${usd(ac.dollars, 2)} in ${esc(ac.symbol)} (about ${(+ac.shares).toLocaleString(undefined, { maximumFractionDigits: 4 })} shares at ${usd(ac.price, 2)})`
      : ac.type === "buy_underweight_classes" ? `Invest ${usd(ac.dollars, 2)} across your underweight classes: ${Object.entries(ac.by_class || {}).map(([k, v]) => `${esc(lab(k, R.drift))} ${usd(v)}`).join(", ")}`
      : ac.type === "hold_cash" ? `Keep ${usd(ac.dollars, 2)} in cash` : "What-if";
    box.innerHTML = `<div class="rb-badge"><span aria-hidden="true">ⓘ</span> What-if only. No trade has been placed.</div>
      <p class="rb-what"><b>${what}</b></p>
      <h3 class="rb-h3">Allocation, before and after</h3>${bars(res)}
      <h3 class="rb-h3">Concentration</h3>${conc(res)}
      <h3 class="rb-h3">Estimated tax</h3>
      ${res.tax ? `<div class="rb-tax"><div><div class="label">Estimated tax, low to high</div><div class="rb-taxn num">${usd(res.tax.est_tax_low, 2)} <span class="dim">to</span> ${usd(res.tax.est_tax_high, 2)}</div></div>
        <div class="rb-taxs"><div><span class="label">Realized gain</span><b class="num">${usd(res.tax.realized_gain_total, 2)}</b></div><div><span class="label">Taxable share</span><b class="num">${n1(res.tax.taxable_share_pct)}%</b></div><div><span class="label">Holding period</span><b>${res.tax.holding_period_known ? "known" : "unknown"}</b></div></div></div>
        <h4 class="rb-h4">Assumptions behind this estimate</h4>${assumptions(res.assumptions)}` : `<p class="dim">Buying creates no taxable sale, so there is no tax estimate for this action.</p><h4 class="rb-h4">Assumptions</h4>${assumptions(res.assumptions)}`}
      ${res.flags?.length ? `<ul class="rb-flags">${[...new Set(res.flags)].map(f => `<li>${esc(f)}</li>`).join("")}</ul>` : ""}
      <p class="fx-disc">${esc(res.note || "")} ${esc(res.disclaimer || "")}</p>`;
  }

  // ---------- suggested trades ----------
  function drawPlan(box, p, reload) {
    const ctl = `<div class="rb-pctl"><label class="rb-contrib"><span class="label">New money to add</span><span class="fx-inp"><b>$</b><input class="f num" type="number" min="0" step="any" id="rb-contrib" value="${R.contribution || ""}" placeholder="0" aria-label="New money to add, dollars"></span></label>
      <div class="seg" role="group" aria-label="Show trades by"><button type="button" data-pv="class" class="${R.planView === "class" ? "on" : ""}" aria-pressed="${R.planView === "class"}">By asset class</button><button type="button" data-pv="symbol" class="${R.planView === "symbol" ? "on" : ""}" aria-pressed="${R.planView === "symbol"}">By holding</button></div></div>`;
    const trades = R.planView === "class" ? p.class_trades : p.symbol_trades;
    let body;
    if (!p.has_targets) body = emptyBlock("Set targets to see suggested trades", esc(p.message || "Add a target allocation above and the sizes of the sells and buys that would return you to it show up here."), "");
    else if (!trades?.length) body = emptyBlock(R.planView === "symbol" ? "No holding-level targets" : "Nothing to rebalance", R.planView === "symbol" ? "Only asset class targets are set. Switch to By asset class." : `Every class is within the ${p.band_pts}-point band.`, "");
    else body = `<table class="rb-trades"><caption class="sr">Suggested trades, sized only, not placed</caption><thead><tr><th scope="col">Action</th><th scope="col">What</th><th scope="col" class="r">Dollars</th><th scope="col" class="r">Shares</th><th scope="col" class="r">Estimated tax</th></tr></thead><tbody>
      ${trades.map(t => `<tr><td><span class="rb-act ${t.action}"><span aria-hidden="true">${t.action === "sell" ? "▼" : "▲"}</span> ${t.action === "sell" ? "Sell" : "Buy"}</span></td>
        <td>${t.symbol ? `<span class="sym" data-sym="${esc(t.symbol)}">${esc(t.symbol)}</span> <span class="dim small">${esc(lab(t.asset_class, R.drift))}</span>` : esc(lab(t.asset_class, R.drift))}${t.note ? `<div class="dim small rb-tn">${esc(t.note)}</div>` : ""}</td>
        <td class="r num">${usd(t.dollars)}</td><td class="r num ${t.shares ? "" : "dim"}">${t.shares ? (+t.shares).toLocaleString(undefined, { maximumFractionDigits: 3 }) : "–"}</td>
        <td class="r num">${t.est_tax ? `${usd(t.est_tax.est_tax_low)} to ${usd(t.est_tax.est_tax_high)}` : '<span class="dim">–</span>'}</td></tr>`).join("")}</tbody>
      <tfoot><tr><th scope="row" colspan="2">Totals</th><td class="r num">Sell ${usd(p.totals.sell_dollars)}<br>Buy ${usd(p.totals.buy_dollars)}</td><td></td><td class="r num">${usd(p.totals.est_tax_low)} to ${usd(p.totals.est_tax_high)}</td></tr></tfoot></table>
      ${p.tips?.length ? `<h4 class="rb-h4">Ways to need fewer sales</h4><ul class="rb-tips">${p.tips.map(t => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
      <p class="dim small rb-note">By asset class and By holding are two ways of reaching the same goal. Do one or the other, not both.</p>`;
    box.innerHTML = `<div class="rb-badge"><span aria-hidden="true">ⓘ</span> Educational sizes only. No trades are placed, queued or sent anywhere.</div>${ctl}${body}`;
    box.querySelectorAll("[data-pv]").forEach(b => b.addEventListener("click", () => { R.planView = b.dataset.pv; drawPlan(box, p, reload); }));
    const c = $("#rb-contrib", box); let t;
    c.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { R.contribution = Math.max(0, +c.value || 0); reload(); }, 500); });
    wire(box);
  }

  // ---------- screen ----------
  function view() {
    return async () => {
      const s = await summary();
      const v = $("#view");
      if (!s.accounts.some(a => a.source !== "manual")) { v.innerHTML = `${vhead("Rebalance", "test a move before you make it")}${emptyAccounts("your allocation and drift")}`; return; }
      R.holdings = s.top_holdings;
      v.innerHTML = `${vhead("Rebalance", "see how far you have drifted, and test a move before you make it")}<div class="rb-root">
        <div class="rb-edu" role="note"><span aria-hidden="true">ⓘ</span><div><b>Educational only.</b> This screen never places, routes or schedules a trade. Fermin Terminal has no way to buy or sell. Tax figures are estimates built on stated assumptions.</div></div>
        <div class="rb-cols">
          <section class="panel" aria-labelledby="rb-h1"><h2 class="panel-h" id="rb-h1">Target allocation</h2><div id="rb-targets"></div></section>
          <section class="panel" aria-labelledby="rb-h2"><h2 class="panel-h" id="rb-h2">Drift from target</h2><div id="rb-drift"></div></section>
        </div>
        <div class="rb-cols rb-wi">
          <section class="panel" aria-labelledby="rb-h3"><h2 class="panel-h" id="rb-h3">What-if builder</h2><div id="rb-build"></div></section>
          <section class="panel" aria-labelledby="rb-h4"><h2 class="panel-h" id="rb-h4">Result <span class="small dim" id="rb-rtag"></span></h2><div id="rb-result" aria-live="polite"><div class="empty"><p><b>Run a what-if to see the effect</b></p><p class="dim">Before and after allocation, concentration and an estimated tax range appear here.</p></div></div></section>
        </div>
        <section class="panel" aria-labelledby="rb-h5"><h2 class="panel-h" id="rb-h5">Suggested trades <span class="rb-tag">Educational &middot; no trades placed</span></h2><div id="rb-plan"></div></section>
      </div>`;
      const tBox = $("#rb-targets", v), dBox = $("#rb-drift", v), bBox = $("#rb-build", v), rBox = $("#rb-result", v), pBox = $("#rb-plan", v);
      const loadDrift = soft => FC.load(dBox, async () => { const d = await api(`/api/rebalance/drift?band=${R.band}`); R.drift = d; return d; }, (b, d) => {
        drawDrift(b, d, nb => { R.band = nb; loadDrift(true); loadPlan(true); });
        // the editor is only rebuilt when the saved targets changed, so typing is never interrupted by a refresh
        const sig = JSON.stringify(d.targets.asset_class); if (tBox._sig !== sig || !tBox.firstElementChild || tBox.querySelector(".fx-load,.fx-err")) { tBox._sig = sig; drawTargets(tBox, d, reloadAll); }
      }, soft);
      const loadPlan = soft => FC.load(pBox, () => api(`/api/rebalance/plan?band=${R.band}&contribution=${R.contribution || 0}`), (b, p) => drawPlan(b, p, () => loadPlan(true)), soft);
      const reloadAll = async () => { await Promise.all([loadDrift(true), loadPlan(true)]); if (R.last) run(R.last, true).catch(() => {}); };
      const run = async (action, quiet) => {
        const res = await post("/api/rebalance/whatif", action);
        R.last = action; drawResult(rBox, res); $("#rb-rtag").textContent = quiet ? "updated for your new targets" : "";
        if (!quiet) { announce("What-if ready. Results shown below the form."); rBox.closest("section").scrollIntoView({ block: "nearest", behavior: FC.reduced ? "auto" : "smooth" }); }
      };
      tBox.innerHTML = skel(4, true);
      drawBuilder(bBox, run);
      await Promise.all([loadDrift(false), loadPlan(false)]);
    };
  }
  (window.EXTRA_VIEWS ||= {}).rebalance = { title: "Rebalance", fn: view() };
})();
