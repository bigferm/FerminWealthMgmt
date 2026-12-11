// Alerts: top-bar bell with unread badge, the alerts panel (drawer style), the Alerts screen with its rules editor,
// and sync health (top-bar status dot with tooltip, plus the "Sync status" panel on Connect accounts).
// Loaded before app.js; uses app.js globals ($, api, post, esc, ago, vhead, toast, announce, FC ...) only at call time.
// Both the bell and the screen poll /api/alerts every 2 minutes and update in place: no skeleton, no re-render of unchanged cards.
const Alerts = (() => {
  const POLL_MS = 120_000;
  const SEV = { critical: { label: "Critical", plural: "Critical", glyph: "◆", rank: 0 }, warn: { label: "Warning", plural: "Warnings", glyph: "▲", rank: 1 }, info: { label: "Info", plural: "Info", glyph: "●", rank: 2 } };
  const RULES = { price_move: "Big price move", concentration: "Concentration", allocation_drift: "Allocation drift", cash_drag: "Cash drag", sync_health: "Sync health", large_transaction: "Large transaction", new_high: "New high", drawdown: "Drawdown", milestone: "Milestone" };
  const put = (path, body) => api(path, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  const A = { all: [], loaded: false, sig: "", open: false, opener: null, subs: new Set(), showDismissed: false };
  const active = () => A.all.filter(a => !a.dismissed && !a.resolved);
  const sevOf = a => SEV[a.severity] || SEV.info;
  const whenText = a => { const t = Date.parse(a.last_seen || a.created_at); return t ? `${ago(t)} ago` : ""; };

  // ---- keyed in-place list: reuse nodes, only touch what changed, so focus, scroll and hover survive a refresh ----
  function reconcile(box, items, fresh) {
    const have = new Map([...box.children].map(el => [el.dataset.k, el]));
    items.forEach((it, i) => {
      let el = have.get(it.key); have.delete(it.key);
      if (!el) { el = document.createElement("div"); el.dataset.k = it.key; if (fresh) el.classList.add("al-new"); }
      el.className = `al-item ${it.cls || ""}${el.classList.contains("al-new") ? " al-new" : ""}`.trim();
      if (el._h !== it.html) { el.innerHTML = it.html; el._h = it.html; }
      if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
    });
    have.forEach(el => el.remove());
  }

  const card = a => {
    const s = sevOf(a);
    return `<article class="al-card sev-${esc(a.severity)}${a.dismissed ? " dismissed" : ""}" aria-labelledby="al-t-${a.id}">
      <div class="al-top"><span class="al-sev"><span aria-hidden="true">${s.glyph}</span> ${s.label}</span><span class="dim small">${esc(whenText(a))}</span></div>
      <h4 class="al-title" id="al-t-${a.id}">${esc(a.title)}</h4>
      <p class="al-msg">${esc(a.message)}</p>
      <div class="al-foot"><span class="tag">${esc(RULES[a.rule] || a.rule)}</span>
        ${a.dismissed ? '<span class="dim small">Dismissed</span>' : `<button class="ghost small" type="button" data-dismiss="${a.id}" aria-label="Dismiss alert: ${esc(a.title)}">Dismiss</button>`}</div></article>`;
  };
  // grouped by severity, critical first; each group has a heading and its cards
  function itemsFor(list) {
    const out = [];
    Object.keys(SEV).forEach(k => {
      const rows = list.filter(a => a.severity === k); if (!rows.length) return;
      out.push({ key: "h-" + k, cls: "al-gh", html: `<h3 class="al-group sev-${k}"><span aria-hidden="true">${SEV[k].glyph}</span> ${SEV[k].plural} <span class="num dim">${rows.length}</span></h3>` });
      rows.forEach(a => out.push({ key: "a-" + a.id, html: card(a) }));
    });
    return out;
  }

  // ---- data ----
  async function refresh({ quiet = true } = {}) {
    const d = await api("/api/alerts?include_dismissed=true&limit=200", { quiet });
    const sig = d.alerts.map(a => `${a.id}:${a.dismissed ? 1 : 0}:${a.resolved ? 1 : 0}:${a.last_seen}`).join("|");
    const before = active().length, first = !A.loaded;
    A.loaded = true;
    if (sig === A.sig) return d;
    A.all = d.alerts; A.sig = sig; A.disclaimer = d.disclaimer;
    const now = active().length;
    paintBell();
    if (!first && now > before) announce(`${now - before} new alert${now - before > 1 ? "s" : ""}`);
    A.subs.forEach(fn => fn(!first));
    return d;
  }
  function paintBell() {
    const list = active(), n = list.length, bell = $("#bell"), badge = $("#bell-n");
    if (!bell) return;
    const top = list.reduce((m, a) => Math.min(m, sevOf(a).rank), 3);
    badge.textContent = n > 99 ? "99+" : String(n);
    badge.classList.toggle("hidden", !n);
    badge.className = `bell-n ${n ? "sev-" + (["critical", "warn", "info"][top]) : "hidden"}`;
    bell.setAttribute("aria-label", n ? `Alerts, ${n} unread${top === 0 ? ", including critical" : ""}` : "Alerts, none unread");
    document.title = document.title.replace(/^\(\d+\) /, "");
    if (n) document.title = `(${n}) ${document.title}`;
  }
  async function dismiss(id, btn) {
    const btns = [...(btn?.closest(".al-list")?.querySelectorAll("[data-dismiss]") || [])], at = btns.indexOf(btn);
    const target = btns[at + 1] || btns[at - 1]; // move focus to a neighbouring card before this one disappears
    if (btn) btn.disabled = true;
    try {
      await post(`/api/alerts/${id}/dismiss`);
      const a = A.all.find(x => x.id === id); if (a) a.dismissed = true;
      A.sig = ""; paintBell(); A.subs.forEach(fn => fn(false));
      announce("Alert dismissed");
      (target || (A.open ? $("#alerts-close") : $("#view")))?.focus?.({ preventScroll: true });
    } catch (e) { if (btn) btn.disabled = false; toast(`Couldn't dismiss. ${friendly(e)}`); }
  }
  async function evaluateNow(btn) {
    const old = btn?.textContent;
    if (btn) { btn.disabled = true; btn.textContent = "Checking…"; btn.setAttribute("aria-busy", "true"); }
    try {
      const r = await post("/api/alerts/evaluate");
      await refresh({ quiet: false });
      const n = r.fired?.length || 0;
      toast(n ? `Checked every rule: ${n} new alert${n > 1 ? "s" : ""}.` : "Checked every rule: nothing new.");
      announce(n ? `${n} new alerts` : "No new alerts");
    } catch (e) { toast(`Couldn't check the rules. ${friendly(e)}`); }
    finally { if (btn) { btn.disabled = false; btn.textContent = old; btn.removeAttribute("aria-busy"); } }
  }
  document.addEventListener("click", e => {
    const b = e.target.closest("[data-dismiss]"); if (b) dismiss(+b.dataset.dismiss, b);
  });

  // ---- the panel ----
  const panel = () => $("#alerts-panel");
  function paintPanel(animate) {
    const box = $("#alerts-body"); if (!box || !A.open) return;
    const list = active();
    if (!box.querySelector(".al-list")) box.innerHTML = `<div class="al-list" aria-live="off"></div><div class="al-empty hidden"></div>
      <div class="al-pfoot"><button type="button" class="linkish" id="alerts-rules-link">Edit alert rules <span aria-hidden="true">&rarr;</span></button><p class="fx-disc"></p></div>`;
    const lst = box.querySelector(".al-list"), empty = box.querySelector(".al-empty");
    reconcile(lst, itemsFor(list), animate);
    empty.classList.toggle("hidden", !!list.length);
    if (!list.length) empty.innerHTML = `<p><b>You're all clear</b></p><p class="dim">No active alerts. The rules are checked every hour, or press Evaluate now.</p>`;
    box.querySelector(".fx-disc").textContent = A.disclaimer || "Alerts are informational flags, not recommendations.";
    const link = $("#alerts-rules-link"); if (link && !link._w) { link._w = 1; link.addEventListener("click", () => { close(false); go("alerts"); }); }
    $("#alerts-title").innerHTML = `Alerts <span class="num dim">${list.length || ""}</span>`;
  }
  function open() {
    if (A.open) return;
    if (typeof closeDrawer === "function") closeDrawer();
    A.opener = document.activeElement; A.open = true;
    panel().classList.remove("hidden"); $("#bell").setAttribute("aria-expanded", "true");
    $("#alerts-body").innerHTML = "";
    paintPanel(false);
    if (!A.loaded) { $("#alerts-body").innerHTML = skel(3); refresh({ quiet: false }).then(() => paintPanel(false)).catch(e => { $("#alerts-body").innerHTML = `<div class="fx-err" role="alert"><span class="down">Couldn't load alerts.</span> <span class="dim">${esc(friendly(e))}</span></div>`; }); }
    $("#alerts-close").focus({ preventScroll: true });
  }
  function close(restore = true) {
    if (!A.open) return false;
    A.open = false; panel().classList.add("hidden"); $("#bell").setAttribute("aria-expanded", "false");
    if (restore && A.opener && document.contains(A.opener) && A.opener !== document.body) A.opener.focus({ preventScroll: true });
    A.opener = null; return true;
  }
  const toggle = () => (A.open ? close() : open());
  A.subs.add(animate => paintPanel(animate));

  // ---- Alerts screen: active alerts, then the rules editor ----
  const UNIT_SHORT = { "% per day": "% per day", "% of assets": "% of assets", "percentage points": "pts", "% of invested accounts": "% of invested", "x median transaction": "x median", "% above previous peak": "% above peak", "% below peak": "% below peak", dollars: "$" };
  let rulesState = null; // { server: [...], draft: {key: {enabled, threshold}} }
  function view() {
    return async () => {
      const v = $("#view");
      v.innerHTML = `${vhead("Alerts", "informational flags on your own numbers, never advice")}
        <div class="al-cols">
          <section class="panel" aria-labelledby="al-h1"><h2 class="panel-h" id="al-h1">Active alerts <span class="tools"><button type="button" class="chip" id="al-show" aria-pressed="false">Show dismissed</button><button type="button" class="btn" id="al-eval">Evaluate now</button></span></h2>
            <div id="al-scr"></div></section>
          <section class="panel" aria-labelledby="al-h2"><h2 class="panel-h" id="al-h2">Alert rules <span class="small dim" id="al-dirty" role="status"></span></h2><div id="al-rules"></div></section>
        </div><p class="fx-disc fx-foot" id="al-disc"></p>`;
      const box = $("#al-scr", v), rules = $("#al-rules", v), disc = $("#al-disc", v);
      const paint = animate => {
        const list = A.showDismissed ? A.all.filter(a => !a.resolved) : active();
        if (!box.querySelector(".al-list")) box.innerHTML = `<div class="al-list"></div><div class="al-empty hidden"></div>`;
        reconcile(box.querySelector(".al-list"), itemsFor(list), animate);
        const emp = box.querySelector(".al-empty");
        emp.classList.toggle("hidden", !!list.length);
        if (!list.length) emp.innerHTML = emptyBlock("You're all clear", "No active alerts right now. Rules are checked every hour.", "");
        disc.textContent = A.disclaimer || "";
      };
      const sub = a => { if (!document.body.contains(box)) { A.subs.delete(sub); return; } paint(a); };
      A.subs.add(sub);
      $("#al-show", v).addEventListener("click", e => { A.showDismissed = !A.showDismissed; e.currentTarget.setAttribute("aria-pressed", A.showDismissed); e.currentTarget.classList.toggle("on", A.showDismissed); paint(false); });
      $("#al-eval", v).addEventListener("click", e => evaluateNow(e.currentTarget));
      $("#al-show", v).classList.toggle("on", A.showDismissed); $("#al-show", v).setAttribute("aria-pressed", A.showDismissed);
      if (!A.loaded) box.innerHTML = skel(3);
      const loadAlerts = () => refresh({ quiet: false }).then(() => paint(false)).catch(e => { box.innerHTML = `<div class="fx-err" role="alert"><span class="down">Couldn't load alerts.</span> <span class="dim">${esc(friendly(e))}</span> <button class="ghost small" type="button">Retry</button></div>`; box.querySelector("button").addEventListener("click", () => { box.innerHTML = skel(3); loadAlerts(); }); });
      if (A.loaded) paint(false); else loadAlerts();
      await FC.load(rules, () => api("/api/alerts/rules"), (b, d) => drawRules(b, d), false);
    };
  }

  function drawRules(box, d) {
    rulesState = { server: d.rules, draft: Object.fromEntries(d.rules.map(r => [r.key, { enabled: r.enabled, threshold: r.threshold }])) };
    box.innerHTML = `<p class="dim small al-rhelp">Each rule fires once, then stays quiet until the condition clears. Thresholds are yours to tune; the default is shown beside each one.</p>
      <div class="al-rules">${d.rules.map(r => `<div class="al-rule" data-rule="${esc(r.key)}">
        <button type="button" role="switch" class="al-sw" aria-checked="${r.enabled}" aria-label="${esc(r.label)} alert, ${r.enabled ? "on" : "off"}"><i></i></button>
        <div class="al-rt"><b>${esc(r.label)}</b><span class="dim small">${esc(r.description)}${r.key === "allocation_drift" ? ' Needs targets from <a class="link" href="#rebalance">Rebalance</a>.' : ""}</span></div>
        ${r.threshold == null ? `<span class="dim small al-nothr">No threshold</span>` : `<label class="al-thr"><span class="sr">${esc(r.label)} threshold, ${esc(r.unit)}</span>
          <input class="f num" type="number" inputmode="decimal" min="0" step="any" value="${r.threshold}" data-thr="${esc(r.key)}"><span class="dim small">${esc(UNIT_SHORT[r.unit] || r.unit)}</span></label>
          <button type="button" class="linkish al-def" data-def="${esc(r.key)}" aria-label="Reset ${esc(r.label)} to default ${r.default_threshold}">default ${r.default_threshold}</button>`}
      </div>`).join("")}</div>
      <div id="al-msg"></div>
      <div class="al-save"><button type="button" class="btn" id="al-save" disabled>Save rules</button><button type="button" class="ghost" id="al-discard" disabled>Discard changes</button></div>`;
    const dirty = () => rulesState.server.filter(r => { const x = rulesState.draft[r.key]; return x.enabled !== r.enabled || (r.threshold != null && Number(x.threshold) !== r.threshold); });
    const sync = () => {
      const n = dirty().length, bad = box.querySelector("input:invalid, input[aria-invalid=true]");
      $("#al-save", box).disabled = !n || !!bad; $("#al-discard", box).disabled = !n;
      const lbl = $("#al-dirty"); if (lbl) lbl.textContent = n ? `${n} unsaved change${n > 1 ? "s" : ""}` : "";
    };
    box.addEventListener("click", e => {
      const sw = e.target.closest(".al-sw"), df = e.target.closest("[data-def]");
      if (sw) { const k = sw.closest(".al-rule").dataset.rule, r = rulesState.server.find(x => x.key === k); const on = sw.getAttribute("aria-checked") !== "true"; rulesState.draft[k].enabled = on; sw.setAttribute("aria-checked", on); sw.setAttribute("aria-label", `${r.label} alert, ${on ? "on" : "off"}`); sw.closest(".al-rule").classList.toggle("off", !on); sync(); }
      if (df) { const k = df.dataset.def, r = rulesState.server.find(x => x.key === k), inp = box.querySelector(`[data-thr="${k}"]`); inp.value = r.default_threshold; inp.dispatchEvent(new Event("input", { bubbles: true })); }
    });
    box.querySelectorAll(".al-rule").forEach(row => { const r = rulesState.server.find(x => x.key === row.dataset.rule); row.classList.toggle("off", !r.enabled); });
    box.addEventListener("input", e => {
      const i = e.target.closest("[data-thr]"); if (!i) return;
      const ok = i.value !== "" && Number(i.value) >= 0 && isFinite(Number(i.value));
      i.setAttribute("aria-invalid", ok ? "false" : "true");
      rulesState.draft[i.dataset.thr].threshold = ok ? Number(i.value) : i.value;
      $("#al-msg", box).innerHTML = ok ? "" : msg("Enter a number that is zero or more.", "err");
      sync();
    });
    $("#al-discard", box).addEventListener("click", () => drawRules(box, { rules: rulesState.server }));
    $("#al-save", box).addEventListener("click", async e => {
      const b = e.currentTarget, body = {};
      dirty().forEach(r => { const x = rulesState.draft[r.key]; body[r.key] = { enabled: x.enabled, ...(r.threshold != null ? { threshold: Number(x.threshold) } : {}) }; });
      b.disabled = true; b.textContent = "Saving…";
      try { const res = await put("/api/alerts/rules", body); toast("Alert rules saved."); drawRules(box, res); await refresh({ quiet: false }).catch(() => {}); }
      catch (err) { b.textContent = "Save rules"; $("#al-msg", box).innerHTML = msg(esc(friendly(err)), "err"); sync(); }
    });
  }

  // ---- bell, keys, polling ----
  // Esc closes the panel first; capture phase so the generic handler (registered later) does not also run
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && A.open && !document.querySelector(".scrim, .tour")) { e.stopImmediatePropagation(); close(); }
    else if ((e.key === "a" || e.key === "A") && !e.metaKey && !e.ctrlKey && !e.altKey && !e.target.matches?.("input, select, textarea") && !document.querySelector(".scrim")) { e.preventDefault(); toggle(); }
  });
  function init() {
    $("#bell").addEventListener("click", toggle);
    $("#alerts-close").addEventListener("click", () => close());
    $("#alerts-eval").addEventListener("click", e => evaluateNow(e.currentTarget));
    refresh().catch(() => {});
    setInterval(() => refresh().catch(() => {}), POLL_MS);
  }
  return { init, open, close, toggle, refresh, view, get unread() { return active().length; } };
})();

