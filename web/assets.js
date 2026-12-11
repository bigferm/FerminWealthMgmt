// Assets screen: manual assets and liabilities (home, vehicle, private holding, wallet, loan, mortgage) with growth assumptions.
// They roll into net worth and show on Portfolio as "manual" accounts. Loaded before app.js; uses app.js globals at call time.
(() => {
  const put = (path, body) => api(path, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  const ASSET_KINDS = [["home", "Home"], ["vehicle", "Vehicle"], ["private", "Private holding"], ["wallet", "Crypto wallet"], ["other_asset", "Other asset"]];
  const LIAB_KINDS = [["loan", "Loan"], ["mortgage", "Mortgage"], ["other_liability", "Other liability"]];
  const KIND = Object.fromEntries([...ASSET_KINDS, ...LIAB_KINDS]);
  const GLYPH = { home: "⌂", vehicle: "▣", private: "◈", wallet: "◎", other_asset: "◇", loan: "⊖", mortgage: "⌂", other_liability: "⊖" };
  const today = () => new Date().toISOString().slice(0, 10);
  const fmtDate = s => { const d = new Date(s + "T12:00:00"); return isNaN(d) ? s : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }); };
  const S = { data: null, nw: null };

  const assume = it => it.category === "asset"
    ? (it.growth_pct != null ? `${it.growth_pct >= 0 ? "+" : "−"}${Math.abs(it.growth_pct)}% a year` : "No growth assumed")
    : [it.apr_pct != null ? `${it.apr_pct}% APR` : null, it.monthly_payment ? `${usd(it.monthly_payment)}/mo payment` : null].filter(Boolean).join(", ") || "No payoff assumed";
  const changed = () => { if (typeof accountsChanged === "function") accountsChanged(); else state.summary = null; };

  // ---------- modal ----------
  let modalOpener = null;
  function closeModal() { const m = $(".scrim.as-scrim"); if (!m) return; m.remove(); if (modalOpener && document.contains(modalOpener)) modalOpener.focus({ preventScroll: true }); modalOpener = null; }
  function openModal(html, onReady) {
    modalOpener = document.activeElement;
    const sc = document.createElement("div"); sc.className = "scrim as-scrim"; sc.innerHTML = `<div class="modal as-modal" role="dialog" aria-modal="true">${html}</div>`;
    document.body.append(sc);
    const modal = sc.firstElementChild;
    sc.addEventListener("click", e => { if (e.target === sc) closeModal(); });
    modal.addEventListener("keydown", e => {
      if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); closeModal(); }
      if (e.key === "Tab") { const f = [...modal.querySelectorAll("button, input, select, textarea, a[href]")].filter(x => !x.disabled && x.offsetParent !== null); if (!f.length) return; const a = f[0], z = f[f.length - 1]; if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); } }
    });
    onReady(modal);
    return modal;
  }

  function editor(item, after) {
    const editing = !!item, kind0 = item?.kind || "home";
    const opts = `<optgroup label="Assets">${ASSET_KINDS.map(([k, l]) => `<option value="${k}" ${k === kind0 ? "selected" : ""}>${l}</option>`).join("")}</optgroup><optgroup label="Liabilities (money you owe)">${LIAB_KINDS.map(([k, l]) => `<option value="${k}" ${k === kind0 ? "selected" : ""}>${l}</option>`).join("")}</optgroup>`;
    openModal(`<h2 id="as-mt">${editing ? "Edit" : "Add"} ${editing ? esc(item.name) : "an asset or loan"} <button class="ghost small" type="button" data-x aria-label="Close">Close</button></h2>
      <form id="as-form" class="stack" novalidate aria-labelledby="as-mt">
        <label class="fld"><span>Type</span><select class="f" name="kind">${opts}</select></label>
        <label class="fld"><span>Name</span><input class="f" name="name" maxlength="80" required value="${esc(item?.name || "")}" placeholder="House, Tesla, Ledger wallet" autocomplete="off"></label>
        <div class="as-two"><label class="fld"><span id="as-vl">Current value</span><input class="f" name="value" type="number" inputmode="decimal" min="0" step="any" required value="${item ? item.value : ""}" placeholder="0"></label>
          <label class="fld"><span>As of</span><input class="f" name="as_of" type="date" required value="${item?.as_of || today()}" max="${today()}"></label></div>
        <div class="as-two as-asset"><label class="fld"><span>Growth per year, % <span class="dim">(optional)</span></span><input class="f" name="growth_pct" type="number" inputmode="decimal" step="any" min="-50" max="100" value="${item?.growth_pct ?? ""}" placeholder="3"></label><p class="dim small as-hint">Used to estimate today's value from the date you entered it. Leave blank for no growth. An assumption, not an appraisal.</p></div>
        <div class="as-two as-liab"><label class="fld"><span>Interest rate (APR), % <span class="dim">(optional)</span></span><input class="f" name="apr_pct" type="number" inputmode="decimal" step="any" min="0" max="100" value="${item?.apr_pct ?? ""}" placeholder="6.5"></label>
          <label class="fld"><span>Monthly payment <span class="dim">(optional)</span></span><input class="f" name="monthly_payment" type="number" inputmode="decimal" step="any" min="0" value="${item?.monthly_payment ?? ""}" placeholder="2100"></label>
          <p class="dim small as-hint">Enter the amount you owe as a positive number. With a payment, the balance is projected down from the as-of date and stops at zero.</p></div>
        <label class="fld"><span>Notes <span class="dim">(optional)</span></span><input class="f" name="notes" maxlength="500" value="${esc(item?.notes || "")}"></label>
        <div id="as-err" role="alert"></div>
        <div class="conn-actions"><button class="btn" type="submit">${editing ? "Save changes" : "Add"}</button><button class="ghost" type="button" data-x>Cancel</button></div>
      </form>`, modal => {
      const f = $("#as-form", modal), sync = () => {
        const liab = LIAB_KINDS.some(([k]) => k === f.kind.value);
        modal.querySelectorAll(".as-asset").forEach(e => e.classList.toggle("hidden", liab)); modal.querySelectorAll(".as-liab").forEach(e => e.classList.toggle("hidden", !liab));
        $("#as-vl", modal).textContent = liab ? "Amount owed" : "Current value";
      };
      f.kind.addEventListener("change", sync); sync();
      modal.querySelectorAll("[data-x]").forEach(b => b.addEventListener("click", closeModal));
      f.name.focus();
      f.addEventListener("submit", async e => {
        e.preventDefault();
        const err = $("#as-err", modal), liab = LIAB_KINDS.some(([k]) => k === f.kind.value), num = n => (f[n].value === "" ? null : +f[n].value);
        err.innerHTML = "";
        if (!f.name.value.trim()) { err.innerHTML = msg("Give it a name.", "err"); f.name.focus(); return; }
        if (f.value.value === "" || !(+f.value.value >= 0)) { err.innerHTML = msg(liab ? "Enter the amount you owe, zero or more." : "Enter a value, zero or more.", "err"); f.value.focus(); return; }
        const body = { name: f.name.value.trim(), kind: f.kind.value, value: +f.value.value, as_of: f.as_of.value || today(), notes: f.notes.value, growth_pct: liab ? null : num("growth_pct"), apr_pct: liab ? num("apr_pct") : null, monthly_payment: liab ? num("monthly_payment") : null };
        const btn = f.querySelector("[type=submit]"), old = btn.textContent; btn.disabled = true; btn.textContent = "Saving…";
        try { editing ? await put(`/api/assets/${item.id}`, body) : await post("/api/assets", body); closeModal(); changed(); toast(editing ? "Saved." : `${body.name} added to your net worth.`); announce(editing ? "Saved" : "Added"); after(); }
        catch (er) { err.innerHTML = msg(esc(friendly(er)), "err"); btn.disabled = false; btn.textContent = old; }
      });
    });
  }
  function confirmDelete(item, after) {
    openModal(`<h2 id="as-dt">Delete ${esc(item.name)}? </h2><p class="dim">It will be removed from your net worth and from Portfolio. You can add it again later.</p>
      <div id="as-err" role="alert"></div><div class="conn-actions"><button class="btn as-danger" type="button" id="as-del">Delete</button><button class="ghost" type="button" data-x>Keep it</button></div>`, modal => {
      modal.setAttribute("aria-labelledby", "as-dt");
      modal.querySelector("[data-x]").addEventListener("click", closeModal); modal.querySelector("[data-x]").focus();
      $("#as-del", modal).addEventListener("click", async e => { e.currentTarget.disabled = true; try { await del(`/api/assets/${item.id}`); closeModal(); changed(); toast(`${item.name} deleted.`); announce("Deleted"); after(); } catch (er) { e.currentTarget.disabled = false; $("#as-err", modal).innerHTML = msg(esc(friendly(er)), "err"); } });
    });
  }

  // ---------- lists ----------
  const row = it => `<tr><td><span class="as-k" aria-hidden="true">${GLYPH[it.kind] || "◇"}</span><b>${esc(it.name)}</b><div class="dim small">${esc(KIND[it.kind] || it.kind)}${it.notes ? ` &middot; ${esc(it.notes)}` : ""}</div></td>
    <td class="r num ${it.category === "liability" ? "down" : ""}">${it.category === "liability" ? "−" : ""}${usd(it.current_value)}<div class="dim small">entered ${usd(it.value)}, ${esc(fmtDate(it.as_of))}</div></td>
    <td class="as-as"><span class="small">${esc(assume(it))}</span></td>
    <td class="r as-acts"><button class="ghost small" type="button" data-edit="${it.id}" aria-label="Edit ${esc(it.name)}">Edit</button><button class="ghost small" type="button" data-del="${it.id}" aria-label="Delete ${esc(it.name)}">Delete</button></td></tr>`;
  const table = (items, title, empty) => items.length ? `<div class="tbl-wrap-x"><table class="as-tbl"><caption class="sr">${title}</caption><thead><tr><th scope="col">Name</th><th scope="col" class="r">${title === "Liabilities" ? "Owed today" : "Value today"}</th><th scope="col">Assumption</th><th scope="col" class="r"><span class="sr">Actions</span></th></tr></thead><tbody>${items.map(row).join("")}</tbody></table></div>` : `<div class="empty"><p class="dim">${empty}</p></div>`;

  function bridge(s, t) {
    const manual = t.net, conn = s.net_worth - manual, tot = Math.abs(conn) + Math.abs(manual) || 1;
    return `<div class="as-bridge"><div class="as-bar" role="img" aria-label="Net worth ${usd(s.net_worth)}: connected accounts ${usd(conn)} plus manual items ${usd(manual)}"><i class="c" style="width:${Math.abs(conn) / tot * 100}%"></i><i class="m" style="width:${Math.abs(manual) / tot * 100}%"></i></div>
      <div class="as-eq"><span><i class="c" aria-hidden="true"></i>Connected accounts <b class="num">${usd(conn)}</b></span><span aria-hidden="true">+</span><span><i class="m" aria-hidden="true"></i>Manual items <b class="num ${manual < 0 ? "down" : ""}">${usd(manual)}</b></span><span aria-hidden="true">=</span><span>Net worth <b class="num as-nw">${usd(s.net_worth)}</b></span></div></div>`;
  }

  function view() {
    return async () => {
      const v = $("#view");
      const [d, s] = await Promise.all([api("/api/assets"), summary(true)]);
      S.data = d;
      const assets = d.items.filter(i => i.category === "asset"), liabs = d.items.filter(i => i.category === "liability");
      v.innerHTML = `${vhead("Assets", "homes, vehicles, private holdings and loans you track by hand")}<div class="as-root">
        ${d.items.length ? `<div class="grid g-4">
          <div class="panel kpi"><div class="label">Manual assets</div><div class="value num">${usd(d.totals.assets)}</div><div class="sub dim">${assets.length} item${assets.length === 1 ? "" : "s"}</div></div>
          <div class="panel kpi"><div class="label">Liabilities</div><div class="value num ${d.totals.liabilities < 0 ? "down" : ""}">${usd(d.totals.liabilities)}</div><div class="sub dim">${liabs.length} item${liabs.length === 1 ? "" : "s"}</div></div>
          <div class="panel kpi"><div class="label">Net manual</div><div class="value num ${d.totals.net < 0 ? "down" : ""}">${usd(d.totals.net)}</div><div class="sub dim">added to net worth</div></div>
          <div class="panel kpi hero"><div class="label">Net worth now</div><div class="value num">${usd(s.net_worth)}</div><div class="sub dim">connected accounts and manual items</div></div></div>
          <div class="panel"><h2 class="panel-h">How it adds up <span class="small dim">changes the moment you save</span></h2>${bridge(s, d.totals)}</div>` : ""}
        <div class="as-bar-h"><p class="dim as-lede">Track what no broker or bank reports. Each item appears on <a class="link" href="#portfolio">Portfolio</a> as a <span class="tag">manual</span> account and counts in net worth. Manual items are left out of Rebalance and of the cash allocation.</p><button class="btn lg" type="button" id="as-add">Add an asset or loan</button></div>
        ${d.items.length ? `<section class="panel" aria-labelledby="as-h1"><h2 class="panel-h" id="as-h1">Assets</h2>${table(assets, "Assets", "No assets yet.")}</section>
          <section class="panel" aria-labelledby="as-h2"><h2 class="panel-h" id="as-h2">Liabilities</h2>${table(liabs, "Liabilities", "No loans or mortgages yet.")}</section>`
          : `<div class="panel empty-state"><h2>Nothing tracked by hand yet</h2><p>Add the things that make up your net worth but never show up in a brokerage login: your home and mortgage, a car, a stake in a private company, a hardware wallet, a personal loan.</p>
            <div class="as-ex">${[["Home", "$420,000, grows 3% a year"], ["Mortgage", "$310,000 at 6.1%, $2,100 a month"], ["Hardware wallet", "$18,000, no growth assumed"]].map(([a, b]) => `<span class="tag">${a}: ${b}</span>`).join("")}</div>
            <button class="btn" type="button" data-addfirst>Add your first item</button></div>`}
        <p class="fx-disc">${esc(d.disclaimer || "Values are estimates you provide, projected with the assumptions shown. Not an appraisal or advice.")}</p></div>`;
      const root = $(".as-root", v), reload = () => render();
      root.addEventListener("click", e => {
        if (e.target.closest("#as-add, [data-addfirst]")) return editor(null, reload);
        const ed = e.target.closest("[data-edit]"), dl = e.target.closest("[data-del]");
        if (ed) editor(S.data.items.find(i => i.id === +ed.dataset.edit), reload);
        if (dl) confirmDelete(S.data.items.find(i => i.id === +dl.dataset.del), reload);
      });
    };
  }
  (window.EXTRA_VIEWS ||= {}).assets = { title: "Assets", fn: view() };
})();
