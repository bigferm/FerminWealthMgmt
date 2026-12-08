// The Nexus: a living night-sky scene. A vast luminous tree grows out of the horizon; every
// branch is a data stream (portfolio, markets, news, research, side income, cash flow) and each
// light at a branch tip is one item. Pulses of light travel from the tips down into the trunk
// as information "flows in". Pure canvas, no libraries.
const World = (() => {
  const STREAMS = [
    { key: "hustle", label: "SIDE INCOME", color: [120, 255, 190] },
    { key: "research", label: "RESEARCH", color: [150, 190, 255] },
    { key: "news", label: "NEWSWIRE", color: [200, 225, 255] },
    { key: "portfolio", label: "PORTFOLIO", color: [255, 214, 140] },
    { key: "markets", label: "MARKETS", color: [140, 235, 255] },
    { key: "cash", label: "CASH FLOW", color: [210, 170, 255] },
  ];
  const STREAM = Object.fromEntries(STREAMS.map(s => [s.key, s]));

  let bg, fx, bctx, fctx, W = 0, H = 0, dpr = 1;
  let stars = [], motes = [], pulses = [], nodes = [], tips = [], trunkBase = { x: 0, y: 0 };
  let staticLayer = null, focus = false, hover = null, t0 = performance.now(), frame = 0;
  let inset = 0;
  let items = { portfolio: [], markets: [], news: [], research: [], hustle: [], cash: [] };
  let onPick = () => {}, onArrive = () => {};

  // deterministic RNG so the tree keeps its shape between visits
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const lerp = (a, b, t) => a + (b - a) * t;
  const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

  function init(bgCanvas, fxCanvas, handlers = {}) {
    bg = bgCanvas; fx = fxCanvas; bctx = bg.getContext("2d"); fctx = fx.getContext("2d");
    onPick = handlers.onPick || onPick; onArrive = handlers.onArrive || onArrive; inset = handlers.inset || 0;
    addEventListener("resize", resize);
    fx.addEventListener("mousemove", e => { hover = pickTip(e.clientX, e.clientY); fx.style.cursor = hover && hover.item ? "pointer" : "default"; });
    fx.addEventListener("mouseleave", () => (hover = null));
    fx.addEventListener("click", () => hover && hover.item && onPick(hover.item));
    resize();
    requestAnimationFrame(loop);
  }

  function resize() {
    dpr = Math.min(devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight;
    for (const c of [bg, fx]) { c.width = W * dpr; c.height = H * dpr; c.style.width = W + "px"; c.style.height = H + "px"; }
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0); fctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    seed = 11;
    stars = Array.from({ length: Math.round((W * H) / 2600) }, () => ({
      x: rnd() * W, y: rnd() * H * 0.82, r: rnd() ** 3 * 1.6 + 0.25, p: rnd() * 6.28, s: 0.4 + rnd() * 1.6 }));
    motes = Array.from({ length: 70 }, () => newMote(true));
    grow();
  }

  function newMote(anywhere) {
    return { x: rnd() * W, y: anywhere ? rnd() * H : H * (0.78 + rnd() * 0.2), v: 0.08 + rnd() * 0.25, r: rnd() * 1.4 + 0.3, a: rnd() * 0.5 + 0.15, w: rnd() * 6.28 };
  }

  // ---------- tree ----------
  function grow() {
    seed = 1987; nodes = []; tips = [];
    const horizon = H * 0.86, cx = inset + (W - inset) / 2, trunkTop = horizon - H * 0.16;
    trunkBase = { x: cx, y: horizon };
    const root = { x: cx, y: horizon, parent: null, depth: 0, width: Math.max(10, W / 120), pts: [], stream: null };
    const top = mk(root, cx + (rnd() - 0.5) * 8, trunkTop, root.width * 0.75, null, 0.12);
    const spread = Math.min(W - inset, H * 1.9);
    STREAMS.forEach((s, i) => {
      const ang = lerp(-158, -22, i / (STREAMS.length - 1)) * Math.PI / 180;
      const len = spread * 0.105 * (0.92 + rnd() * 0.16);
      branch(top, ang, len, top.width * 0.62, 1, s.key);
    });
    // roots fanning along the horizon
    for (let k = 0; k < 14; k++) {
      const dir = k % 2 ? 1 : -1, reach = (0.08 + rnd() * 0.32) * (W - inset);
      let prev = root;
      for (let j = 1; j <= 3; j++) prev = mk(prev, cx + dir * reach * (j / 3), horizon + 2 + rnd() * 10 * j, root.width * 0.18 / j, null, 0.15);
    }
    // label each stream at the heart of its canopy
    for (const st of STREAMS) {
      const ts = tips.filter(t => t.stream === st.key), first = nodes.find(n => n.stream === st.key);
      const cxl = ts.reduce((a, t) => a + t.x, 0) / ts.length, cyl = ts.reduce((a, t) => a + t.y, 0) / ts.length;
      first.labelAt = { x: lerp(top.x, cxl, 0.78), y: lerp(top.y, cyl, 0.78) + 14 };
    }
    staticLayer = null;
  }

  function mk(parent, x, y, width, stream, bend = 0.25) {
    const n = { x, y, parent, depth: parent.depth + 1, width, stream, pts: [] };
    // curved segment from parent to n, sampled for drawing and for pulses to follow
    const mx = (parent.x + x) / 2, my = (parent.y + y) / 2, dx = x - parent.x, dy = y - parent.y;
    const cxp = mx - dy * (rnd() - 0.5) * bend * 2, cyp = my + dx * (rnd() - 0.5) * bend * 2;
    const steps = Math.max(4, Math.round(Math.hypot(dx, dy) / 7));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps, u = 1 - t;
      n.pts.push([u * u * parent.x + 2 * u * t * cxp + t * t * x, u * u * parent.y + 2 * u * t * cyp + t * t * y]);
    }
    nodes.push(n);
    return n;
  }

  function branch(from, ang, len, width, depth, stream) {
    const x = from.x + Math.cos(ang) * len, y = from.y + Math.sin(ang) * len;
    const n = mk(from, x, y, width, stream);
    if (depth >= 7 || len < 9) { n.tip = true; tips.push(n); return; }
    const kids = depth < 3 ? 3 : 2;
    for (let k = 0; k < kids; k++) {
      const off = (k - (kids - 1) / 2) * (0.38 + rnd() * 0.22) + (rnd() - 0.5) * 0.3;
      const upward = ang + off + (-Math.PI / 2 - ang) * 0.05; // drift slightly skyward
      branch(n, upward, len * (0.7 + rnd() * 0.12), width * 0.68, depth + 1, stream);
    }
  }

  function pathToTrunk(node) {
    const out = [];
    for (let n = node; n && n.parent; n = n.parent) for (let i = n.pts.length - 1; i >= 0; i--) out.push(n.pts[i]);
    return out;
  }

  // ---------- data ----------
  function setData(next) {
    items = { ...items, ...next };
    for (const s of STREAMS) {
      const list = items[s.key] || [], streamTips = tips.filter(t => t.stream === s.key);
      streamTips.forEach(t => (t.item = null));
      const n = Math.min(list.length, streamTips.length);
      for (let i = 0; i < n; i++) streamTips[Math.floor(((i + 0.5) * streamTips.length) / n)].item = { ...list[i], stream: s.key };
    }
    staticLayer = null;
  }

  function pulseFrom(streamKey, item, opts = {}) {
    const cands = tips.filter(t => t.stream === streamKey && (!item || (t.item && t.item.id === item.id)));
    const tip = cands.length ? cands[(Math.random() * cands.length) | 0] : tips[(Math.random() * tips.length) | 0];
    if (!tip) return;
    const path = pathToTrunk(tip);
    pulses.push({ path, i: 0, speed: opts.speed || 2.2 + Math.random() * 1.6, color: STREAM[tip.stream].color,
      size: opts.size || 2.2, item: item || tip.item, stream: tip.stream, tail: [] });
  }

  // ---------- drawing ----------
  function drawSky(ctx, t) {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, "#03040b"); g.addColorStop(0.45, "#071330"); g.addColorStop(0.78, "#0d2a4a"); g.addColorStop(0.9, "#1b3f5c"); g.addColorStop(1, "#0b1622");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    // slow aurora veils
    ctx.globalCompositeOperation = "lighter";
    for (let k = 0; k < 3; k++) {
      const y = H * (0.18 + k * 0.13) + Math.sin(t / 9000 + k) * 20;
      const ag = ctx.createLinearGradient(0, y - 80, 0, y + 80);
      const c = k === 1 ? "90,140,255" : "70,200,230";
      ag.addColorStop(0, `rgba(${c},0)`); ag.addColorStop(0.5, `rgba(${c},0.035)`); ag.addColorStop(1, `rgba(${c},0)`);
      ctx.fillStyle = ag; ctx.beginPath(); ctx.moveTo(0, y);
      for (let x = 0; x <= W; x += 40) ctx.lineTo(x, y + Math.sin(x / 260 + t / 7000 + k * 2) * 40);
      ctx.lineTo(W, y + 120); ctx.lineTo(0, y + 120); ctx.fill();
    }
    ctx.globalCompositeOperation = "source-over";
    for (const s of stars) {
      const a = 0.35 + 0.65 * Math.abs(Math.sin(s.p + t / 1000 * s.s * 0.6));
      ctx.fillStyle = `rgba(220,235,255,${a * 0.85})`; ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.283); ctx.fill();
    }
    // dunes / endless sand on the horizon
    const hz = H * 0.86;
    const glow = ctx.createRadialGradient(W / 2, hz, 10, W / 2, hz, W * 0.6);
    glow.addColorStop(0, "rgba(170,220,255,0.22)"); glow.addColorStop(1, "rgba(170,220,255,0)");
    ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
    for (let k = 0; k < 3; k++) {
      ctx.fillStyle = ["#0e1d2c", "#0a1520", "#070e16"][k]; ctx.beginPath(); ctx.moveTo(0, H);
      for (let x = 0; x <= W; x += 20) ctx.lineTo(x, hz + k * 14 + Math.sin(x / (240 - k * 50) + k * 1.7) * (6 + k * 4));
      ctx.lineTo(W, H); ctx.fill();
    }
  }

  function buildStatic() {
    const c = document.createElement("canvas"); c.width = W * dpr; c.height = H * dpr;
    const ctx = c.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = "lighter"; ctx.lineCap = "round"; ctx.lineJoin = "round";
    const draw = (n, widthMul, alpha) => {
      const col = n.stream ? STREAM[n.stream].color : [190, 225, 255];
      ctx.strokeStyle = rgba(col, alpha); ctx.lineWidth = Math.max(0.5, n.width * widthMul);
      ctx.beginPath(); n.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
    };
    for (const n of nodes) draw(n, 5, 0.025);   // wide haze
    for (const n of nodes) draw(n, 2.2, 0.06);  // glow
    for (const n of nodes) draw(n, 0.7, 0.55);  // filament
    for (const n of nodes) draw(n, 0.22, 0.9);  // hot core
    for (const t of tips) if (!t.item) { // quiet tips: faint static sparks
      ctx.globalCompositeOperation = "lighter"; ctx.fillStyle = rgba(STREAM[t.stream].color, 0.45);
      ctx.beginPath(); ctx.arc(t.x, t.y, 1.1, 0, 6.283); ctx.fill();
    }
    ctx.globalCompositeOperation = "source-over";
    ctx.font = "600 10px 'JetBrains Mono', Consolas, monospace"; ctx.textAlign = "center";
    for (const n of nodes) if (n.labelAt) {
      ctx.shadowColor = "rgba(0,0,0,0.9)"; ctx.shadowBlur = 6;
      ctx.fillStyle = rgba(STREAM[n.stream].color, 0.85);
      ctx.fillText(STREAM[n.stream].label.split("").join(" "), n.labelAt.x, n.labelAt.y - 10);
    }
    staticLayer = c;
  }

  function tipStyle(tip) {
    const it = tip.item, base = STREAM[tip.stream].color;
    if (!it) return { col: base, r: 1.4, a: 0.5 };
    let col = base;
    if (typeof it.change === "number") col = it.change >= 0 ? [90, 240, 170] : [255, 110, 130];
    const r = 2.4 + Math.min(4, (it.weight || 1) * 0.35);
    return { col, r, a: 0.95 };
  }

  function drawFx(t) {
    const ctx = fctx; ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = "lighter";
    // rising motes
    for (const m of motes) {
      m.y -= m.v; m.x += Math.sin(t / 2000 + m.w) * 0.15;
      if (m.y < -10) Object.assign(m, newMote(false));
      ctx.fillStyle = `rgba(190,230,255,${m.a})`; ctx.beginPath(); ctx.arc(m.x, m.y, m.r, 0, 6.283); ctx.fill();
    }
    // tip lights
    for (const tip of tips) {
      if (!tip.item && hover !== tip) continue;
      const { col, r, a } = tipStyle(tip), tw = 0.75 + 0.25 * Math.sin(t / 600 + tip.x);
      const rr = hover === tip ? r * 2.2 : r;
      const g = ctx.createRadialGradient(tip.x, tip.y, 0, tip.x, tip.y, rr * 5);
      g.addColorStop(0, rgba(col, a * tw)); g.addColorStop(0.25, rgba(col, a * 0.35 * tw)); g.addColorStop(1, rgba(col, 0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(tip.x, tip.y, rr * 5, 0, 6.283); ctx.fill();
    }
    // pulses flowing into the trunk
    for (let k = pulses.length - 1; k >= 0; k--) {
      const p = pulses[k]; p.i += p.speed;
      const idx = Math.min(p.path.length - 1, p.i | 0), [x, y] = p.path[idx];
      p.tail.push([x, y]); if (p.tail.length > 14) p.tail.shift();
      p.tail.forEach(([tx, ty], j) => { ctx.fillStyle = rgba(p.color, (j / p.tail.length) * 0.35); ctx.beginPath(); ctx.arc(tx, ty, p.size * (j / p.tail.length), 0, 6.283); ctx.fill(); });
      const g = ctx.createRadialGradient(x, y, 0, x, y, p.size * 6);
      g.addColorStop(0, "rgba(255,255,255,0.95)"); g.addColorStop(0.3, rgba(p.color, 0.6)); g.addColorStop(1, rgba(p.color, 0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, p.size * 6, 0, 6.283); ctx.fill();
      if (idx >= p.path.length - 1) { pulses.splice(k, 1); bloom = 1; onArrive(p); }
    }
    // the trunk base breathes brighter as information arrives
    bloom *= 0.97;
    const b = ctx.createRadialGradient(trunkBase.x, trunkBase.y, 0, trunkBase.x, trunkBase.y, 160 + bloom * 80);
    b.addColorStop(0, `rgba(210,240,255,${0.18 + bloom * 0.35})`); b.addColorStop(1, "rgba(210,240,255,0)");
    ctx.fillStyle = b; ctx.beginPath(); ctx.arc(trunkBase.x, trunkBase.y, 240, 0, 6.283); ctx.fill();
    ctx.globalCompositeOperation = "source-over";
    if (hover && hover.item && focus) drawTooltip(ctx, hover);
  }
  let bloom = 0;

  function drawTooltip(ctx, tip) {
    const it = tip.item, lines = [it.title || "", it.sub || ""].filter(Boolean).map(s => String(s).slice(0, 70));
    ctx.font = "600 12px Inter, 'Segoe UI', sans-serif";
    const w = Math.max(...lines.map(l => ctx.measureText(l).width)) + 24, h = 18 + lines.length * 17;
    let x = tip.x + 14, y = tip.y - h - 8; if (x + w > W - 8) x = tip.x - w - 14; if (y < 60) y = tip.y + 14;
    ctx.fillStyle = "rgba(6,14,26,0.88)"; ctx.strokeStyle = rgba(STREAM[tip.stream].color, 0.6);
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 8); ctx.fill(); ctx.stroke();
    lines.forEach((l, i) => { ctx.fillStyle = i ? "rgba(170,190,210,0.9)" : "#eef6ff"; ctx.font = i ? "11px 'JetBrains Mono', Consolas, monospace" : "600 12px Inter, 'Segoe UI', sans-serif"; ctx.fillText(l, x + 12, y + 22 + i * 17); });
  }

  function pickTip(mx, my) {
    let best = null, bd = 18 * 18;
    for (const t of tips) { const d = (t.x - mx) ** 2 + (t.y - my) ** 2; if (d < bd) { bd = d; best = t; } }
    return best;
  }

  function loop(now) {
    requestAnimationFrame(loop);
    if (document.hidden) return;
    frame++;
    if (!focus && frame % 2) return; // half rate while it's only a backdrop
    const t = now - t0;
    drawSky(bctx, t);
    if (!staticLayer) buildStatic();
    bctx.drawImage(staticLayer, 0, 0, W, H);
    drawFx(t);
    if (focus && Math.random() < 0.035) { const s = STREAMS[(Math.random() * STREAMS.length) | 0]; pulseFrom(s.key); }
    if (!focus && Math.random() < 0.01) pulseFrom(STREAMS[(Math.random() * STREAMS.length) | 0].key, null, { size: 1.6 });
  }

  function setFocus(on) { focus = on; document.body.classList.toggle("nexus", on); }

  return { init, setData, pulseFrom, setFocus, STREAMS };
})();