// ---------- sync health: top-bar dot and the Connect accounts panel ----------
const Health = (() => {
  const LABEL = { ok: "Synced", stale: "Stale", error: "Error" };
  const WORD = { ok: "OK", stale: "Stale", error: "Needs fixing" };
  let overall = null, hideTimer;
  const paint = () => {
    const btn = $("#health-btn"), tip = $("#health-tip"); if (!btn || !overall) return;
    const st = overall.status || "ok", c = overall.counts || {};
    btn.dataset.status = st; $("#health-lbl").textContent = LABEL[st] || "Sync";
    const issues = (overall.issues || []).slice(0, 3);
    const text = `${overall.message}${issues.length ? " " + issues.map(i => `${i.connector}: ${i.message}${i.fix_hint ? " Fix: " + i.fix_hint : ""}`).join(" ") : ""}`;
    btn.setAttribute("aria-label", `Sync health: ${WORD[st]}. ${text}`);
    tip.innerHTML = `<b class="th-${st}">${LABEL[st]}</b><span>${esc(overall.message)}</span>
      <span class="dim">${c.ok || 0} ok · ${c.stale || 0} stale · ${c.error || 0} error${overall.demo ? " · demo data" : ""}</span>
      ${issues.map(i => `<span class="th-i"><b>${esc(i.connector)}</b> ${esc(i.message)}${i.fix_hint ? `<br><span class="dim">${esc(i.fix_hint)}</span>` : ""}</span>`).join("")}
      <span class="dim">Click for details</span>`;
  };
  async function poll() { try { overall = await api("/api/health/overall", { quiet: true }); paint(); } catch (_) { /* keep the last known state */ } }
  const showTip = () => { clearTimeout(hideTimer); $("#health-tip").classList.remove("hidden"); };
  const hideTip = () => { hideTimer = setTimeout(() => $("#health-tip").classList.add("hidden"), 120); };

  function init() {
    const b = $("#health-btn"), tip = $("#health-tip");
    b.addEventListener("mouseenter", showTip); b.addEventListener("focus", showTip);
    b.addEventListener("mouseleave", hideTip); b.addEventListener("blur", hideTip);
    tip.addEventListener("mouseenter", showTip); tip.addEventListener("mouseleave", hideTip);
    b.addEventListener("keydown", e => { if (e.key === "Escape") { tip.classList.add("hidden"); } });
    b.addEventListener("click", () => { tip.classList.add("hidden"); go("settings"); setTimeout(() => document.getElementById("sync-health")?.scrollIntoView({ behavior: FC.reduced ? "auto" : "smooth", block: "start" }), 700); });
    poll(); setInterval(poll, 120_000);
  }

  // per-account freshness for the Connect accounts screen
  const badge = st => `<span class="hl-badge ${st}"><span aria-hidden="true">${st === "ok" ? "●" : st === "stale" ? "◐" : "◆"}</span> ${LABEL[st] || st}</span>`;
  const ageText = a => a.source === "manual" ? "entered by hand" : a.last_success ? `${a.age_hours != null && a.age_hours < 0.05 ? "just now" : ago(Date.parse(a.last_success)) + " ago"}` : "never";
  function drawPanel(box, d) {
    const rows = d.accounts || [], c = { ok: 0, stale: 0, error: 0 };
    rows.forEach(a => { c[a.status] = (c[a.status] || 0) + 1; });
    const worst = c.error ? "error" : c.stale ? "stale" : "ok";
    const reauth = (d.connectors || []).filter(x => x.reauth);
    box.innerHTML = `<div class="hl-sum">${badge(worst)} <span>${c.ok} up to date${c.stale ? `, <b class="amber">${c.stale} stale</b>` : ""}${c.error ? `, <b class="down">${c.error} failing</b>` : ""}</span>
        <span class="dim small">Stale after ${d.stale_after_hours} hours without a successful sync</span></div>
      ${reauth.map(x => { const r = x.reauth, pctUsed = Math.max(0, Math.min(100, (1 - r.days_remaining / r.cycle_days) * 100)); return `<div class="hl-reauth"><div class="hl-rh"><b>${esc(x.connector)} login</b><span class="num ${r.days_remaining < 2 ? "amber" : "dim"}">${r.days_remaining > 0 ? r.days_remaining.toFixed(1) + " days left" : "expired"}</span></div><div class="bar" role="img" aria-label="${esc(x.connector)} login: ${Math.max(0, r.days_remaining).toFixed(1)} of ${r.cycle_days} days left"><i style="width:${pctUsed}%"></i></div></div>`; }).join("")}
      <table class="hl-tbl"><caption class="sr">Sync status by account</caption><thead><tr><th scope="col">Account</th><th scope="col">Status</th><th scope="col">Last sync</th><th scope="col">What to do</th></tr></thead><tbody>
      ${rows.map(a => `<tr><td><b>${esc(a.institution)}</b> <span class="dim">${esc(a.name)}</span></td><td>${badge(a.status)}</td><td class="num dim">${esc(ageText(a))}</td>
        <td class="hl-fix">${a.status === "ok" ? '<span class="dim">Nothing to do</span>' : `${esc(a.message)} <span class="hl-hint">${esc(a.fix_hint || "")}</span>`}</td></tr>`).join("")}</tbody></table>
      ${d.disclaimer ? "" : ""}`;
  }
  function mountPanel(box) {
    if (!box) return;
    box.innerHTML = `<section class="panel" aria-labelledby="hl-h"><h2 class="panel-h" id="hl-h">Sync status <span class="tools"><button class="ghost small" type="button" id="hl-refresh">Refresh now</button></span></h2><div id="hl-body"></div></section>`;
    const body = $("#hl-body", box), load = soft => FC.load(body, () => api("/api/health"), drawPanel, soft);
    $("#hl-refresh", box).addEventListener("click", async e => {
      const b = e.currentTarget; b.disabled = true; b.textContent = "Refreshing…";
      try { await api("/api/refresh", { method: "POST" }); } catch (err) { toast(`Couldn't refresh. ${friendly(err)}`); }
      await load(true); poll(); b.disabled = false; b.textContent = "Refresh now";
    });
    return load(false);
  }
  return { init, poll, mountPanel };
})();

(window.EXTRA_VIEWS ||= {}).alerts = { title: "Alerts", fn: Alerts.view() };
window.addEventListener("DOMContentLoaded", () => { Alerts.init(); Health.init(); });
window.Alerts = Alerts; window.Health = Health;
