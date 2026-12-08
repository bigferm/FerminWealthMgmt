// The Nexus, in 3D. A luminous tree stands on a dark mirror-flat plain under a star sphere.
// The camera orbits slowly (drag to turn it). Every great branch is a stream of your financial
// life; the lights at the branch tips are live items. New information arrives as comets that
// streak in from deep space to a tip, then race down the branches into the trunk. Price
// histories orbit the tree as ribbons of light. Canvas 2D with a small perspective projector;
// additive blending means nothing needs depth sorting.
const World = (() => {
  // Conditioned palette: every stream colour sits in the same high-value, low-chroma band,
  // so the tree reads as one material that is tinted, not a rainbow.
  const FILAMENT = [214, 232, 255];
  const STREAMS = [
    { key: "portfolio", label: "Portfolio", color: [255, 222, 168] },
    { key: "markets", label: "Markets", color: [168, 226, 246] },
    { key: "news", label: "Newswire", color: [226, 234, 248] },
    { key: "research", label: "Research", color: [180, 204, 255] },
    { key: "hustle", label: "Side income", color: [168, 236, 206] },
    { key: "cash", label: "Cash flow", color: [212, 196, 250] },
    { key: "insider", label: "Insiders", color: [255, 190, 120] },
  ];
  const STREAM = Object.fromEntries(STREAMS.map(s => [s.key, s]));
  const GAIN = [134, 240, 190], LOSS = [255, 134, 150];

  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let bg, fx, bctx, ctx, W = 0, H = 0, dpr = 1, inset = 0;
  let segs = [], tips = [], mains = [], stars = [], comets = [], pulses = [], waves = [], ribbons = [], meteors = [];
  let focus = false, hover = null, bloom = 0, frame = 0, last = performance.now();
  let yaw = 0.35, yawVel = reduced ? 0 : 0.045, pitch = 0, drag = null, mouse = { x: 0, y: 0 };
  let onPick = () => {}, onArrive = () => {};

  // camera
  const CAM = { dist: 1380, height: 320, f: 1, cx: 0, cy: 0 };
  let cosY = 1, sinY = 0;
  // Every screen has its own camera shot, so changing screens is a camera move through the
  // same world rather than a page swap. shift moves the tree sideways (fraction of the stage
  // width), yaw turns it, zoom is the player's own scroll-wheel dolly on the Nexus.
  const SHOTS = {
    nexus: { dist: 1380, height: 320, yaw: 0, shift: 0 },
    overview: { dist: 1750, height: 520, yaw: 0.55, shift: 0.24 },
    portfolio: { dist: 980, height: 600, yaw: -0.7, shift: 0.26 },
    markets: { dist: 1150, height: 260, yaw: 1.4, shift: 0.24 },
    screener: { dist: 1300, height: 420, yaw: 2.1, shift: 0.26 },
    news: { dist: 2100, height: 820, yaw: -1.3, shift: 0.22 },
    research: { dist: 820, height: 760, yaw: 0.9, shift: 0.24 },
    cashflow: { dist: 1000, height: 70, yaw: -2.0, shift: 0.24 },
    settings: { dist: 1150, height: 30, yaw: 2.8, shift: 0.26 },
    insiders: { dist: 1250, height: 480, yaw: -2.6, shift: 0.26 },
  };
  const shot = { ...SHOTS.nexus, dist: 3600, height: 1500, yaw: -0.9 }; // the opening: we descend from high above
  let aim = SHOTS.nexus, zoom = 1, moving = true;

  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

  function project(x, y, z) {
    const rx = x * cosY - z * sinY, rz = x * sinY + z * cosY + CAM.dist;
    if (rz < 40) return null;
    const s = CAM.f / rz;
    return { x: CAM.cx + rx * s, y: CAM.cy - (y - CAM.height) * s + pitch * 60, s, z: rz };
  }
  // 1 = nearest part of the scene, 0 = farthest
  const depthOf = z => Math.max(0, Math.min(1, (CAM.dist + 700 - z) / 1400));

  function init(bgCanvas, fxCanvas, h = {}) {
    bg = bgCanvas; fx = fxCanvas; bctx = bg.getContext("2d"); ctx = fx.getContext("2d");
    onPick = h.onPick || onPick; onArrive = h.onArrive || onArrive; inset = h.inset || 0;
    addEventListener("resize", resize);
    fx.addEventListener("pointerdown", e => { drag = { x: e.clientX, yaw, moved: 0 }; fx.setPointerCapture(e.pointerId); });
    fx.addEventListener("pointermove", e => {
      mouse = { x: e.clientX, y: e.clientY };
      if (drag) { const dx = e.clientX - drag.x; drag.moved = Math.max(drag.moved, Math.abs(dx)); yaw = drag.yaw - dx * 0.006; }
      hover = pickTip(e.clientX, e.clientY);
      fx.style.cursor = drag && drag.moved > 4 ? "grabbing" : hover && hover.item ? "pointer" : "grab";
    });
    fx.addEventListener("pointerup", e => {
      const click = drag && drag.moved < 5; drag = null;
      if (click && hover && hover.item) onPick(hover.item);
    });
    fx.addEventListener("pointerleave", () => { hover = null; });
    // the Nexus is playable: scroll to dolly in and out, arrow keys to walk around the tree
    fx.addEventListener("wheel", e => { if (!focus) return; e.preventDefault(); zoom = Math.max(0.55, Math.min(1.7, zoom * (1 + e.deltaY * 0.0012))); moving = true; }, { passive: false });
    addEventListener("keydown", e => {
      if (!focus || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
      if (e.key === "ArrowLeft") yaw -= 0.22; else if (e.key === "ArrowRight") yaw += 0.22;
      else if (e.key === "ArrowUp") zoom = Math.max(0.55, zoom * 0.9); else if (e.key === "ArrowDown") zoom = Math.min(1.7, zoom * 1.1);
      else return;
      e.preventDefault(); moving = true;
    });
    if (reduced) Object.assign(shot, SHOTS.nexus);
    resize();
    requestAnimationFrame(loop);
  }

  function resize() {
    dpr = Math.min(devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight;
    for (const c of [bg, fx]) { c.width = W * dpr; c.height = H * dpr; c.style.width = W + "px"; c.style.height = H + "px"; }
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    CAM.f = Math.min(H * 0.95, (W - inset) * 0.62);
    CAM.cy = H * 0.62; placeCamera();
    paintSky();
    if (!segs.length) grow();
  }

  // ---------- the static backdrop: sky gradient and the dark plain ----------
  function paintSky() {
    const g = bctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, "#030510"); g.addColorStop(0.4, "#08142c"); g.addColorStop(0.58, "#14304e");
    g.addColorStop(0.6, "#0c1a2b"); g.addColorStop(1, "#04070d");
    bctx.fillStyle = g; bctx.fillRect(0, 0, W, H);
    const hz = CAM.cy + pitch * 60;
    const glow = bctx.createRadialGradient(CAM.cx, hz, 0, CAM.cx, hz, W * 0.55);
    glow.addColorStop(0, "rgba(150,200,240,0.16)"); glow.addColorStop(1, "rgba(150,200,240,0)");
    bctx.fillStyle = glow; bctx.fillRect(0, 0, W, H);
  }

  // ---------- grow the tree in 3D ----------
  function grow() {
    seed = 1987; segs = []; tips = []; mains = [];
    const root = { p: [0, 0, 0], parent: null, level: 0 };
    const trunkTop = { p: [6, 260, -4], parent: root, level: 0, stream: null };
    addSeg(root, trunkTop, 13);
    // roots spreading across the plain
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2 + rnd() * 0.3, r = 160 + rnd() * 380;
      let prev = root;
      for (let j = 1; j <= 3; j++) {
        const n = { p: [Math.cos(a + j * 0.08) * r * j / 3, -2, Math.sin(a + j * 0.08) * r * j / 3], parent: prev, level: 4 };
        addSeg(prev, n, 3 / j, true); prev = n;
      }
    }
    STREAMS.forEach((s, i) => {
      const az = (i / STREAMS.length) * Math.PI * 2 + 0.3, el = 0.5 + rnd() * 0.2;
      const dir = [Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)];
      branch(trunkTop, dir, 205, 8, 1, s.key);
    });
    // each stream is labelled at the heart of its own part of the crown
    for (const s of STREAMS) {
      const ts = tips.filter(t => t.stream === s.key), c = [0, 0, 0];
      ts.forEach(t => { c[0] += t.p[0]; c[1] += t.p[1]; c[2] += t.p[2]; });
      mains.push({ stream: s.key, p: c.map(v => v / ts.length) });
    }
  }

  function addSeg(a, b, width, root = false) {
    const L = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1], b.p[2] - a.p[2]) * 0.16;
    const pts = [], bend = [(rnd() - 0.5) * L, (rnd() - 0.5) * L, (rnd() - 0.5) * L];
    for (let i = 0; i <= 4; i++) {
      const t = i / 4, w = Math.sin(Math.PI * t);
      pts.push([a.p[0] + (b.p[0] - a.p[0]) * t + bend[0] * w, a.p[1] + (b.p[1] - a.p[1]) * t + bend[1] * w, a.p[2] + (b.p[2] - a.p[2]) * t + bend[2] * w]);
    }
    const seg = { from: a, to: b, pts, width, stream: b.stream || null, level: b.level, root };
    b.seg = seg; segs.push(seg);
    return seg;
  }

  function rotateDir(d, amt) {
    // nudge a direction by a random rotation, keep it unit length, bias gently skyward
    const v = [d[0] + (rnd() - 0.5) * amt, d[1] + (rnd() - 0.5) * amt * 0.7 + 0.03, d[2] + (rnd() - 0.5) * amt];
    const l = Math.hypot(...v); return v.map(x => x / l);
  }

  function branch(from, dir, len, width, level, stream) {
    const to = { p: [from.p[0] + dir[0] * len, from.p[1] + dir[1] * len, from.p[2] + dir[2] * len], parent: from, level, stream };
    addSeg(from, to, width);
    if (level >= 6) { to.tip = true; tips.push(to); return; }
    const kids = level < 3 ? 3 : 2;
    for (let k = 0; k < kids; k++) branch(to, rotateDir(dir, 1.15), len * (0.7 + rnd() * 0.1), width * 0.62, level + 1, stream);
  }

  function pathToTrunk(node) {
    const out = [];
    for (let n = node; n && n.seg; n = n.parent) for (let i = n.seg.pts.length - 1; i >= 0; i--) out.push(n.seg.pts[i]);
    return out;
  }

  // ---------- data ----------
  function setData(next) {
    for (const s of STREAMS) {
      if (!(s.key in next)) continue;
      const list = next[s.key] || [], st = tips.filter(t => t.stream === s.key);
      st.forEach(t => (t.item = null));
      const n = Math.min(list.length, st.length);
      for (let i = 0; i < n; i++) st[Math.floor(((i + 0.5) * st.length) / n)].item = { ...list[i], stream: s.key };
    }
    if (next.ribbons) buildRibbons(next.ribbons);
  }

  function buildRibbons(list) {
    ribbons = list.slice(0, 7).map((r, i) => {
      const closes = r.points, lo = Math.min(...closes), hi = Math.max(...closes), span = hi - lo || 1;
      const radius = 560 + (i % 3) * 70, a0 = i * 0.9 + 0.4, arc = 1.9 + (i % 2) * 0.5, base = 150 + i * 62;
      const pts = closes.map((c, k) => {
        const a = a0 + (k / (closes.length - 1)) * arc;
        return [Math.cos(a) * radius, base + ((c - lo) / span - 0.5) * 110, Math.sin(a) * radius];
      });
      return { ...r, pts, col: r.change >= 0 ? GAIN : LOSS, speed: 0.55 + Math.random() * 0.5, phase: Math.random() };
    });
  }

  function pulseFrom(streamKey, item, opts = {}) {
    let cands = tips.filter(t => t.stream === streamKey && t.item && (!item || t.item.id === item.id));
    if (!cands.length) cands = tips.filter(t => t.stream === streamKey);
    const tip = cands[(Math.random() * cands.length) | 0];
    if (!tip) return;
    const col = STREAM[tip.stream].color;
    if (opts.quiet) { pulses.push(makePulse(tip, item, col, opts)); return; }
    // a comet from deep space to the tip, then the pulse runs down the tree
    const a = Math.random() * Math.PI * 2, r = 1700 + Math.random() * 900;
    comets.push({ from: [Math.cos(a) * r, 700 + Math.random() * 900, Math.sin(a) * r], tip, item, col, t: 0,
      dur: reduced ? 1.6 : 0.55 + Math.random() * 0.35, trail: [], opts });
  }

  function makePulse(tip, item, col, opts) {
    return { path: pathToTrunk(tip), i: 0, speed: opts.speed || 1.1 + Math.random() * 0.6, col, size: opts.size || 2.4,
      item: item || tip.item, stream: tip.stream, trail: [] };
  }

  // ---------- drawing ----------
  function drawStars(t) {
    if (!stars.length) {
      seed = 99;
      stars = Array.from({ length: 900 }, () => {
        const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2, r = 9000;
        const y = Math.abs(u) * r * 0.9 + 300, rr = Math.sqrt(1 - u * u) * r;
        return { p: [Math.cos(th) * rr, y, Math.sin(th) * rr], m: rnd() ** 4 * 1.8 + 0.3, ph: rnd() * 6.28 };
      });
    }
    for (const s of stars) {
      const q = project(...s.p); if (!q || q.y > CAM.cy + pitch * 60) continue;
      const a = 0.45 + 0.55 * Math.abs(Math.sin(s.ph + t * 0.0006));
      ctx.fillStyle = `rgba(220,234,255,${a * 0.8})`;
      ctx.fillRect(q.x, q.y, s.m, s.m);
    }
  }

  // Branches are stroked in batches keyed by stream, depth band and thickness band.
  function drawTree(mirror) {
    const batches = new Map();
    for (const g of segs) {
      const pr = g.pts.map(p => project(p[0], mirror ? -p[1] : p[1], p[2]));
      if (pr.some(q => !q)) continue;
      const d = depthOf(pr[2].z), band = Math.min(3, (d * 4) | 0), thick = g.width * pr[2].s;
      const tb = thick > 3 ? 2 : thick > 1.1 ? 1 : 0;
      const key = `${g.stream || "-"}|${band}|${tb}`;
      let b = batches.get(key);
      if (!b) batches.set(key, (b = { stream: g.stream, band, tb, w: 0, n: 0, polys: [] }));
      b.polys.push(pr); b.w += thick; b.n++;
    }
    ctx.globalCompositeOperation = "lighter"; ctx.lineCap = "round"; ctx.lineJoin = "round";
    for (const b of batches.values()) {
      const col = b.stream ? mix(FILAMENT, STREAM[b.stream].color, 0.55) : FILAMENT;
      const fade = 0.22 + 0.78 * ((b.band + 0.5) / 4), w = b.w / b.n;
      const passes = mirror ? [[w * 1.2, 0.05 * fade]] : [[w * 4.5, 0.035 * fade], [w * 1.6, 0.11 * fade], [Math.max(0.5, w * 0.55), 0.75 * fade]];
      for (const [lw, a] of passes) {
        ctx.strokeStyle = rgba(col, a); ctx.lineWidth = lw; ctx.beginPath();
        for (const pr of b.polys) { ctx.moveTo(pr[0].x, pr[0].y); for (let i = 1; i < pr.length; i++) ctx.lineTo(pr[i].x, pr[i].y); }
        ctx.stroke();
      }
    }
  }

  function drawGround() {
    const hz = CAM.cy + pitch * 60;
    ctx.globalCompositeOperation = "source-over";
    const g = ctx.createLinearGradient(0, hz, 0, H);
    g.addColorStop(0, "rgba(10,22,36,0.55)"); g.addColorStop(1, "rgba(3,6,11,0.92)");
    ctx.fillStyle = g; ctx.fillRect(0, hz, W, H - hz);
    // concentric depth rings on the plain give it scale without a synthwave grid
    ctx.globalCompositeOperation = "lighter";
    for (let r = 200; r <= 1600; r += 200) {
      ctx.strokeStyle = `rgba(160,205,240,${0.05 * (1 - r / 1800)})`; ctx.lineWidth = 1; ctx.beginPath();
      for (let k = 0; k <= 64; k++) { const a = (k / 64) * Math.PI * 2, q = project(Math.cos(a) * r, 0, Math.sin(a) * r); if (!q) continue; k ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }
      ctx.stroke();
    }
  }

  function drawRibbons(t) {
    ctx.globalCompositeOperation = "lighter";
    for (const r of ribbons) {
      const pr = r.pts.map(p => project(...p)); if (pr.some(q => !q)) continue;
      const d = depthOf(pr[pr.length >> 1].z), fade = 0.25 + 0.75 * d;
      ctx.strokeStyle = rgba(r.col, 0.3 * fade); ctx.lineWidth = 1.3; ctx.beginPath();
      pr.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.stroke();
      // the fast running head
      const L = pr.length, head = ((t / 1000) * r.speed + r.phase) % 1 * (L - 1), len = 14;
      for (let k = 0; k < len; k++) {
        const i0 = Math.floor(head) - k; if (i0 < 1) break;
        ctx.strokeStyle = rgba(r.col, (1 - k / len) * 0.9 * fade); ctx.lineWidth = (2.6 - k * 0.15) * Math.max(0.6, pr[i0].s * 1.4);
        ctx.beginPath(); ctx.moveTo(pr[i0 - 1].x, pr[i0 - 1].y); ctx.lineTo(pr[i0].x, pr[i0].y); ctx.stroke();
      }
      const hq = pr[Math.min(L - 1, Math.floor(head))];
      glowDot(hq.x, hq.y, 3.2 * fade + 1, r.col, 0.9 * fade);
      const end = pr[L - 1];
      if (d > 0.35) {
        ctx.globalCompositeOperation = "source-over";
        ctx.font = "600 11px 'Segoe UI Variable Text', 'Segoe UI', Inter, sans-serif"; ctx.fillStyle = rgba(r.col, 0.9 * fade);
        ctx.fillText(`${r.symbol} ${r.change >= 0 ? "+" : ""}${r.change.toFixed(2)}%`, end.x + 8, end.y + 4);
        ctx.globalCompositeOperation = "lighter";
      }
    }
  }

  function glowDot(x, y, r, col, a) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r * 5);
    g.addColorStop(0, `rgba(255,255,255,${a})`); g.addColorStop(0.22, rgba(col, a * 0.55)); g.addColorStop(1, rgba(col, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r * 5, 0, 6.283); ctx.fill();
  }

  function drawTips(t) {
    for (const tip of tips) {
      const q = project(...tip.p); tip.q = q; if (!q) continue;
      const d = depthOf(q.z), it = tip.item;
      if (!it) { ctx.fillStyle = rgba(STREAM[tip.stream].color, 0.25 + 0.4 * d); ctx.fillRect(q.x - 0.7, q.y - 0.7, 1.4, 1.4); continue; }
      let col = STREAM[tip.stream].color;
      if (typeof it.change === "number") col = it.change >= 0 ? GAIN : LOSS;
      const tw = 0.75 + 0.25 * Math.sin(t / 500 + tip.p[0]);
      const r = (1.6 + Math.min(3.2, (it.weight || 1) * 0.3)) * (0.55 + d * 0.8) * (hover === tip ? 2 : 1);
      glowDot(q.x, q.y, r, col, (0.35 + 0.65 * d) * tw);
    }
  }

  function drawLabels() {
    ctx.globalCompositeOperation = "source-over";
    ctx.font = "500 13px 'Segoe UI Variable Text', 'Segoe UI', Inter, sans-serif"; ctx.textAlign = "center"; ctx.shadowColor = "rgba(0,0,0,.9)"; ctx.shadowBlur = 8;
    mains.forEach(g => {
      const p = g.p, q = project(p[0] * 1.25, p[1] + 40, p[2] * 1.25); if (!q) return;
      const d = depthOf(q.z); if (d < 0.3) return;
      ctx.fillStyle = rgba(STREAM[g.stream].color, 0.25 + 0.6 * d);
      ctx.fillText(STREAM[g.stream].label, q.x, q.y);
    });
    ctx.textAlign = "start"; ctx.shadowBlur = 0;
  }

  function drawComets(dt) {
    ctx.globalCompositeOperation = "lighter";
    for (let k = comets.length - 1; k >= 0; k--) {
      const c = comets[k]; c.t += dt / 1000 / c.dur;
      const e = 1 - Math.pow(1 - Math.min(c.t, 1), 3), tp = c.tip.p;
      const p = [c.from[0] + (tp[0] - c.from[0]) * e, c.from[1] + (tp[1] - c.from[1]) * e, c.from[2] + (tp[2] - c.from[2]) * e];
      const q = project(...p);
      if (q) c.trail.push(q); if (c.trail.length > 16) c.trail.shift();
      for (let i = 1; i < c.trail.length; i++) {
        const f = i / c.trail.length;
        ctx.strokeStyle = rgba(c.col, f * 0.85); ctx.lineWidth = f * 2.6;
        ctx.beginPath(); ctx.moveTo(c.trail[i - 1].x, c.trail[i - 1].y); ctx.lineTo(c.trail[i].x, c.trail[i].y); ctx.stroke();
      }
      if (q) glowDot(q.x, q.y, 2.4, c.col, 0.95);
      if (c.t >= 1) {
        comets.splice(k, 1);
        const tq = project(...tp); if (tq) sparks.push({ x: tq.x, y: tq.y, r: 0, col: c.col });
        pulses.push(makePulse(c.tip, c.item, c.col, { ...c.opts, speed: (c.opts.speed || 1.6) * (reduced ? 0.5 : 1) }));
      }
    }
  }
  const sparks = [];

  function drawPulses(dt) {
    ctx.globalCompositeOperation = "lighter";
    const step = dt / 16.7;
    for (let k = pulses.length - 1; k >= 0; k--) {
      const p = pulses[k]; p.i += p.speed * step;
      const idx = Math.min(p.path.length - 1, p.i | 0), q = project(...p.path[idx]);
      if (q) { p.trail.push(q); if (p.trail.length > 10) p.trail.shift(); }
      for (let i = 1; i < p.trail.length; i++) {
        const f = i / p.trail.length; ctx.strokeStyle = rgba(p.col, f * 0.6); ctx.lineWidth = f * p.size * 1.3;
        ctx.beginPath(); ctx.moveTo(p.trail[i - 1].x, p.trail[i - 1].y); ctx.lineTo(p.trail[i].x, p.trail[i].y); ctx.stroke();
      }
      if (q) glowDot(q.x, q.y, p.size, p.col, 0.9);
      if (idx >= p.path.length - 1) { pulses.splice(k, 1); bloom = 1; waves.push({ r: 0, col: p.col }); onArrive(p); }
    }
    for (let k = sparks.length - 1; k >= 0; k--) {
      const s = sparks[k]; s.r += 2.2 * step;
      ctx.strokeStyle = rgba(s.col, Math.max(0, 0.8 - s.r / 30)); ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.283); ctx.stroke();
      if (s.r > 24) sparks.splice(k, 1);
    }
    // shockwaves rolling out across the plain when something lands
    for (let k = waves.length - 1; k >= 0; k--) {
      const w = waves[k]; w.r += 14 * step;
      const a = Math.max(0, 0.45 * (1 - w.r / 900)); if (!a) { waves.splice(k, 1); continue; }
      ctx.strokeStyle = rgba(w.col, a); ctx.lineWidth = 1.5; ctx.beginPath();
      for (let i = 0; i <= 72; i++) { const an = (i / 72) * Math.PI * 2, q = project(Math.cos(an) * w.r, 0, Math.sin(an) * w.r); if (!q) continue; i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }
      ctx.stroke();
    }
    bloom *= 0.95;
    const base = project(0, 0, 0);
    if (base) {
      const b = ctx.createRadialGradient(base.x, base.y, 0, base.x, base.y, 130 + bloom * 90);
      b.addColorStop(0, `rgba(215,238,255,${0.16 + bloom * 0.4})`); b.addColorStop(1, "rgba(215,238,255,0)");
      ctx.fillStyle = b; ctx.beginPath(); ctx.arc(base.x, base.y, 240, 0, 6.283); ctx.fill();
    }
  }

  function drawMeteors(dt) {
    if (!reduced && Math.random() < (focus ? 0.025 : 0.008))
      meteors.push({ x: inset + Math.random() * (W - inset), y: Math.random() * CAM.cy * 0.6, vx: -(6 + Math.random() * 8), vy: 3 + Math.random() * 3, life: 1 });
    ctx.globalCompositeOperation = "lighter";
    for (let k = meteors.length - 1; k >= 0; k--) {
      const m = meteors[k], s = dt / 16.7; m.x += m.vx * s; m.y += m.vy * s; m.life -= 0.02 * s;
      const g = ctx.createLinearGradient(m.x, m.y, m.x - m.vx * 9, m.y - m.vy * 9);
      g.addColorStop(0, `rgba(230,242,255,${0.7 * m.life})`); g.addColorStop(1, "rgba(230,242,255,0)");
      ctx.strokeStyle = g; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(m.x - m.vx * 9, m.y - m.vy * 9); ctx.stroke();
      if (m.life <= 0) meteors.splice(k, 1);
    }
  }

  function drawTooltip() {
    const tip = hover, it = tip && tip.item; if (!it || !tip.q || !focus) return;
    const lines = [it.title || "", it.sub || ""].filter(Boolean).map(s => String(s).slice(0, 72));
    ctx.globalCompositeOperation = "source-over";
    ctx.font = "600 13px 'Segoe UI Variable Text', 'Segoe UI', Inter, sans-serif";
    const w = Math.max(...lines.map(l => ctx.measureText(l).width)) + 26, h = 20 + lines.length * 18;
    let x = tip.q.x + 16, y = tip.q.y - h - 10; if (x + w > W - 8) x = tip.q.x - w - 16; if (y < 70) y = tip.q.y + 16;
    ctx.fillStyle = "rgba(5,12,24,0.9)"; ctx.strokeStyle = rgba(STREAM[tip.stream].color, 0.5);
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 10); ctx.fill(); ctx.stroke();
    lines.forEach((l, i) => { ctx.fillStyle = i ? "rgba(175,195,215,0.95)" : "#f1f8ff"; ctx.font = i ? "12px 'Segoe UI Variable Text', 'Segoe UI', Inter, sans-serif" : "600 13px 'Segoe UI Variable Text', 'Segoe UI', Inter, sans-serif"; ctx.fillText(l, x + 13, y + 24 + i * 18); });
  }

  function pickTip(mx, my) {
    let best = null, bd = 16 * 16;
    for (const t of tips) { if (!t.q || !t.item) continue; const d = (t.q.x - mx) ** 2 + (t.q.y - my) ** 2; if (d < bd) { bd = d; best = t; } }
    return best;
  }

  function loop(now) {
    requestAnimationFrame(loop);
    if (document.hidden) { last = now; return; }
    frame++;
    if (!focus && !moving && frame % 2) return; // half rate while it's only a still backdrop
    const dt = Math.min(64, now - last); last = now;
    steer(dt);
    if (!drag) yaw += yawVel * dt / 1000 * (focus ? 1 : 0.6);
    // the camera leans slightly toward the pointer for parallax
    const targetPitch = focus && !reduced ? ((mouse.y / H) - 0.5) * 0.5 : 0;
    pitch += (targetPitch - pitch) * 0.04;
    cosY = Math.cos(yaw + shot.yaw); sinY = Math.sin(yaw + shot.yaw);
    ctx.clearRect(0, 0, W, H);
    drawStars(now);
    drawMeteors(dt);
    drawGround();
    drawTree(true);   // reflection on the plain
    drawTree(false);
    drawRibbons(now);
    drawTips(now);
    drawLabels();
    drawComets(dt);
    drawPulses(dt);
    drawTooltip();
    if (focus && Math.random() < 0.03) pulseFrom(STREAMS[(Math.random() * STREAMS.length) | 0].key, null, { quiet: true, size: 1.8 });
    if (!focus && Math.random() < 0.012) pulseFrom(STREAMS[(Math.random() * STREAMS.length) | 0].key, null, { quiet: true, size: 1.5 });
  }

  function placeCamera() {
    CAM.dist = shot.dist * (focus ? zoom : 1); CAM.height = shot.height;
    CAM.cx = inset + (W - inset) * (0.5 + shot.shift);
  }

  // ease the camera toward the current screen's shot; critically damped, so it never overshoots
  function steer(dt) {
    if (!moving) return;
    const k = reduced ? 1 : 1 - Math.exp(-dt / 520);
    let still = true;
    for (const key of ["dist", "height", "yaw", "shift"]) {
      const d = aim[key] - shot[key];
      shot[key] += d * k;
      if (Math.abs(d) > (key === "shift" || key === "yaw" ? 0.0005 : 0.5)) still = false;
    }
    placeCamera(); paintSky();
    if (still && !drag) moving = false;
  }

  function travel(view) {
    const next = SHOTS[view] || SHOTS.overview;
    if (next === aim) return;
    aim = next; moving = true;
    if (view !== "nexus") zoom = 1;
    // a surge of light runs down the tree as the camera moves
    if (!reduced && tips.length) for (let i = 0; i < 5; i++) setTimeout(() => pulseFrom(STREAMS[(Math.random() * STREAMS.length) | 0].key, null, { quiet: true, size: 2.6, speed: 2.4 }), i * 90);
  }

  function setInset(px) { if (px !== inset) { inset = px; if (W) resize(); } }

  function setFocus(on) { focus = on; document.body.classList.toggle("nexus", on); moving = true; }

  return { init, setData, pulseFrom, setFocus, travel, setInset, STREAMS };
})();
