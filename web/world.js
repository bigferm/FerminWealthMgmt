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
  ];
  const STREAM = Object.fromEntries(STREAMS.map(s => [s.key, s]));
  const GAIN = [134, 240, 190], LOSS = [255, 134, 150];
  // night sea: deep navy bodies, foam and flow lines in cool light
  const INDIGO = [5, 12, 30], PRUSSIAN = [10, 24, 54], SLATE = [16, 34, 70], FOAM = [190, 222, 255];

  // ---- performance policy ----
  // quality 2 = full, 1 = trimmed, 0 = lite. Lite is the start point for reduced-power devices
  // (save-data, <=2 GB RAM, <=2 cores). A frame governor steps quality down, never up, if the
  // scene cannot hold ~40fps. ?quality=0|1|2 in the URL pins it (used for marketing captures).
  const mqReduced = matchMedia("(prefers-reduced-motion: reduce)");
  let reduced = mqReduced.matches; // static scene: no drift, no comets, drawn only when something changes
  const conn = navigator.connection || {};
  const lowPower = !!(conn.saveData || (navigator.deviceMemory && navigator.deviceMemory <= 2) || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 2));
  const pin = new URLSearchParams(location.search).get("quality");
  let quality = pin !== null ? Math.max(0, Math.min(2, +pin | 0)) : lowPower ? 0 : 2;
  const pinned = pin !== null;
  const DPR_CAP = [1, 1.5, 2];
  let bg, fx, bctx, ctx, W = 0, H = 0, dpr = 1, inset = 0, aurora = null, narrow = false;
  let raf = 0, dirty = true, lastDraw = 0, ema = 16, slow = 0, blurred = false, focusT = 0;
  let segs = [], tips = [], mains = [], stars = [], comets = [], pulses = [], waves = [], ribbons = [], meteors = [], embers = [];
  let focus = false, hover = null, bloom = 0, frame = 0, last = performance.now();
  let yaw = 0.35, YAW_SPEED = 0.045, pitch = 0, drag = null, mouse = { x: 0, y: 0 };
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
    addEventListener("resize", () => { resize(); });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) wake(); }); // hidden tab: the loop simply stops
    addEventListener("blur", () => { blurred = true; }); addEventListener("focus", () => { blurred = false; wake(); });
    blurred = !document.hasFocus();
    mqReduced.addEventListener?.("change", e => { reduced = e.matches; if (reduced) Object.assign(shot, aim); wake(); });
    fx.addEventListener("pointerdown", e => { drag = { x: e.clientX, yaw, moved: 0 }; fx.setPointerCapture(e.pointerId); });
    fx.addEventListener("pointermove", e => {
      mouse = { x: e.clientX, y: e.clientY };
      if (drag) { const dx = e.clientX - drag.x; drag.moved = Math.max(drag.moved, Math.abs(dx)); yaw = drag.yaw - dx * 0.006; }
      hover = pickTip(e.clientX, e.clientY); if (reduced) wake();
      fx.style.cursor = drag && drag.moved > 4 ? "grabbing" : hover && hover.item ? "pointer" : "grab";
    });
    fx.addEventListener("pointerup", e => {
      const click = drag && drag.moved < 5; drag = null;
      if (click && hover && hover.item) onPick(hover.item);
    });
    fx.addEventListener("pointerleave", () => { hover = null; });
    // the Nexus is playable: scroll to dolly in and out, arrow keys to walk around the tree
    fx.addEventListener("wheel", e => { if (!focus) return; e.preventDefault(); zoom = Math.max(0.55, Math.min(1.7, zoom * (1 + e.deltaY * 0.0012))); moving = true; wake(); }, { passive: false });
    addEventListener("keydown", e => {
      if (!focus || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
      if (e.key === "ArrowLeft") yaw -= 0.22; else if (e.key === "ArrowRight") yaw += 0.22;
      else if (e.key === "ArrowUp") zoom = Math.max(0.55, zoom * 0.9); else if (e.key === "ArrowDown") zoom = Math.min(1.7, zoom * 1.1);
      else return;
      e.preventDefault(); moving = true; wake();
    });
    if (reduced) Object.assign(shot, SHOTS.nexus);
    resize();
    wake();
  }

  function resize() {
    dpr = Math.min(devicePixelRatio || 1, DPR_CAP[quality]); W = innerWidth; H = innerHeight;
    for (const c of [bg, fx]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); c.style.width = W + "px"; c.style.height = H + "px"; }
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // on a phone the stage is narrow: grow the tree to fill it and keep it nearer the middle
    narrow = W < 640;
    CAM.f = narrow ? Math.min(H * 0.8, (W - inset) * 0.9) : Math.min(H * 0.95, (W - inset) * 0.62);
    CAM.cy = H * (narrow ? 0.68 : 0.62); placeCamera();
    paintSky(); buildAurora();
    if (!segs.length) grow();
    wake();
  }

  const SHIFT = () => shot.shift * (narrow ? 0.4 : 1);

  // ---------- run loop: sleeps when hidden, idles when static ----------
  function wake() {
    dirty = true;
    if (!raf && !document.hidden && bg) { last = performance.now(); raf = requestAnimationFrame(loop); }
  }

  function setQuality(q) {
    if (q === quality) return;
    quality = q; stars = []; resize();
  }

  // ---------- the static backdrop: sky gradient and the dark plain ----------
  function paintSky() {
    const g = bctx.createLinearGradient(0, 0, 0, H);
    const hz = CAM.cy + pitch * 60, p = Math.max(0.3, Math.min(0.9, hz / H));
    g.addColorStop(0, "#02040c"); g.addColorStop(p * 0.62, "#07122a"); g.addColorStop(p * 0.9, "#12304f");
    g.addColorStop(Math.min(0.99, p * 0.97), "#0c1a2b"); g.addColorStop(1, "#04070d");
    bctx.fillStyle = g; bctx.fillRect(0, 0, W, H);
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
    wake();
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
    if (reduced) { if (!opts.quiet) onArrive({ item: item || tip.item, stream: tip.stream }); return; } // static mode: report the arrival, skip the show
    wake();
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
  const STAR_TINT = [[220, 234, 255], [170, 200, 255], [255, 232, 205]];
  function drawStars(t) {
    if (!stars.length) {
      seed = 99;
      stars = Array.from({ length: [380, 640, 960][quality] }, () => {
        const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2, r = 9000;
        const y = Math.abs(u) * r * 0.9 + 300, rr = Math.sqrt(1 - u * u) * r, m = rnd() ** 4 * 1.8 + 0.3;
        return { p: [Math.cos(th) * rr, y, Math.sin(th) * rr], m, ph: rnd() * 6.28, sp: 0.5 + rnd() * 1.6, tint: rnd() < 0.62 ? 0 : rnd() < 0.6 ? 1 : 2, big: m > 1.75 };
      });
    }
    const hzY = CAM.cy + pitch * 60, tw = reduced ? 0 : t * 0.001;
    ctx.globalCompositeOperation = "lighter";
    for (let k = 0; k < 3; k++) {
      ctx.fillStyle = rgba(STAR_TINT[k], 1);
      for (const s of stars) {
        if (s.tint !== k) continue;
        const q = project(...s.p); if (!q || q.y > hzY) continue;
        // scintillation: a slow swell with a quick shimmer on top, so no two stars breathe together
        const a = 0.4 + 0.6 * Math.abs(Math.sin(s.ph + tw * s.sp)) * (0.8 + 0.2 * Math.sin(s.ph * 3 + tw * s.sp * 5.3));
        const fade = Math.min(1, (hzY - q.y) / (H * 0.12)); // thin out toward the haze
        ctx.globalAlpha = a * 0.8 * fade;
        if (s.big && quality > 0) { glowDot(q.x, q.y, s.m * 0.9, STAR_TINT[k], a * fade * 0.7); ctx.fillStyle = rgba(STAR_TINT[k], 1); ctx.globalAlpha = a * 0.5 * fade; ctx.fillRect(q.x - 5 * a, q.y - 0.4, 10 * a, 0.8); ctx.fillRect(q.x - 0.4, q.y - 5 * a, 0.8, 10 * a); }
        else ctx.fillRect(q.x, q.y, s.m, s.m);
      }
    }
    ctx.globalAlpha = 1;
  }

  // ---------- atmosphere: aurora curtains (pre-rendered, soft) and horizon haze ----------
  function buildAurora() {
    aurora = null; if (quality < 1) return;
    const sc = 3, aw = Math.ceil(W / sc), ah = Math.ceil(H * 0.6 / sc);
    aurora = document.createElement("canvas"); aurora.width = aw; aurora.height = ah;
    const a = aurora.getContext("2d");
    const bands = [{ c: [88, 226, 196], y: 0.66, amp: 0.1, f: 1.6, s: 1, k: 1 }, { c: [128, 150, 255], y: 0.52, amp: 0.12, f: 1.1, s: 2.3, k: 0.8 }, { c: [176, 120, 240], y: 0.42, amp: 0.08, f: 2.3, s: 4.1, k: 0.55 }];
    for (const b of bands) {
      const sh = ah * 0.62, g = a.createLinearGradient(0, 0, 0, sh);
      g.addColorStop(0, rgba(b.c, 0)); g.addColorStop(0.5, rgba(b.c, 0.14)); g.addColorStop(0.86, rgba(b.c, 0.5)); g.addColorStop(1, rgba(b.c, 0));
      a.fillStyle = g;
      for (let x = 0; x < aw; x++) {
        const u = x / aw, y = ah * b.y + Math.sin(u * Math.PI * 2 * b.f + b.s) * ah * b.amp + Math.sin(x * 0.09 + b.s * 3) * 1.5;
        const ray = 0.72 + 0.28 * Math.sin(x * 0.85 + b.s * 5) * Math.sin(x * 0.21 + b.s), env = Math.pow(Math.sin(Math.PI * u), 1.2);
        a.globalAlpha = Math.max(0, ray) * env * b.k; a.save(); a.translate(0, y - sh); a.fillRect(x, 0, 1.1, sh); a.restore();
      }
    }
  }

  function drawAtmosphere(t) {
    const hz = CAM.cy + pitch * 60, lw = W - inset;
    ctx.globalCompositeOperation = "lighter";
    if (aurora) {
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
      const sway = reduced ? 0 : Math.sin(t * 0.00006) * 22, br = reduced ? 0.42 : 0.42 + 0.1 * Math.sin(t * 0.00031);
      ctx.globalAlpha = br * (0.55 + 0.45 * focusT);
      ctx.drawImage(aurora, -20 + sway - Math.sin(yaw + shot.yaw) * 26, H * 0.02, W + 40, H * 0.6);
      ctx.globalAlpha = 1;
    }
    // horizon haze: a luminous band that swallows the far edge of the sea
    const g = ctx.createLinearGradient(0, hz - H * 0.2, 0, hz + H * 0.05);
    g.addColorStop(0, "rgba(120,170,225,0)"); g.addColorStop(0.72, "rgba(120,170,225,0.09)"); g.addColorStop(0.9, "rgba(150,196,240,0.12)"); g.addColorStop(1, "rgba(120,170,225,0)");
    ctx.fillStyle = g; ctx.fillRect(inset, hz - H * 0.2, lw, H * 0.25);
    // two slow drifts of mist
    if (quality > 0) for (let k = 0; k < 2; k++) {
      const mx = inset + lw * (0.5 + 0.45 * Math.sin(t * 0.00004 * (k + 1) + k * 2.4)), my = hz - H * (0.02 + k * 0.03), rx = lw * 0.38;
      ctx.save(); ctx.translate(mx, my); ctx.scale(1, 0.09);
      const m = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
      m.addColorStop(0, "rgba(160,200,240,0.09)"); m.addColorStop(0.5, "rgba(160,200,240,0.03)"); m.addColorStop(1, "rgba(160,200,240,0)");
      ctx.fillStyle = m; ctx.fillRect(-rx, -rx, rx * 2, rx * 2); ctx.restore();
    }
  }

  // ---------- the sea: abstract curling waves that envelop the scene ----------
  // Each layer is a band whose crest rises toward the edges of the stage, leaving a calm
  // hollow where the tree stands. Inside each band run foam-white flow lines; the two giant
  // waves at the edges curl inward as nested arcs with claws of foam along their lips.
  function seaY(layer, x, t) {
    const u = (x - inset) / (W - inset), hz = CAM.cy + pitch * 60, ph = t * 0.00022 * (1 + layer * 0.35) - yaw * (0.25 + layer * 0.12);
    const edge = Math.pow(Math.abs(u - (0.5 + SHIFT() * 0.6)) * 2, 2.4); // 0 at the hollow, 1+ at the edges
    const swell = Math.sin(u * 9 + ph * 3 + layer) * 0.5 + Math.sin(u * 23 - ph * 5 + layer * 2) * 0.22;
    const rise = layer < 2 ? 0.2 - layer * 0.035 : 0.05 - (layer - 2) * 0.02; // near swells stay low so the great waves stand clear
    return hz - H * (0.015 + layer * 0.012) - edge * H * rise - swell * H * (0.012 + edge * 0.02);
  }

  function drawSea(t) {
    ctx.globalCompositeOperation = "source-over";
    const hz = CAM.cy + pitch * 60, step = 8, bottom = H;
    const tones = [SLATE, PRUSSIAN, [44, 76, 138], INDIGO];
    const lw = W - inset;
    for (let layer = 0; layer < 4; layer++) {
      if (layer === 2) { // the great waves rise between the far swells and the near ones
        drawGreatCurl(inset + lw * (0.2 - SHIFT() * 0.3), hz + H * 0.05, Math.min(H * 0.3, lw * 0.2), t, 1);
        drawGreatCurl(W - lw * (0.12 - SHIFT() * 0.15), hz + H * 0.06, Math.min(H * 0.4, lw * 0.27), t, -1);
      }
      const top = [];
      for (let x = inset - step; x <= W + step; x += step) top.push([x, seaY(layer, x, t)]);
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = rgba(tones[layer], layer ? 0.97 : 0.85);
      ctx.beginPath(); ctx.moveTo(inset, bottom); top.forEach(([x, y]) => ctx.lineTo(x, y)); ctx.lineTo(W, bottom); ctx.closePath(); ctx.fill();
      // flow lines inside the band, in light
      ctx.globalCompositeOperation = "lighter";
      ctx.strokeStyle = rgba(FOAM, 0.22 - layer * 0.03); ctx.lineWidth = 1;
      for (let k = 1; k <= (layer === 3 ? [6, 10, 14][quality] : [3, 5, 6][quality]); k++) {
        ctx.beginPath();
        top.forEach(([x, y], i) => { const yy = y + k * (6 + layer * 2) * (layer === 3 ? 1 + k * 0.35 : 1) + Math.sin(x * 0.02 + k + t * 0.0006) * 2; i ? ctx.lineTo(x, Math.min(yy, bottom)) : ctx.moveTo(x, yy); });
        ctx.stroke();
      }
      // foam along the lip: little claws at each crest
      // the lip itself glows, with claws of foam at each crest
      ctx.strokeStyle = rgba(FOAM, 0.4); ctx.lineWidth = 1.3; ctx.beginPath(); top.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
      ctx.fillStyle = rgba(FOAM, 0.6); ctx.strokeStyle = rgba(FOAM, 0.65);
      for (let i = 2; i < top.length - 2; i++) {
        const [x, y] = top[i];
        if (y < top[i - 1][1] && y <= top[i + 1][1] && y < top[i - 2][1] && y <= top[i + 2][1]) foamClaw(x, y, 5 + layer * 2.5, layer % 2 ? 1 : -1);
      }
    }
    // rows of small whitecaps across the open sea, bigger as they come nearer
    ctx.globalCompositeOperation = "lighter";
    ctx.strokeStyle = rgba(FOAM, 0.3); ctx.fillStyle = rgba(FOAM, 0.3);
    for (let row = 2; row <= 8; row += quality ? 1.5 : 3) {
      const y0 = hz + H * (0.02 + row * row * 0.0045), size = 1.6 + row * 0.9, gap = 46 + row * 16;
      const off = ((t * 0.008 * (0.6 + row * 0.15) - yaw * 60 * row) % gap + gap) % gap;
      for (let n = 0, x = inset - gap + off + (row % 2) * gap * 0.5; x < W + gap; x += gap, n++) {
        const h = Math.sin(n * 12.9898 + row * 78.233) * 43758.5453 % 1; // stable jitter per cap
        if (Math.abs(h) < 0.3) continue;
        const y = y0 + Math.sin(x * 0.013 + row) * 4 + h * size * 3;
        if (y < seaY(3, x, t) + size * 2) continue; // only on open water
        foamClaw(x, y, size, row % 2 ? 1 : -1);
      }
    }
    // a far peak in the hollow between the waves, a dark silhouette with moonlit snow
    ctx.globalCompositeOperation = "source-over";
    const px = CAM.cx - (W - inset) * SHIFT() * 0.4 + Math.sin(yaw) * 40, pw = Math.min(70, W * 0.05);
    ctx.fillStyle = rgba(PRUSSIAN, 0.85); ctx.beginPath(); ctx.moveTo(px - pw, hz - H * 0.02); ctx.lineTo(px - pw * 0.18, hz - H * 0.02 - pw * 0.62); ctx.lineTo(px + pw * 0.2, hz - H * 0.02 - pw * 0.6); ctx.lineTo(px + pw, hz - H * 0.02); ctx.fill();
    ctx.fillStyle = rgba(FOAM, 0.55); ctx.beginPath(); ctx.moveTo(px - pw * 0.42, hz - H * 0.02 - pw * 0.34); ctx.lineTo(px - pw * 0.18, hz - H * 0.02 - pw * 0.62); ctx.lineTo(px + pw * 0.2, hz - H * 0.02 - pw * 0.6); ctx.lineTo(px + pw * 0.44, hz - H * 0.02 - pw * 0.32);
    for (let k = 0; k <= 6; k++) ctx.lineTo(px + pw * (0.44 - k * 0.143), hz - H * 0.02 - pw * (0.32 + (k % 2) * 0.08)); ctx.fill();
  }

  function foamClaw(x, y, r, dir) {
    ctx.lineWidth = 1.4;
    for (let f = 0; f < 4; f++) {
      const a0 = -Math.PI / 2 + dir * (f * 0.5), cx = x + dir * f * r * 0.55, cy = y - r * 0.15 + f * r * 0.12;
      ctx.beginPath(); ctx.arc(cx, cy, r * (0.55 - f * 0.08), a0, a0 + dir * 2.4, dir < 0); ctx.stroke();
    }
    ctx.beginPath(); ctx.arc(x, y + r * 0.2, r * 0.32, 0, 6.283); ctx.fill();
  }

  // The giant wave: a wall of water rises from the sea, its crest curls forward into a
  // tightening hook, foam claws reach off the lip and spray flies ahead. It sways slowly.
  // dir = 1 breaks toward the right, -1 toward the left.
  function drawGreatCurl(cx, cy, R, t, dir) {
    const sway = reduced ? 0 : Math.sin(t * 0.00045 + dir) * 0.06, sea = CAM.cy + pitch * 60 + H * 0.04;
    const X = (u) => cx + dir * u * R, Y = (v) => cy + v * R;
    const crest = [X(0.15 + sway), Y(-1.0 - sway * 0.5)], hook = [X(0.42 + sway * 1.4), Y(-0.55)];
    // body: back of the wave, the crest, then the hollow face falling back to the sea
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = rgba(INDIGO, 0.97); ctx.beginPath();
    ctx.moveTo(X(-1.25), sea);
    ctx.bezierCurveTo(X(-0.9), Y(-0.3), X(-0.45), Y(-1.05), ...crest);
    ctx.bezierCurveTo(X(0.55), Y(-0.98), X(0.72), Y(-0.6), ...hook);
    ctx.bezierCurveTo(X(0.2), Y(-0.62), X(0.05), Y(-0.1), X(0.45), sea);
    ctx.closePath(); ctx.fill();
    // a lighter inner band and flow lines that follow the shape
    ctx.fillStyle = rgba(PRUSSIAN, 0.95); ctx.beginPath();
    ctx.moveTo(X(-0.95), sea); ctx.bezierCurveTo(X(-0.7), Y(-0.25), X(-0.35), Y(-0.85), X(0.1), Y(-0.86));
    ctx.bezierCurveTo(X(0.35), Y(-0.86), X(0.45), Y(-0.7), X(0.3), Y(-0.62));
    ctx.bezierCurveTo(X(0.05), Y(-0.55), X(-0.1), Y(-0.1), X(0.2), sea); ctx.closePath(); ctx.fill();
    ctx.globalCompositeOperation = "lighter";
    ctx.strokeStyle = rgba(FOAM, 0.3); ctx.lineWidth = 1;
    for (let k = 0; k < 12; k++) {
      const o = k * 0.05, ph = reduced ? 0 : Math.sin(t * 0.0012 + k * 0.7) * 0.015; ctx.beginPath();
      ctx.moveTo(X(-1.15 + o), sea); ctx.bezierCurveTo(X(-0.85 + o + ph), Y(-0.3 + o * 0.6), X(-0.42 + o * 0.6), Y(-0.98 + o + ph), X(0.12 + o * 0.2), Y(-0.94 + o * 1.1));
      ctx.stroke();
    }
    // the hook: a tightening spiral at the lip
    const hx = X(0.3 + sway), hy = Y(-0.78), turns = 1.7 * Math.PI, N = 40, a0 = dir > 0 ? -Math.PI * 0.35 : -Math.PI * 0.65;
    ctx.lineCap = "round"; ctx.globalCompositeOperation = "source-over";
    for (let i = 0; i < N; i++) {
      const th = (i / N) * turns, th1 = ((i + 1) / N) * turns, k = 1 - th / turns;
      const r0 = R * 0.26 * (1 - th / (turns * 1.15)), r1 = R * 0.26 * (1 - th1 / (turns * 1.15));
      const a = a0 + dir * th, b = a0 + dir * th1;
      ctx.strokeStyle = rgba(i < N * 0.5 ? INDIGO : PRUSSIAN, 1); ctx.lineWidth = R * 0.11 * k + 1;
      ctx.beginPath(); ctx.moveTo(hx + Math.cos(a) * r0, hy + Math.sin(a) * r0); ctx.lineTo(hx + Math.cos(b) * r1, hy + Math.sin(b) * r1); ctx.stroke();
    }
    ctx.globalCompositeOperation = "lighter";
    ctx.strokeStyle = rgba(FOAM, 0.55); ctx.lineWidth = 1.2; ctx.beginPath();
    for (let i = 0; i <= N; i++) { const th = (i / N) * turns * 0.95, r = R * 0.26 * (1 - th / (turns * 1.15)), a = a0 + dir * th; i ? ctx.lineTo(hx + Math.cos(a) * r, hy + Math.sin(a) * r) : ctx.moveTo(hx + Math.cos(a) * r, hy + Math.sin(a) * r); }
    ctx.stroke();
    // claws of foam along the lip, from the crest round the outside of the hook
    ctx.strokeStyle = rgba(FOAM, 0.75); ctx.fillStyle = rgba(FOAM, 0.75);
    for (let k = 0; k < 12; k++) {
      const u = k / 11, x = crest[0] + (hook[0] - crest[0]) * u + dir * Math.sin(u * Math.PI) * R * 0.18, y = crest[1] + (hook[1] - crest[1]) * u - Math.sin(u * Math.PI) * R * 0.08;
      const r = R * (0.055 - u * 0.02), a = -Math.PI / 2 + dir * (0.4 + u * 1.6);
      ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, r, a - dir * 0.6, a + dir * 2.4, dir < 0); ctx.stroke();
      ctx.beginPath(); ctx.arc(x + Math.cos(a) * r * 1.7, y + Math.sin(a) * r * 1.7, r * 0.38, 0, 6.283); ctx.fill();
    }
    // spray thrown forward off the lip
    for (let k = 0; k < (quality ? 34 : 14); k++) {
      const j = Math.sin(t * 0.0009 + k * 1.7) * 0.03, u = ((k * 29) % 34) / 34;
      const x = X(0.25 + u * 0.75 + j), y = Y(-1.05 + ((k * 13) % 17) / 22 + u * 0.3);
      ctx.beginPath(); ctx.arc(x, y, 1 + (k % 3) * 1.1, 0, 6.283); ctx.fill();
    }
  }

  // ---------- the dunes: sand in the foreground, the tree rooted on the nearest crest ----------
  function duneY(layer, x, t, base) {
    const u = (x - inset) / (W - inset), sh = yaw * (0.5 + layer * 0.35), drift = reduced ? 0 : t * 0.000012 * (layer + 1);
    const crest = Math.sin(u * (2.2 + layer * 0.9) + sh + drift + layer * 1.7) * 0.5 + Math.sin(u * (5.1 + layer) - sh * 0.7 + layer) * 0.18;
    const edge = Math.pow(Math.abs(u - 0.5) * 2, 2);
    const top = layer === 0 ? base.y + 70 - 76 * Math.exp(-(((x - base.x) / (W * 0.2)) ** 2)) : H * (0.82 + layer * 0.07) - edge * H * (layer === 1 ? 0.12 : 0.06);
    return top + crest * H * (0.035 + layer * 0.012) * (layer === 0 ? Math.min(1, Math.abs(x - base.x) / (W * 0.12)) : 1);
  }

  function drawDunes(t, after) {
    const base = project(0, 0, 0) || { x: CAM.cx, y: H * 0.8 };
    const sands = [[24, 26, 44], [16, 18, 34], [9, 11, 22]];
    for (let layer = after ? 1 : 0; layer < (after ? 3 : 1); layer++) {
      const step = 10, top = [];
      for (let x = inset - step; x <= W + step; x += step) top.push([x, duneY(layer, x, t, base)]);
      const minY = Math.min(...top.map(p => p[1]));
      const g = ctx.createLinearGradient(0, minY, 0, H);
      g.addColorStop(0, rgba(mix(sands[layer], [120, 130, 170], 0.25), 1)); g.addColorStop(0.3, rgba(sands[layer], 1)); g.addColorStop(1, rgba(mix(sands[layer], [0, 0, 0], 0.4), 1));
      ctx.globalCompositeOperation = "source-over"; ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(inset, H); top.forEach(([x, y]) => ctx.lineTo(x, y)); ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
      // sun-lit lip and the shadowed lee of each crest
      ctx.globalCompositeOperation = "lighter";
      ctx.strokeStyle = rgba(FOAM, 0.32 - layer * 0.06); ctx.lineWidth = 1.2; ctx.beginPath(); top.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
      // wind ripples follow the crest down the slope
      ctx.strokeStyle = rgba([110, 140, 200], 0.07); ctx.lineWidth = 1;
      for (let k = 1; k <= [3, 5, 7][quality]; k++) {
        ctx.beginPath();
        top.forEach(([x, y], i) => { const yy = y + k * k * 3.2 + 4 + Math.sin(x * 0.03 + k * 1.3 + layer) * (1 + k * 0.4); i ? ctx.lineTo(x, yy) : ctx.moveTo(x, yy); });
        ctx.stroke();
      }
    }
    // sand blown off the crests
    if (after && !reduced) {
      if (Math.random() < 0.5) grains.push({ x: inset + Math.random() * (W - inset), y: 0, layer: 1 + (Math.random() * 2 | 0), v: 1 + Math.random() * 2.5, life: 1 });
      ctx.globalCompositeOperation = "lighter"; ctx.fillStyle = "rgba(190,215,255,0.5)";
      for (let k = grains.length - 1; k >= 0; k--) {
        const gr = grains[k]; gr.x -= gr.v; gr.life -= 0.012;
        const y = duneY(gr.layer, gr.x, t, base) - 3 - Math.sin(gr.life * 6) * 6;
        ctx.fillRect(gr.x, y, 1.6, 1.6);
        if (gr.life <= 0 || gr.x < inset) grains.splice(k, 1);
      }
    }
  }
  const grains = [];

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
      const passes = quality ? [[w * 4.5, 0.035 * fade], [w * 1.6, 0.11 * fade], [Math.max(0.5, w * 0.55), 0.75 * fade]] : [[w * 1.8, 0.1 * fade], [Math.max(0.5, w * 0.55), 0.75 * fade]];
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
      if (d > 0.35 && !narrow && !underHud(end.x, end.y)) {
        ctx.globalCompositeOperation = "source-over";
        ctx.font = "600 11px 'Segoe UI Variable Text', 'Segoe UI', Inter, sans-serif"; ctx.fillStyle = rgba(r.col, 0.9 * fade);
        ctx.fillText(`${r.symbol} ${r.change >= 0 ? "+" : ""}${r.change.toFixed(2)}%`, end.x + 8, end.y + 4);
        ctx.globalCompositeOperation = "lighter";
      }
    }
  }

  // glows are pre-rendered once per tint and stamped; far cheaper than a gradient per dot per frame
  const sprites = new Map();
  function glowSprite(col) {
    const k = (col[0] >> 3) + "," + (col[1] >> 3) + "," + (col[2] >> 3);
    let c = sprites.get(k); if (c) return c;
    c = document.createElement("canvas"); c.width = c.height = 96;
    const g = c.getContext("2d"), r = g.createRadialGradient(48, 48, 0, 48, 48, 48), w = mix(col, [255, 255, 255], 0.55);
    r.addColorStop(0, "rgba(255,255,255,1)"); r.addColorStop(0.1, rgba(w, 0.7)); r.addColorStop(0.26, rgba(col, 0.3));
    r.addColorStop(0.55, rgba(col, 0.07)); r.addColorStop(1, rgba(col, 0));
    g.fillStyle = r; g.fillRect(0, 0, 96, 96); sprites.set(k, c); return c;
  }
  function glowDot(x, y, r, col, a) {
    const R = r * 5; ctx.globalAlpha = Math.max(0, Math.min(1, a));
    ctx.drawImage(glowSprite(col), x - R, y - R, R * 2, R * 2); ctx.globalAlpha = 1;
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

  // on the Nexus the HUD (net worth, legend, arrivals) sits over the scene; world labels step aside for it
  function underHud(x, y) {
    if (!focus || narrow) return focus && narrow && y < H * 0.4;
    const lw = W - inset;
    return (x < inset + Math.min(430, lw * 0.42) && y < H * 0.46) || (x > W - 360 && y < H * 0.66);
  }

  function drawLabels() {
    ctx.globalCompositeOperation = "source-over";
    ctx.font = "500 13px 'Segoe UI Variable Text', 'Segoe UI', Inter, sans-serif"; ctx.textAlign = "center"; ctx.shadowColor = "rgba(0,0,0,.9)"; ctx.shadowBlur = 8;
    mains.forEach(g => {
      const p = g.p, q = project(p[0] * 1.25, p[1] + 40, p[2] * 1.25); if (!q) return;
      const d = depthOf(q.z); if (d < 0.3 || underHud(q.x, q.y)) return;
      ctx.lineJoin = "round"; ctx.lineWidth = 4; ctx.strokeStyle = "rgba(3,8,18,0.7)"; ctx.strokeText(STREAM[g.stream].label, q.x, q.y); // halo keeps labels readable over foam
      ctx.fillStyle = rgba(STREAM[g.stream].color, 0.42 + 0.5 * d);
      ctx.fillText(STREAM[g.stream].label, q.x, q.y);
    });
    ctx.textAlign = "start"; ctx.shadowBlur = 0;
  }

  // a tapered, two-pass streak: a wide faint halo under a thin bright core
  function streak(pts, col, w, a) {
    const n = pts.length; if (n < 2) return;
    ctx.lineCap = "round";
    for (let i = 1; i < n; i++) {
      const f = i / n, e = f * f * (3 - 2 * f); // smoothstep taper
      ctx.strokeStyle = rgba(col, e * a * 0.16); ctx.lineWidth = e * w * 3.4;
      ctx.beginPath(); ctx.moveTo(pts[i - 1].x, pts[i - 1].y); ctx.lineTo(pts[i].x, pts[i].y); ctx.stroke();
      ctx.strokeStyle = rgba(mix(col, [255, 255, 255], f * 0.6), e * a); ctx.lineWidth = Math.max(0.4, e * w);
      ctx.beginPath(); ctx.moveTo(pts[i - 1].x, pts[i - 1].y); ctx.lineTo(pts[i].x, pts[i].y); ctx.stroke();
    }
  }

  function drawComets(dt) {
    ctx.globalCompositeOperation = "lighter";
    const keep = [12, 20, 30][quality];
    for (let k = comets.length - 1; k >= 0; k--) {
      const c = comets[k]; c.t += dt / 1000 / c.dur;
      const e = 1 - Math.pow(1 - Math.min(c.t, 1), 3), tp = c.tip.p;
      const p = [c.from[0] + (tp[0] - c.from[0]) * e, c.from[1] + (tp[1] - c.from[1]) * e, c.from[2] + (tp[2] - c.from[2]) * e];
      const q = project(...p);
      if (q) c.trail.push(q); if (c.trail.length > keep) c.trail.shift();
      streak(c.trail, c.col, 2.8, 0.9);
      if (q) {
        glowDot(q.x, q.y, 2.6, c.col, 0.95);
        if (quality > 1 && embers.length < 80) embers.push({ x: q.x, y: q.y, vx: (Math.random() - 0.5) * 0.8, vy: Math.random() * 0.6, life: 1, col: c.col });
      }
      if (c.t >= 1) {
        comets.splice(k, 1);
        const tq = project(...tp); if (tq) sparks.push({ x: tq.x, y: tq.y, r: 0, col: c.col });
        pulses.push(makePulse(c.tip, c.item, c.col, { ...c.opts, speed: (c.opts.speed || 1.6) * (reduced ? 0.5 : 1) }));
      }
    }
    for (let k = embers.length - 1; k >= 0; k--) {
      const m = embers[k], s = dt / 16.7; m.x += m.vx * s; m.y += m.vy * s; m.life -= 0.04 * s;
      if (m.life <= 0) { embers.splice(k, 1); continue; }
      ctx.fillStyle = rgba(m.col, m.life * 0.6); ctx.fillRect(m.x, m.y, 1.4, 1.4);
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
      streak(p.trail, p.col, p.size * 1.2, 0.7);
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
      const R = 190 + bloom * 120, pk = 0.12 + bloom * 0.3, b = ctx.createRadialGradient(base.x, base.y, 0, base.x, base.y, R);
      b.addColorStop(0, `rgba(215,238,255,${pk})`); b.addColorStop(0.25, `rgba(190,224,255,${pk * 0.5})`); b.addColorStop(0.6, `rgba(170,210,250,${pk * 0.14})`); b.addColorStop(1, "rgba(170,210,250,0)");
      ctx.fillStyle = b; ctx.fillRect(base.x - R, base.y - R, R * 2, R * 2);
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

  // A veil keeps copy legible: on every screen except the Nexus the scene is dimmed under the
  // glass panels, strongest on the content side, and the Nexus keeps a light vignette for its HUD.
  function drawVeil() {
    ctx.globalCompositeOperation = "source-over";
    const calm = 1 - focusT, lw = W - inset;
    if (calm > 0.01) {
      const g = ctx.createLinearGradient(inset, 0, W, 0);
      g.addColorStop(0, `rgba(3,6,14,${0.5 * calm})`); g.addColorStop(0.55, `rgba(3,6,14,${0.34 * calm})`); g.addColorStop(1, `rgba(3,6,14,${0.18 * calm})`);
      ctx.fillStyle = g; ctx.fillRect(inset, 0, lw, H);
    }
    if (focusT > 0.01) {
      const r = ctx.createRadialGradient(inset + lw * 0.12, H * 0.16, 0, inset + lw * 0.12, H * 0.16, Math.max(lw, H) * 0.5);
      r.addColorStop(0, `rgba(2,5,12,${0.42 * focusT})`); r.addColorStop(1, "rgba(2,5,12,0)");
      ctx.fillStyle = r; ctx.fillRect(inset, 0, lw, H);
    }
  }

  function loop(now) {
    raf = 0;
    if (document.hidden) return; // visibilitychange wakes us again
    const still = reduced && !moving && !drag && !dirty;
    if (still) return; // static scene: nothing changed, nothing to draw
    raf = requestAnimationFrame(loop);
    // pacing: backdrop screens run at 30fps, an unfocused window at ~10fps, lite mode at 30fps
    const gap = blurred ? 100 : (!focus && !moving) || quality === 0 ? 33 : 0;
    if (gap && now - lastDraw < gap - 3) return;
    const t0 = performance.now(), dt = Math.min(64, now - last); last = now; lastDraw = now;
    dirty = false;
    frame++;
    // frame governor: judge the real frame interval at full pacing, step quality down if it sags
    if (!pinned && !reduced && !gap && quality > 0 && frame > 30) {
      ema += (dt - ema) * 0.06;
      if (ema > 25) { if (++slow > 60) { slow = 0; ema = 16; setQuality(quality - 1); return; } } else slow = Math.max(0, slow - 2);
    }
    focusT += ((focus ? 1 : 0) - focusT) * (reduced ? 1 : Math.min(1, dt / 420));
    steer(dt);
    if (!drag && !reduced) yaw += YAW_SPEED * dt / 1000 * (focus ? 1 : 0.6);
    const targetPitch = focus && !reduced ? ((mouse.y / H) - 0.5) * 0.5 : 0; // the camera leans toward the pointer
    pitch += (targetPitch - pitch) * (reduced ? 0 : 0.04);
    cosY = Math.cos(yaw + shot.yaw); sinY = Math.sin(yaw + shot.yaw);
    ctx.clearRect(0, 0, W, H);
    drawStars(now);
    drawAtmosphere(now);
    drawMeteors(dt);
    drawSea(now);
    drawDunes(now, false); // the crest the tree grows from
    drawTree(false);
    drawRibbons(now);
    drawTips(now);
    drawLabels();
    drawComets(dt);
    drawPulses(dt);
    drawDunes(now, true);  // nearer dunes pass in front of the roots
    drawVeil();
    drawTooltip();
    if (!reduced) {
      if (focus && Math.random() < 0.03) pulseFrom(STREAMS[(Math.random() * STREAMS.length) | 0].key, null, { quiet: true, size: 1.8 });
      if (!focus && Math.random() < 0.012) pulseFrom(STREAMS[(Math.random() * STREAMS.length) | 0].key, null, { quiet: true, size: 1.5 });
    }
    // lite mode under load: if drawing alone eats the budget, trim immediately
    if (!pinned && quality > 0 && performance.now() - t0 > 40 && ++slow > 20) { slow = 0; setQuality(quality - 1); }
  }

  function placeCamera() {
    CAM.dist = shot.dist * (focus ? zoom : 1); CAM.height = shot.height;
    CAM.cx = inset + (W - inset) * (0.5 + SHIFT());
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
    aim = next; moving = true; wake();
    if (view !== "nexus") zoom = 1;
    // a surge of light runs down the tree as the camera moves
    if (!reduced && tips.length) for (let i = 0; i < 5; i++) setTimeout(() => pulseFrom(STREAMS[(Math.random() * STREAMS.length) | 0].key, null, { quiet: true, size: 2.6, speed: 2.4 }), i * 90);
  }

  function setInset(px) { if (px !== inset) { inset = px; if (W) resize(); } }

  function setFocus(on) { focus = on; document.body.classList.toggle("nexus", on); moving = true; wake(); }

  return { init, setData, pulseFrom, setFocus, travel, setInset, STREAMS, setQuality, get quality() { return quality; } };
})();
