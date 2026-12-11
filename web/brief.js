// Brief screen: the weekly Portfolio Brief as an editorial page, Generate now with progress, history, copy and download as markdown.
// Loaded before app.js; uses app.js globals ($, api, post, esc, usd, pct, vhead, toast, announce, FC, wire ...) only at call time.
(() => {
  const NARR_KEY = "fermin.brief.narrative", DONE_KEY = "fermin.brief.done";
  const dateOf = s => { const d = new Date(/^\d{4}-\d\d-\d\d$/.test(s) ? s + "T12:00:00" : s); return isNaN(d) ? "" : d; };
  const fmtDay = s => { const d = dateOf(s); return d ? d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) : ""; };
  const fmtFull = s => { const d = dateOf(s); return d ? d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : ""; };
  const fmtWhen = s => { const d = dateOf(s); return d ? d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : ""; };
  const sgn = v => (v == null ? "n/a" : (v >= 0 ? "+" : "-") + usd(Math.abs(v)));
  const sp = (v, d = 1) => (v == null ? "n/a" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
  const RISK = { low: "Low risk", med: "Medium risk", medium: "Medium risk", high: "High risk" };
  const SEVWORD = { critical: ["◆", "Critical"], warn: ["▲", "Warning"], info: ["●", "Note"] };
  const mins = m => (m < 60 ? `${m} min` : `${+(m / 60).toFixed(1)} h`);
  const B = { latest: null, history: [], viewing: null, md: null, busy: false };

  const doneSet = () => { try { return new Set(JSON.parse(localStorage.getItem(DONE_KEY) || "[]")); } catch (_) { return new Set(); } };
  const saveDone = s => { try { localStorage.setItem(DONE_KEY, JSON.stringify([...s].slice(-200))); } catch (_) {} };

  // ---- markdown for archived briefs (the API serves history as markdown only) ----
  const inline = t => esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/(^|\W)_(.+?)_(?=\W|$)/g, "$1<i>$2</i>");
  function mdToHtml(md) {
    const out = []; let list = null;
    const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
    md.split("\n").forEach(line => {
      let m;
      if ((m = line.match(/^(#{1,3})\s+(.*)/))) { close(); out.push(m[1].length === 1 ? `<h2 class="br-mdh1">${inline(m[2])}</h2>` : `<h3 class="br-mdh">${inline(m[2])}</h3>`); }
      else if ((m = line.match(/^- \[ \]\s+(.*)/))) { if (list !== "ul") { close(); out.push('<ul class="br-ul">'); list = "ul"; } out.push(`<li><span class="br-box" aria-hidden="true"></span>${inline(m[1])}</li>`); }
      else if ((m = line.match(/^- (.*)/))) { if (list !== "ul") { close(); out.push('<ul class="br-ul">'); list = "ul"; } out.push(`<li>${inline(m[1])}</li>`); }
      else if ((m = line.match(/^\d+\.\s+(.*)/))) { if (list !== "ol") { close(); out.push('<ol class="br-ol">'); list = "ol"; } out.push(`<li>${inline(m[1])}</li>`); }
      else if (/^---+$/.test(line.trim())) { close(); out.push("<hr>"); }
      else if (line.trim()) { close(); out.push(`<p>${inline(line.replace(/\s+$/, ""))}</p>`); }
    });
    close(); return out.join("");
  }

  // ---- the editorial page ----
  const sec = (n, title, body, id) => `<section class="br-sec" aria-labelledby="br-${id}"><h2 class="br-h" id="br-${id}"><span class="num">${n}</span>${title}</h2><div class="br-body">${body}</div></section>`;

  function drawBrief(b) {
    const nw = b.what_changed.net_worth, today = b.what_changed.today, up = (nw.change ?? today.change) >= 0;
    const maxWk = Math.max(1, ...b.top_movers.map(m => Math.abs(m.week_pct || 0)));
    const done = doneSet();
    const stats = [["Volatility", b.risk_metrics.volatility_pct != null ? b.risk_metrics.volatility_pct.toFixed(1) + "%" : "n/a", "annualised"], ["Bad month", b.risk_metrics.var95_1m_pct != null ? "-" + b.risk_metrics.var95_1m_pct.toFixed(1) + "%" : "n/a", "1 in 20"],
      ["Top 3 holdings", b.risk_metrics.top3_weight_pct != null ? b.risk_metrics.top3_weight_pct.toFixed(0) + "%" : "n/a", "of assets"], ["Cash", b.risk_metrics.cash_pct != null ? b.risk_metrics.cash_pct.toFixed(1) + "%" : "n/a", "of portfolio"],
      ["Diversification", b.risk_metrics.diversification_score != null ? Math.round(b.risk_metrics.diversification_score) + "/100" : "n/a", "score"], ["Beta", b.risk_metrics.beta != null ? b.risk_metrics.beta.toFixed(2) : "n/a", "vs market"]];
    const catSyms = (b.upcoming_catalysts || []).map(c => c.symbol);
    const allPlaceholder = (b.upcoming_catalysts || []).every(c => c.status === "placeholder");
    return `
      <article class="panel br-paper" aria-labelledby="br-title">
        <div class="br-kicker label">Weekly portfolio brief <span aria-hidden="true">·</span> ${fmtDay(b.period.start)} to ${fmtFull(b.period.end)}</div>
        <h2 class="br-title" id="br-title">${esc(b.headline)}</h2>
        <div class="br-meta"><span>Generated ${esc(fmtWhen(b.generated_at))}</span>${b.data_source ? `<span class="tag">${esc(b.data_source === "demo" ? "demo data" : b.data_source)}</span>` : ""}<span class="tag">brief #${b.id}</span></div>
        ${b.narrative ? `<div class="br-narr"><div class="label">Narrative <span class="dim">(written by Claude from the figures below)</span></div>${b.narrative.split(/\n{2,}/).map(p => `<p>${esc(p)}</p>`).join("")}</div>` : ""}
        ${(b.sync_issues || []).length ? `<div class="br-callout" role="note"><b>Some accounts are not up to date.</b> ${b.sync_issues.map(s => esc(typeof s === "string" ? s : `${s.connector || s.account || ""}: ${s.message || ""}`)).join(" ")} <a class="link" href="#settings">Fix on Connect accounts</a></div>` : ""}
        ${sec("01", "What changed", `
          <div class="br-hero"><div><div class="label">Net worth</div><div class="br-nw num">${usd(nw.current)}</div></div>
            <div><div class="label">Past week</div><div class="br-chg num ${nw.change == null ? "dim" : up ? "up" : "down"}">${nw.change == null ? "n/a" : `${up ? "▲" : "▼"} ${sgn(nw.change)}`}</div><div class="num small ${up ? "up" : "down"}">${nw.change_pct == null ? "" : sp(nw.change_pct, 2)}</div></div>
            <div><div class="label">Today</div><div class="br-chg num ${today.change >= 0 ? "up" : "down"}">${today.change >= 0 ? "▲" : "▼"} ${sgn(today.change)}</div><div class="num small ${today.change >= 0 ? "up" : "down"}">${sp(today.change_pct, 2)}</div></div></div>
          <ul class="br-ul">${b.what_changed.items.map(t => `<li>${esc(t)}</li>`).join("")}</ul>
          ${nw.note ? `<p class="dim small br-note">${esc(nw.note)}</p>` : ""}`, "what")}
        ${sec("02", "Top movers", b.top_movers.length ? `<table class="br-mv"><caption class="sr">Top movers this week</caption><thead><tr><th scope="col">Holding</th><th scope="col" class="r">Weight</th><th scope="col" class="r">Today</th><th scope="col">This week</th></tr></thead><tbody>
          ${b.top_movers.map(m => `<tr class="click" data-sym="${esc(m.symbol)}"><td><span class="sym">${esc(m.symbol)}</span> <span class="dim small">${esc(m.name)}</span></td><td class="r num dim">${m.weight_pct.toFixed(1)}%</td><td class="r num ${m.day_pct >= 0 ? "up" : "down"}">${sp(m.day_pct, 2)}</td>
            <td><div class="br-wk"><div class="fx-div" role="img" aria-label="${esc(m.symbol)} week ${sp(m.week_pct, 1)}"><i style="${m.week_pct >= 0 ? `left:50%;width:${Math.abs(m.week_pct) / maxWk * 50}%;background:var(--green);border-radius:0 4px 4px 0` : `right:50%;width:${Math.abs(m.week_pct) / maxWk * 50}%;background:var(--red);border-radius:4px 0 0 4px`}"></i></div><span class="num ${m.week_pct >= 0 ? "up" : "down"}">${sp(m.week_pct, 1)}</span></div></td></tr>`).join("")}</tbody></table>` : `<p class="dim">No holdings with price history yet.</p>`, "movers")}
        ${sec("03", "Risk flags", `${(b.risk_flags || []).length ? `<ul class="br-flags">${b.risk_flags.map(f => { const [g, w] = SEVWORD[f.severity] || SEVWORD.info; return `<li class="sev-${esc(f.severity)}"><span class="al-sev"><span aria-hidden="true">${g}</span> ${w}</span> ${esc(f.text)}</li>`; }).join("")}</ul>` : `<p class="br-clear"><span class="up" aria-hidden="true">✓</span> Nothing flagged this week.</p>`}
          <dl class="br-stats">${stats.map(([l, v, s]) => `<div><dt class="label">${l}</dt><dd class="num">${v}</dd><dd class="dim small">${s}</dd></div>`).join("")}</dl>`, "risk")}
        ${sec("04", "Top plays", b.top_plays.length ? `<ol class="br-plays">${b.top_plays.map(p => `<li><div class="br-pt"><b>${esc(p.title)}</b><span class="num up">+${usd(p.est_annual_gain)}<small class="dim">/yr</small></span></div>
          <p>${esc(p.why)}</p><p class="br-first"><span class="label">First step</span> ${esc(p.first_step)}</p>
          <div class="mp-meta"><span class="tag">${mins(p.effort_minutes)}</span><span class="mp-risk ${p.risk === "medium" ? "med" : esc(p.risk)}">${esc(RISK[p.risk] || p.risk)}</span></div></li>`).join("")}</ol>
          <a class="ghost br-more" href="#plays">Open Money Plays</a>` : `<p class="dim">No plays yet. Add your profile in Money Plays.</p>`, "plays")}
        ${sec("05", "Catalysts to watch", `${allPlaceholder ? `<p class="dim">Earnings and filing dates are not connected yet, so this week's list is a reminder to check them yourself for your largest holdings.</p>` : ""}
          <div class="br-chips">${[...new Set(catSyms)].map(s => `<button type="button" class="chip" data-sym="${esc(s)}">${esc(s)}</button>`).join("")}</div>
          ${allPlaceholder ? "" : `<ul class="br-ul">${b.upcoming_catalysts.filter(c => c.status !== "placeholder").map(c => `<li><b>${esc(c.symbol)}</b> ${esc(c.event)}${c.date ? ` <span class="dim">${esc(c.date)}</span>` : ""}</li>`).join("")}</ul>`}`, "cat")}
        ${sec("06", "Next actions", `<ul class="br-check">${b.next_actions.map((t, i) => { const key = `${b.id}:${i}`, on = done.has(key); return `<li><label class="br-cl"><input type="checkbox" data-done="${key}" ${on ? "checked" : ""}><span>${esc(t)}</span></label></li>`; }).join("")}</ul><p class="dim small br-note">Ticks are saved in this browser only.</p>`, "next")}
        <p class="fx-disc br-disc">${esc(b.disclaimer || "")}</p>
      </article>`;
  }

  function drawArchive(id, md, entry) {
    return `<article class="panel br-paper br-archive" aria-labelledby="br-title"><div class="br-kicker label">Archived brief #${id} <span aria-hidden="true">·</span> ${esc(fmtWhen(entry?.created_at))}</div>
      <h2 class="br-title" id="br-title">${esc(entry?.headline || "Archived brief")}</h2>
      <div class="br-md">${mdToHtml(md)}</div></article>`;
  }

  // ---- history ----
  function drawHistory(box) {
    const cur = B.viewing;
    box.innerHTML = B.history.length ? `<ol class="br-hist">${B.history.map((h, i) => `<li><button type="button" class="br-hi${h.id === cur ? " on" : ""}" data-brief="${h.id}" ${h.id === cur ? 'aria-current="true"' : ""}>
      <span class="num small dim">${esc(fmtWhen(h.created_at))}${i === 0 ? ' <span class="tag">latest</span>' : ""}</span><span class="br-hh">${esc(h.headline)}</span></button></li>`).join("")}</ol>` : `<p class="dim small">Briefs you generate are kept here.</p>`;
  }

  // ---- markdown export ----
  async function getMd(id) {
    const r = await fetch(`/api/brief/${id}/markdown`, { headers: { "X-Hub": "1" } });
    if (!r.ok) throw new Error(r.status === 404 ? "that brief no longer exists" : `error ${r.status}`);
    return r.text();
  }
  async function copy(id, btn) {
    const old = btn.textContent; btn.disabled = true;
    try {
      const md = await getMd(id);
      try { await navigator.clipboard.writeText(md); }
      catch (_) { const t = document.createElement("textarea"); t.value = md; t.style.cssText = "position:fixed;opacity:0"; document.body.append(t); t.select(); document.execCommand("copy"); t.remove(); }
      btn.textContent = "Copied ✓"; toast("Brief copied as markdown."); announce("Brief copied as markdown");
      setTimeout(() => { btn.textContent = old; }, 1800);
    } catch (e) { toast(`Couldn't copy. ${friendly(e)}`); btn.textContent = old; }
    finally { btn.disabled = false; }
  }
  async function download(id, entry, btn) {
    btn.disabled = true;
    try {
      const md = await getMd(id), a = document.createElement("a"), day = (entry?.created_at || new Date().toISOString()).slice(0, 10);
      a.href = URL.createObjectURL(new Blob([md], { type: "text/markdown;charset=utf-8" })); a.download = `portfolio-brief-${day}-${id}.md`;
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      announce("Download started");
    } catch (e) { toast(`Couldn't download. ${friendly(e)}`); }
    finally { btn.disabled = false; }
  }

  // ---- screen ----
  function view() {
    return async () => {
      const v = $("#view");
      v.innerHTML = `${vhead("Brief", "your week in one page, built from your own numbers")}<div class="br-root">
        <div class="br-bar panel" role="region" aria-label="Brief actions"><div class="br-bar-l" id="br-status" role="status"></div>
          <div class="br-bar-r"><label class="br-narrsw"><input type="checkbox" id="br-narr"> <span>Add a written summary <span class="dim small">(needs Claude sign-in)</span></span></label>
            <button class="btn" type="button" id="br-gen">Generate now</button>
            <button class="ghost" type="button" id="br-copy" disabled>Copy as markdown</button>
            <button class="ghost" type="button" id="br-dl" disabled>Download .md</button></div></div>
        <div class="br-prog hidden" id="br-prog" role="status" aria-live="polite"><div class="br-track"><i></i></div><span id="br-prog-t"></span></div>
        <div class="br-cols"><div id="br-main"></div><aside class="panel br-side" aria-labelledby="br-hh"><h2 class="panel-h" id="br-hh">History</h2><div id="br-hist"></div></aside></div></div>`;
      const root = $(".br-root", v);
      const main = $("#br-main", v), hist = $("#br-hist", v), status = $("#br-status", v), gen = $("#br-gen", v), cp = $("#br-copy", v), dl = $("#br-dl", v), prog = $("#br-prog", v), narr = $("#br-narr", v);
      narr.checked = store.get(NARR_KEY) !== "0";
      narr.addEventListener("change", () => store.set(NARR_KEY, narr.checked ? "1" : "0"));
      const entryOf = id => B.history.find(h => h.id === id);
      const setActions = id => { cp.disabled = dl.disabled = !id; };
      const showLatest = () => {
        B.viewing = B.latest?.id ?? null; B.md = null;
        main.innerHTML = B.latest ? drawBrief(B.latest) : `<div class="panel empty-state"><h2>No brief yet</h2><p>A brief pulls your week into one page: what changed, the biggest movers, risks, your top plays and next actions. Generate the first one now; after that, one is saved each time you press the button.</p><button class="btn" type="button" data-gen>Generate your first brief</button></div>`;
        status.innerHTML = B.latest ? `Latest brief <b>#${B.latest.id}</b> <span class="dim">· ${esc(fmtWhen(B.latest.generated_at))} · ${B.history.length} saved</span>` : `<span class="dim">Nothing generated yet.</span>`;
        setActions(B.viewing); drawHistory(hist); wire(main);
      };
      const load = async () => {
        const [lat, h] = await Promise.all([api("/api/brief/latest").catch(e => { if (/^404|no brief/i.test(e.message)) return null; throw e; }), api("/api/brief/history?limit=30")]);
        B.latest = lat; B.history = h.briefs; showLatest();
      };
      const open = async id => {
        if (id === B.latest?.id) return showLatest();
        main.classList.add("busy"); const e = entryOf(id);
        try { const md = await getMd(id); B.viewing = id; B.md = md; main.innerHTML = drawArchive(id, md, e); status.innerHTML = `Archived brief <b>#${id}</b> <span class="dim">· ${esc(fmtWhen(e?.created_at))}</span> <button type="button" class="linkish" data-latest>Back to latest</button>`; setActions(id); drawHistory(hist); announce(`Opened brief ${id}`); }
        catch (err) { toast(`Couldn't open that brief. ${friendly(err)}`); }
        finally { main.classList.remove("busy"); }
      };
      const generate = async () => {
        if (B.busy) return; B.busy = true;
        gen.disabled = true; gen.setAttribute("aria-busy", "true"); gen.innerHTML = '<span class="spin"></span>Generating…';
        const steps = ["Reading your accounts and holdings", "Comparing with last week's net worth", "Ranking the movers and checking risk", "Picking your top plays", narr.checked ? "Writing the summary (this part can take up to a minute)" : "Putting the page together"];
        let i = 0, t0 = Date.now(); prog.classList.remove("hidden"); main.classList.add("busy");
        const tick = () => { $("#br-prog-t").textContent = `${steps[Math.min(i++, steps.length - 1)]}… ${Math.round((Date.now() - t0) / 1000)}s`; };
        tick(); const timer = setInterval(tick, 1500);
        try {
          const b = await post(`/api/brief/generate?narrative=${narr.checked}`);
          B.latest = b; B.history = (await api("/api/brief/history?limit=30")).briefs; showLatest();
          toast(b.narrative ? "Brief generated with a written summary." : "Brief generated."); announce("New brief generated");
          main.scrollIntoView({ block: "nearest" });
        } catch (e) { toast(`Couldn't generate the brief. ${friendly(e)}`); }
        finally { clearInterval(timer); prog.classList.add("hidden"); main.classList.remove("busy"); gen.disabled = false; gen.removeAttribute("aria-busy"); gen.textContent = "Generate now"; B.busy = false; }
      };
      gen.addEventListener("click", generate);
      cp.addEventListener("click", () => copy(B.viewing, cp));
      dl.addEventListener("click", () => download(B.viewing, entryOf(B.viewing), dl));
      root.addEventListener("click", e => {
        const h = e.target.closest("[data-brief]"); if (h) open(+h.dataset.brief);
        if (e.target.closest("[data-latest]")) showLatest();
        if (e.target.closest("[data-gen]")) generate();
      });
      root.addEventListener("change", e => {
        const c = e.target.closest("[data-done]"); if (!c) return;
        const s = doneSet(); c.checked ? s.add(c.dataset.done) : s.delete(c.dataset.done); saveDone(s);
      });
      try { await load(); }
      catch (e) { main.innerHTML = `<div class="panel error-state" role="alert"><h2>Couldn't load the brief</h2><p>${esc(friendly(e))} Your data is safe.</p><button class="btn" type="button" id="br-retry">Retry</button></div>`; $("#br-retry", main).addEventListener("click", () => render(true)); }
    };
  }
  (window.EXTRA_VIEWS ||= {}).brief = { title: "Brief", fn: view() };
})();
