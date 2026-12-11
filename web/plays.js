// Money Plays screen (advisor) and the Overview teasers. Loaded after forecast.js (reuses FC.gauge / FC.load) and before app.js.
(() => {
  const SUBS = { savings: "Saving", safety: "Safety net", debt: "Debt", diversification: "Diversification", growth: "Growth", tax: "Tax efficiency" };
  const CATS = { debt: "Debt", bonus: "Sign-up bonuses", income: "Side income", "cash-yield": "Cash yield", rates: "Better rates", employer: "Employer perks", tax: "Taxes", spending: "Spending", investing: "Investing", retirement: "Retirement" };
  const catName = c => CATS[c] || (c ? c[0].toUpperCase() + c.slice(1).replace(/-/g, " ") : "");
  const SKILLS = ["coding", "design", "writing", "teaching", "languages", "finance", "music", "fitness", "video", "photography", "handy", "admin", "sales", "driving", "consulting"];
  const BRACKETS = [0.10, 0.12, 0.22, 0.24, 0.32, 0.35, 0.37];
  const RISK = { low: ["Low risk", "▼"], med: ["Medium risk", "◆"], medium: ["Medium risk", "◆"], high: ["High risk", "▲"] };
  const mins = m => m < 60 ? `${m} min` : `${+(m / 60).toFixed(1)} h`;
  const sUsd = v => "+" + usd(v);
  const FIELD_NAMES = { annual_income: "Annual income", monthly_expenses: "Monthly spending", employer_match_pct: "Employer match", k401_contrib_pct: "401(k) contribution", credit_limit: "Credit limit", ira_contributed_ytd: "IRA contributions this year", insurance_premium_annual: "Insurance premium", realized_gains_ytd: "Gains realized this year" };
  const P = { all: false, cat: "", open: new Set(), plays: null, amount: 1000 };

  const riskChip = r => { const [t, g] = RISK[r] || [r, "●"]; return `<span class="mp-risk ${r === "medium" ? "med" : r}"><span aria-hidden="true">${g}</span> ${esc(t)}</span>`; };
  const verifyBadge = p => p.needs_live_verification ? `<span class="mp-verify" title="Offers change often. Check the live terms before acting.">Verify live</span>` : "";

  function view() {
    return async () => {
      const s = await summary();
      const v = $("#view");
      if (!s.accounts.length) { v.innerHTML = `${vhead("Money Plays", "ranked ways to earn, save and keep more")}${emptyAccounts("your money plays")}`; return; }
      v.innerHTML = `
        ${vhead("Money Plays", "ranked ways to earn, save and keep more, sized to your real numbers")}
        <div class="grid g-21">
          <div class="panel"><h2 class="panel-h">Wealth Score</h2><div id="mp-score"></div></div>
          <div class="panel"><h2 class="panel-h">This month's plan</h2><div id="mp-plan"></div></div>
        </div>
        <div class="mp-cols">
          <div class="panel"><h2 class="panel-h">Ranked plays <span class="dim small" id="mp-total"></span></h2><div id="mp-missing"></div><div class="chips" id="mp-chips" role="group" aria-label="Filter by category"></div><div id="mp-plays"></div></div>
          <aside class="panel mp-side"><h2 class="panel-h">Next best dollar</h2><div id="mp-wf"></div></aside>
        </div>
        <div class="panel" id="mp-profile-panel"><h2 class="panel-h">Your profile <span class="dim small">the more you tell it, the sharper the plays</span></h2><div id="mp-profile"></div></div>
        <p class="fx-disc fx-foot" id="mp-disc"></p>`;
      const el = id => $("#" + id, v);
      const b = { score: el("mp-score"), plan: el("mp-plan"), plays: el("mp-plays"), wf: el("mp-wf"), profile: el("mp-profile") };
      const refs = { chips: el("mp-chips"), total: el("mp-total"), missing: el("mp-missing"), disc: el("mp-disc") };
      const run = {
        score: soft => FC.load(b.score, () => api("/api/advisor/score"), drawScore, soft),
        plan: soft => FC.load(b.plan, () => api("/api/advisor/plan"), drawPlan, soft),
        plays: soft => FC.load(b.plays, () => api("/api/advisor/plays?limit=0"), (box, d) => drawPlays(box, d, refs, b), soft),
        wf: soft => FC.load(b.wf, () => api(`/api/advisor/waterfall?amount=${P.amount}`), drawWaterfall, soft),
        profile: () => FC.load(b.profile, () => api("/api/advisor/profile"), (box, d) => drawProfile(box, d, refresh)),
      };
      const refresh = () => Promise.all([run.score(true), run.plan(true), run.plays(true), run.wf(true)]);
      b.score.addEventListener("open-play", e => openPlay(e.detail, b.plays));
      b.wf.addEventListener("wf-amount", () => run.wf(true));
      await Promise.all(Object.values(run).map(f => f(false)));
    };
  }

  // ---------- score ----------
  function drawScore(box, d) {
    if (d.no_data) { box.innerHTML = emptyBlock("No score yet", "Connect an account and your Wealth Score appears here.", '<a class="btn" href="#settings">Connect an account</a>'); return; }
    const order = Object.keys(SUBS);
    box.innerHTML = `
      <div class="mp-score">
        <div class="mp-gwrap"><div id="mp-gauge"></div><div class="mp-grade" aria-label="Grade ${esc(d.grade)}">Grade <b>${esc(d.grade)}</b></div></div>
        <div class="mp-subs">${order.filter(k => d.sub_scores[k]).map(k => {
          const s = d.sub_scores[k];
          return `<div class="mp-sub"><div class="mp-sub-h"><span>${SUBS[k]}${s.insufficient_data ? ' <span class="tag" title="Fill in your profile to score this properly">needs inputs</span>' : ""}</span><span class="num">${Math.round(s.score)}</span></div>
          <div class="bar" role="img" aria-label="${SUBS[k]} ${Math.round(s.score)} out of 100"><i style="width:${s.score}%"></i></div><div class="dim small">${esc(s.detail)}</div></div>`;
        }).join("")}</div>
      </div>
      ${d.levers.length ? `<div class="label" style="margin-top:14px">Top ${d.levers.length} levers to raise it</div>
      <div class="mp-levers">${d.levers.map(l => `<button type="button" class="mp-lever" ${l.play_id ? `data-play="${esc(l.play_id)}"` : ""}><span class="num up">+${l.points_available.toFixed(1)} pts</span><span>${esc(l.action)}<small class="dim"> ${SUBS[l.sub_score] || ""}${l.est_annual_gain ? ` · about ${usd(l.est_annual_gain)}/yr` : ""}</small></span></button>`).join("")}</div>` : ""}`;
    FC.gauge(box.querySelector("#mp-gauge"), d.score, { label: "of 100", size: 168 });
    box.querySelectorAll("[data-play]").forEach(btn => btn.addEventListener("click", () => box.dispatchEvent(new CustomEvent("open-play", { detail: btn.dataset.play }))));
  }

  // ---------- plan ----------
  function drawPlan(box, d) {
    if (!d.actions.length) { box.innerHTML = emptyBlock("No actions this month", "Add your income and spending in the profile below to find some.", '<button class="ghost" type="button" data-to-profile>Open your profile</button>'); box.querySelector("[data-to-profile]").addEventListener("click", () => { const p = $("#mp-profile-panel"); p?.scrollIntoView({ behavior: FC.reduced ? "auto" : "smooth" }); p?.querySelector("input")?.focus({ preventScroll: true }); }); return; }
    box.innerHTML = `
      <div class="mp-plan-h"><div><div class="fx-big num up">${sUsd(d.total_annual_impact)}<small>/yr</small></div><div class="dim small">if you finish all ${d.actions.length} · about ${mins(d.total_effort_minutes)} of work</div></div></div>
      <ol class="mp-plan">${d.actions.map(a => `<li><div class="mp-plan-t"><b>${esc(a.title)}</b><span class="num up">${sUsd(a.monthly_impact)}/mo</span></div>
        <div class="dim small">${esc(a.action)}</div><div class="mp-meta"><span class="tag">${mins(a.effort_minutes)}</span>${riskChip(a.risk)}${verifyBadge(a)}</div></li>`).join("")}</ol>`;
  }

  // ---------- plays ----------
  function openPlay(id, box) {
    P.cat = ""; P.all = true; P.open.add(id);
    if (P.plays) { box._redraw?.(); }
    const card = box.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (card) { card.scrollIntoView({ behavior: FC.reduced ? "auto" : "smooth", block: "center" }); card.querySelector("button.mp-head")?.focus({ preventScroll: true }); }
  }

  function drawPlays(box, d, refs, boxes) {
    P.plays = d;
    const max = Math.max(...d.plays.map(p => p.est_annual_gain), 1);
    refs.total.textContent = d.totals ? `${d.totals.count} plays · up to ${usd(d.totals.est_annual_gain)}/yr, they overlap` : "";
    refs.disc.innerHTML = `${esc(d.disclaimer)} <span class="num">Rates as of ${esc(d.rates_as_of)}.</span>`;
    refs.missing.innerHTML = d.missing_inputs?.length ? `<div class="mp-miss"><span class="dim small">Tell it more to sharpen these:</span> ${d.missing_inputs.map(m => `<button type="button" class="chip" data-field="${esc(m.field)}" title="${esc(m.unlocks)}">${esc(FIELD_NAMES[m.field] || m.field.replace(/_/g, " "))}</button>`).join("")}</div>` : "";
    refs.missing.querySelectorAll("[data-field]").forEach(c => c.addEventListener("click", () => {
      const f = document.querySelector(`#mp-pform [name="${c.dataset.field}"]`), p = $("#mp-profile-panel");
      p?.scrollIntoView({ behavior: FC.reduced ? "auto" : "smooth", block: "start" }); f?.focus({ preventScroll: true });
    }));
    const counts = {}; d.plays.forEach(p => counts[p.category] = (counts[p.category] || 0) + 1);
    if (P.cat && !counts[P.cat]) P.cat = "";
    const paint = () => {
      refs.chips.innerHTML = [["", "All", d.plays.length], ...(d.categories || Object.keys(counts)).filter(c => counts[c]).map(c => [c, catName(c), counts[c]])]
        .map(([k, l, n]) => `<button type="button" class="chip ${P.cat === k ? "on" : ""}" data-cat="${esc(k)}" aria-pressed="${P.cat === k}">${esc(l)} <span class="num">${n}</span></button>`).join("");
      const list = d.plays.filter(p => !P.cat || p.category === P.cat);
      const shown = P.cat || P.all ? list : list.slice(0, 8);
      box.innerHTML = list.length ? shown.map(p => card(p, max)).join("") + (shown.length < list.length ? `<button type="button" class="ghost mp-more" data-more>Show all ${list.length} plays</button>` : "") : '<div class="empty">No plays in this category.</div>';
    };
    box._redraw = paint;
    paint();
    refs.chips.onclick = e => { const c = e.target.closest("[data-cat]"); if (c) { P.cat = c.dataset.cat; paint(); refs.chips.querySelector(`[data-cat="${CSS.escape(P.cat)}"]`)?.focus(); } };
    box.onclick = e => {
      if (e.target.closest("[data-more]")) { P.all = true; paint(); return; }
      const h = e.target.closest("button.mp-head"); if (!h) return;
      const art = h.closest("[data-id]"), id = art.dataset.id, on = !P.open.has(id);
      on ? P.open.add(id) : P.open.delete(id);
      art.classList.toggle("open", on); h.setAttribute("aria-expanded", on); art.querySelector(".mp-body").hidden = !on;
    };
  }

  function card(p, max) {
    const open = P.open.has(p.id), range = p.est_high > p.est_low;
    return `<article class="mp-play ${open ? "open" : ""}" data-id="${esc(p.id)}">
      <button type="button" class="mp-head" aria-expanded="${open}" aria-controls="mp-b-${esc(p.id)}">
        <span class="mp-rank num">${p.rank}</span>
        <span class="mp-main"><b>${esc(p.title)}</b>
          <span class="mp-meta"><span class="tag">${esc(catName(p.category))}</span><span class="tag">${mins(p.effort_minutes)}</span>${riskChip(p.risk)}${verifyBadge(p)}</span></span>
        <span class="mp-gain"><span class="num">${sUsd(p.est_annual_gain)}<small>/yr</small></span>
          ${range ? `<small class="num dim">${usd(p.est_low)} to ${usd(p.est_high)}</small>` : ""}
          <span class="mp-gbar" aria-hidden="true"><i style="width:${Math.max(3, (p.est_annual_gain / max) * 100)}%"></i></span></span>
        <span class="mp-chev" aria-hidden="true">›</span>
      </button>
      <div class="mp-body" id="mp-b-${esc(p.id)}" ${open ? "" : "hidden"}>
        <p>${esc(p.why)}</p>
        <div class="mp-two"><div><div class="label">Steps</div><ol>${(p.steps || []).map(s => `<li>${esc(s)}</li>`).join("")}</ol></div>
          <div><div class="label">Time to cash</div><p class="small">${esc(p.time_to_cash)}</p>
          <div class="label">Confidence</div><p class="small num">${Math.round((p.confidence || 0) * 100)}%</p></div></div>
        ${p.caveat ? `<p class="mp-cav"><b>The catch.</b> ${esc(p.caveat)}</p>` : ""}
        ${p.assumptions?.length ? `<p class="dim small">Assumes: ${p.assumptions.map(esc).join("; ")}.</p>` : ""}
      </div></article>`;
  }

  // ---------- next best dollar ----------
  function drawWaterfall(box, d) {
    const total = d.amount || 1;
    box.innerHTML = `
      <form class="mp-wfform" id="mp-wff"><label class="fx-lab" for="mp-amt">I have</label>
        <span class="fx-inp"><b>$</b><input class="f num" id="mp-amt" name="amount" type="number" min="1" step="any" value="${d.amount}" inputmode="decimal"></span>
        <button class="btn" type="submit">Allocate</button></form>
      <div class="chips mp-presets">${[500, 1000, 5000, 10000].map(a => `<button type="button" class="chip ${a === d.amount ? "on" : ""}" data-a="${a}">${usd(a)}</button>`).join("")}</div>
      <ol class="mp-wf">${d.allocations.map(a => `<li><div class="mp-wf-t"><span>${esc(a.label)}</span><span class="num">${usd(a.amount)}</span></div>
        <div class="bar"><i style="width:${Math.max(2, (a.amount / total) * 100)}%"></i></div>
        <div class="dim small">${esc(a.why)}${a.expected_annual_value ? ` Worth about <span class="num">${usd(a.expected_annual_value)}</span>/yr.` : ""}</div></li>`).join("")}</ol>
      ${d.unallocated > 0 ? `<div class="dim small">Left over: <span class="num">${usd(d.unallocated)}</span></div>` : ""}
      <div class="list-row" style="margin-top:6px"><span class="dim">Expected yearly value</span><b class="num up">${sUsd(d.expected_annual_value)}</b></div>
      ${d.note ? `<p class="dim small">${esc(d.note)}</p>` : ""}`;
    const go = a => { if (a > 0) { P.amount = a; box.dispatchEvent(new Event("wf-amount")); } };
    box.querySelector("#mp-wff").addEventListener("submit", e => { e.preventDefault(); go(+e.target.amount.value); });
    box.querySelectorAll("[data-a]").forEach(c => c.addEventListener("click", () => go(+c.dataset.a)));
  }

  // ---------- profile ----------
  function drawProfile(box, d, onSaved) {
    const p = d.profile, val = k => (p[k] == null ? "" : p[k]);
    const num = (k, label, extra = "", ph = "") => `<label class="fld"><span>${label}</span><input class="f num" name="${k}" type="number" step="any" value="${esc(val(k))}" placeholder="${ph}" ${extra}></label>`;
    box.innerHTML = `
      <form id="mp-pform" class="mp-pform" novalidate>
        <div class="mp-pgrid">
          ${num("annual_income", "Income a year (gross)", 'min="0"', "inferred from deposits")}
          ${num("monthly_expenses", "Spending a month", 'min="0"', "inferred")}
          ${num("age", "Age", 'min="16" max="110"')}
          ${num("side_hours_per_week", "Side hustle hours a week", 'min="0" max="80"')}
          ${num("employer_match_pct", "Employer match (% of pay)", 'min="0" max="100"', "none")}
          ${num("emergency_months", "Emergency fund goal (months)", 'min="0" max="24"')}
          <label class="fld"><span>Tax bracket</span><select class="f" name="tax_bracket">${BRACKETS.map(b => `<option value="${b}" ${Math.abs(b - (p.tax_bracket ?? 0.24)) < 0.005 ? "selected" : ""}>${Math.round(b * 100)}%</option>`).join("")}</select></label>
          <label class="fld"><span>Goals, comma separated</span><input class="f" name="goals" type="text" value="${esc((p.goals || []).join(", "))}" placeholder="house, retire early"></label>
        </div>
        <div class="mp-prow"><div><span class="fx-lab" id="mp-rt-l">Risk tolerance</span>
          <div class="seg" role="radiogroup" aria-labelledby="mp-rt-l" id="mp-rt">${["conservative", "moderate", "aggressive"].map(r => `<button type="button" role="radio" data-r="${r}" aria-checked="${p.risk_tolerance === r}" class="${p.risk_tolerance === r ? "on" : ""}">${r}</button>`).join("")}</div></div>
          <div class="mp-checks">${[["hsa_eligible", "I can use an HSA"], ["has_espp", "I have an ESPP"], ["has_rsu", "I get RSUs"], ["skip_bonuses", "Hide sign-up bonuses"]].map(([k, l]) => `<label><input type="checkbox" name="${k}" ${p[k] ? "checked" : ""}> ${l}</label>`).join("")}</div></div>
        <div><span class="fx-lab" id="mp-sk-l">Skills for side income</span>
          <div class="chips" id="mp-skills" role="group" aria-labelledby="mp-sk-l" style="margin-top:6px">${SKILLS.map(s => `<button type="button" class="chip ${(p.skills || []).includes(s) ? "on" : ""}" data-s="${s}" aria-pressed="${(p.skills || []).includes(s)}">${s}</button>`).join("")}</div></div>
        <div class="mp-save"><button class="btn" type="submit">Save and refresh plays</button><span id="mp-status" class="small" role="status" aria-live="polite"></span></div>
      </form>`;
    const f = box.querySelector("#mp-pform"), status = box.querySelector("#mp-status");
    f.querySelector("#mp-rt").addEventListener("click", e => { const b = e.target.closest("[data-r]"); if (!b) return; f.querySelectorAll("#mp-rt button").forEach(x => { const on = x === b; x.classList.toggle("on", on); x.setAttribute("aria-checked", on); }); });
    f.querySelector("#mp-skills").addEventListener("click", e => { const b = e.target.closest("[data-s]"); if (!b) return; const on = !b.classList.contains("on"); b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
    f.addEventListener("submit", async e => {
      e.preventDefault();
      const n = k => { const v = f.elements[k].value.trim(); return v === "" ? null : +v; };
      const body = {
        annual_income: n("annual_income"), monthly_expenses: n("monthly_expenses"), age: n("age"), side_hours_per_week: n("side_hours_per_week") ?? 0,
        employer_match_pct: n("employer_match_pct"), emergency_months: n("emergency_months") ?? 6, tax_bracket: +f.elements.tax_bracket.value,
        goals: f.elements.goals.value.split(",").map(s => s.trim()).filter(Boolean),
        risk_tolerance: f.querySelector("#mp-rt .on")?.dataset.r || "moderate",
        skills: [...f.querySelectorAll("#mp-skills .on")].map(b => b.dataset.s),
      };
      ["hsa_eligible", "has_espp", "has_rsu", "skip_bonuses"].forEach(k => body[k] = f.elements[k].checked);
      const btn = f.querySelector("button[type=submit]"); btn.disabled = true;
      status.className = "small dim"; status.innerHTML = '<span class="spin"></span>Saving…';
      try {
        await api("/api/advisor/profile", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        status.innerHTML = '<span class="spin"></span>Saved. Updating plays…';
        await onSaved();
        status.className = "small up"; status.textContent = "Saved. Plays updated.";
      } catch (err) { status.className = "small down"; status.textContent = `Couldn't save: ${err.message}`; }
      finally { btn.disabled = false; }
    });
  }

  (window.EXTRA_VIEWS ||= {}).plays = { title: "Money Plays", fn: view() };

  // ---------- Overview teasers ----------
  const opt = p => p.catch(() => null);
  window.Teasers = {
    mount(box) {
      const unavailable = (href, title) => `<a class="panel fx-teaser" href="${href}"><div class="label">${title}</div><div class="dim small" style="margin-top:8px">Not available right now. Open to try again.</div></a>`;
      box.innerHTML = `<div class="panel fx-teaser" aria-busy="true"><div class="label">Wealth Score</div><span class="sr">Loading</span><div class="skel big"></div><div class="skel line mid"></div></div>
        <div class="panel fx-teaser" aria-busy="true"><div class="label">Best money play</div><span class="sr">Loading</span><div class="skel big"></div><div class="skel line mid"></div></div>
        <div class="panel fx-teaser" aria-busy="true"><div class="label">10-year outlook</div><span class="sr">Loading</span><div class="skel big"></div><div class="skel line mid"></div></div>`;
      const [c1, c2, c3] = box.children;
      opt(api("/api/advisor/score")).then(d => {
        c1.outerHTML = !d || d.no_data ? unavailable("#plays", "Wealth Score") : `<a class="panel fx-teaser" href="#plays"><div class="label">Wealth Score</div>
          <div class="fx-tz"><span class="fx-big num">${d.score}<small>/100</small></span><span class="fx-chip ${d.score >= 75 ? "up" : d.score >= 50 ? "amber" : "down"}">Grade ${esc(d.grade)}</span></div>
          <div class="dim small">${d.levers[0] ? `Biggest lever: ${esc(d.levers[0].action)}` : "Nothing urgent to fix."}</div><span class="fx-go amber small">Open Money Plays →</span></a>`;
      });
      opt(api("/api/advisor/plays?limit=1")).then(d => {
        const p = d?.plays?.[0];
        c2.outerHTML = !p ? unavailable("#plays", "Best money play") : `<a class="panel fx-teaser" href="#plays"><div class="label">Best money play</div>
          <div class="fx-tz"><span class="fx-big num up">${sUsd(p.est_annual_gain)}<small>/yr</small></span>${p.needs_live_verification ? '<span class="mp-verify">Verify live</span>' : ""}</div>
          <div class="small">${esc(p.title)}</div><div class="dim small">${mins(p.effort_minutes)} of work · ${esc(RISK[p.risk]?.[0] || p.risk)}</div><span class="fx-go amber small">See all plays →</span></a>`;
      });
      opt(window.Forecast.teaser()).then(t => {
        c3.outerHTML = !t ? unavailable("#forecast", "10-year outlook") : `<a class="panel fx-teaser" href="#forecast"><div class="label">10-year outlook</div>
          <div class="fx-tz"><span class="fx-big num">${FC.compact(t.p50)}</span><span class="dim small">median${t.monthly ? ` with ${usd(t.monthly)}/mo` : ""}</span></div>
          <div class="dim small">Likely range <span class="num">${FC.compact(t.p5)} to ${FC.compact(t.p95)}</span> · a scenario, not a prediction</div><span class="fx-go amber small">Open Forecast →</span></a>`;
      });
    },
  };
})();
