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
  // Ink palette for the wave-and-dune world: indigo ink, foam, paper sky, sand, seal red.
  const GAIN = [24, 110, 96], LOSS = [196, 62, 42];
  const INDIGO = [24, 40, 84], PRUSSIAN = [36, 66, 124], SLATE = [104, 128, 170], FOAM = [250, 243, 228];
  const SKY = [244, 214, 182];
  // any stream's pastel light becomes an ink of the same hue, dark enough to read on paper
  const ink = c => mix(INDIGO, [c[0] * 0.62, c[1] * 0.62, c[2] * 0.62], 0.42);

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

  // ---------- the static backdrop: a warm paper sky with soft cloud banks ----------
  function paintSky() {
    const g = bctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, "#eab48b"); g.addColorStop(0.35, "#f2cba6"); g.addColorStop(0.62, "#f8e2c8"); g.addColorStop(1, "#f3dcc0");
    bctx.fillStyle = g; bctx.fillRect(0, 0, W, H);
    const hz = CAM.cy + pitch * 60;
    const glow = bctx.createRadialGradient(CAM.cx, hz - H * 0.1, 0, CAM.cx, hz - H * 0.1, W * 0.5);
    glow.addColorStop(0, "rgba(255,246,228,0.75)"); glow.addColorStop(1, "rgba(255,246,228,0)");
    bctx.fillStyle = glow; bctx.fillRect(0, 0, W, H);
    // cloud banks: rows of overlapping soft lobes, blue-grey like washed ink
    seed = 4242;
    for (let row = 0; row < 3; row++) {
      const y0 = H * (0.08 + row * 0.13), n = 7 + row * 2;
      for (let k = 0; k < n; k++) {
        const x = inset + ((k + rnd() * 0.6) / n) * (W - inset), rw = 60 + rnd() * 120, rh = 14 + rnd() * 18;
        bctx.fillStyle = `rgba(${row ? "255,248,236" : "150,168,200"},${row ? 0.35 : 0.28})`;
        for (let j = 0; j < 4; j++) { bctx.beginPath(); bctx.ellipse(x + j * rw * 0.35, y0 + Math.sin(j * 2.1) * rh * 0.4 + rnd() * 8, rw * 0.5, rh, 0, 0, 6.283); bctx.fill(); }
      }
    }
    // paper grain
    for (let i = 0; i < (W * H) / 900; i++) { bctx.fillStyle = `rgba(120,80,40,${rnd() * 0.05})`; bctx.fillRect(rnd() * W, rnd() * H, 1, 1); }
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
  // sea spray and snow drifting across the sky, like the flecks in a woodblock print
  function drawStars(t) {
    if (!stars.length) {
      seed = 99;
      stars = Array.from({ length: 260 }, () => ({ x: rnd(), y: rnd() * 0.75, m: rnd() ** 3 * 2.4 + 0.6, v: 0.2 + rnd() * 0.8, ph: rnd() * 6.28 }));
    }
    ctx.globalCompositeOperation = "source-over";
    const drift = reduced ? 0 : t * 0.000006;
    for (const s of stars) {
      const x = inset + (((s.x + drift * s.v - yaw * 0.04) % 1 + 1) % 1) * (W - inset), y = (s.y + Math.sin(t * 0.0004 + s.ph) * 0.004) * H;
      ctx.fillStyle = `rgba(255,252,244,${0.55 + 0.4 * Math.sin(s.ph + t * 0.001)})`;
      ctx.beginPath(); ctx.arc(x, y, s.m, 0, 6.283); ctx.fill();
    }
  }

  // ---------- the sea: abstract curling waves that envelop the scene ----------
  // Each layer is a band whose crest rises toward the edges of the stage, leaving a calm
  // hollow where the tree stands. Inside each band run foam-white flow lines; the two giant
  // waves at the edges curl inward as nested arcs with claws of foam along their lips.
  function seaY(layer, x, t) {
    const u = (x - inset) / (W - inset), hz = CAM.cy + pitch * 60, ph = t * 0.00022 * (1 + layer * 0.35) - yaw * (0.25 + layer * 0.12);
    const edge = Math.pow(Math.abs(u - (0.5 + shot.shift * 0.6)) * 2, 2.4); // 0 at the hollow, 1+ at the edges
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
        drawGreatCurl(inset + lw * (0.2 - shot.shift * 0.3), hz + H * 0.05, Math.min(H * 0.3, lw * 0.2), t, 1);
        drawGreatCurl(W - lw * (0.12 - shot.shift * 0.15), hz + H * 0.06, Math.min(H * 0.4, lw * 0.27), t, -1);
      }
      const top = [];
      for (let x = inset - step; x <= W + step; x += step) top.push([x, seaY(layer, x, t)]);
      ctx.fillStyle = rgba(tones[layer], layer ? 0.96 : 0.7);
      ctx.beginPath(); ctx.moveTo(inset, bottom); top.forEach(([x, y]) => ctx.lineTo(x, y)); ctx.lineTo(W, bottom); ctx.closePath(); ctx.fill();
      // flow lines inside the band
      ctx.strokeStyle = rgba(FOAM, 0.35 - layer * 0.04); ctx.lineWidth = 1.1;
      for (let k = 1; k <= (layer === 3 ? 12 : 4); k++) {
        ctx.beginPath();
        top.forEach(([x, y], i) => { const yy = y + k * (6 + layer * 2) * (layer === 3 ? 1 + k * 0.35 : 1) + Math.sin(x * 0.02 + k + t * 0.0006) * 2; i ? ctx.lineTo(x, Math.min(yy, bottom)) : ctx.moveTo(x, yy); });
        ctx.stroke();
      }
      // foam along the lip: little claws at each crest
      ctx.fillStyle = rgba(FOAM, 0.92); ctx.strokeStyle = rgba(FOAM, 0.95);
      for (let i = 2; i < top.length - 2; i++) {
        const [x, y] = top[i];
        if (y < top[i - 1][1] && y <= top[i + 1][1] && y < top[i - 2][1] && y <= top[i + 2][1]) foamClaw(x, y, 5 + layer * 2.5, layer % 2 ? 1 : -1);
      }
    }
    // rows of small whitecaps across the open sea, bigger as they come nearer
    ctx.strokeStyle = rgba(FOAM, 0.85); ctx.fillStyle = rgba(FOAM, 0.85);
    for (let row = 1; row <= 9; row++) {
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
    // a far peak in the hollow between the waves, small as in the print
    const px = CAM.cx - (W - inset) * shot.shift * 0.4 + Math.sin(yaw) * 40, pw = Math.min(70, W * 0.05);
    ctx.fillStyle = rgba(PRUSSIAN, 0.85); ctx.beginPath(); ctx.moveTo(px - pw, hz - H * 0.02); ctx.lineTo(px - pw * 0.18, hz - H * 0.02 - pw * 0.62); ctx.lineTo(px + pw * 0.2, hz - H * 0.02 - pw * 0.6); ctx.lineTo(px + pw, hz - H * 0.02); ctx.fill();
    ctx.fillStyle = rgba(FOAM, 0.95); ctx.beginPath(); ctx.moveTo(px - pw * 0.42, hz - H * 0.02 - pw * 0.34); ctx.lineTo(px - pw * 0.18, hz - H * 0.02 - pw * 0.62); ctx.lineTo(px + pw * 0.2, hz - H * 0.02 - pw * 0.6); ctx.lineTo(px + pw * 0.44, hz - H * 0.02 - pw * 0.32);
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
    ctx.strokeStyle = rgba(FOAM, 0.5); ctx.lineWidth = 1.1;
    for (let k = 0; k < 6; k++) {
      const o = k * 0.09; ctx.beginPath();
      ctx.moveTo(X(-1.15 + o), sea); ctx.bezierCurveTo(X(-0.85 + o), Y(-0.3 + o * 0.6), X(-0.42 + o * 0.6), Y(-0.98 + o), X(0.12 + o * 0.2), Y(-0.94 + o * 1.1));
      ctx.stroke();
    }
    // the hook: a tightening spiral at the lip
    const hx = X(0.3 + sway), hy = Y(-0.78), turns = 1.7 * Math.PI, N = 40, a0 = dir > 0 ? -Math.PI * 0.35 : -Math.PI * 0.65;
    ctx.lineCap = "round";
    for (let i = 0; i < N; i++) {
      const th = (i / N) * turns, th1 = ((i + 1) / N) * turns, k = 1 - th / turns;
      const r0 = R * 0.26 * (1 - th / (turns * 1.15)), r1 = R * 0.26 * (1 - th1 / (turns * 1.15));
      const a = a0 + dir * th, b = a0 + dir * th1;
      ctx.strokeStyle = rgba(i < N * 0.5 ? INDIGO : PRUSSIAN, 1); ctx.lineWidth = R * 0.11 * k + 1;
      ctx.beginPath(); ctx.moveTo(hx + Math.cos(a) * r0, hy + Math.sin(a) * r0); ctx.lineTo(hx + Math.cos(b) * r1, hy + Math.sin(b) * r1); ctx.stroke();
    }
    ctx.strokeStyle = rgba(FOAM, 0.8); ctx.lineWidth = 1.2; ctx.beginPath();
    for (let i = 0; i <= N; i++) { const th = (i / N) * turns * 0.95, r = R * 0.26 * (1 - th / (turns * 1.15)), a = a0 + dir * th; i ? ctx.lineTo(hx + Math.cos(a) * r, hy + Math.sin(a) * r) : ctx.moveTo(hx + Math.cos(a) * r, hy + Math.sin(a) * r); }
    ctx.stroke();
    // claws of foam along the lip, from the crest round the outside of the hook
    ctx.strokeStyle = rgba(FOAM, 0.97); ctx.fillStyle = rgba(FOAM, 0.97);
    for (let k = 0; k < 12; k++) {
      const u = k / 11, x = crest[0] + (hook[0] - crest[0]) * u + dir * Math.sin(u * Math.PI) * R * 0.18, y = crest[1] + (hook[1] - crest[1]) * u - Math.sin(u * Math.PI) * R * 0.08;
      const r = R * (0.055 - u * 0.02), a = -Math.PI / 2 + dir * (0.4 + u * 1.6);
      ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, r, a - dir * 0.6, a + dir * 2.4, dir < 0); ctx.stroke();
      ctx.beginPath(); ctx.arc(x + Math.cos(a) * r * 1.7, y + Math.sin(a) * r * 1.7, r * 0.38, 0, 6.283); ctx.fill();
    }
    // spray thrown forward off the lip
    for (let k = 0; k < 34; k++) {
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
    const sands = [[236, 205, 164], [226, 190, 142], [214, 172, 120]];
    for (let layer = after ? 1 : 0; layer < (after ? 3 : 1); layer++) {
      const step = 10, top = [];
      for (let x = inset - step; x <= W + step; x += step) top.push([x, duneY(layer, x, t, base)]);
      const minY = Math.min(...top.map(p => p[1]));
      const g = ctx.createLinearGradient(0, minY, 0, H);
      g.addColorStop(0, rgba(mix(sands[layer], FOAM, 0.35), 1)); g.addColorStop(0.25, rgba(sands[layer], 1)); g.addColorStop(1, rgba(mix(sands[layer], [150, 100, 60], 0.35), 1));
      ctx.globalCompositeOperation = "source-over"; ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(inset, H); top.forEach(([x, y]) => ctx.lineTo(x, y)); ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
      // sun-lit lip and the shadowed lee of each crest
      ctx.strokeStyle = rgba(FOAM, 0.7); ctx.lineWidth = 1.5; ctx.beginPath(); top.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
      // wind ripples follow the crest down the slope
      ctx.strokeStyle = rgba([150, 104, 62], 0.22); ctx.lineWidth = 1;
      for (let k = 1; k <= 7; k++) {
        ctx.beginPath();
        top.forEach(([x, y], i) => { const yy = y + k * k * 3.2 + 4 + Math.sin(x * 0.03 + k * 1.3 + layer) * (1 + k * 0.4); i ? ctx.lineTo(x, yy) : ctx.moveTo(x, yy); });
        ctx.stroke();
      }
    }
    // sand blown off the crests
    if (after && !reduced) {
      if (Math.random() < 0.5) grains.push({ x: inset + Math.random() * (W - inset), y: 0, layer: 1 + (Math.random() * 2 | 0), v: 1 + Math.random() * 2.5, life: 1 });
      ctx.fillStyle = "rgba(240,214,170,0.8)";
      for (let k = grains.length - 1; k >= 0; k--) {
        const gr = grains[k]; gr.x -= gr.v; gr.life -= 0.012;
        const y = duneY(gr.layer, gr.x, t, base) - 3 - Math.sin(gr.life * 6) * 6;
        ctx.fillRect(gr.x, y, 1.6, 1.6);
        if (gr.life <= 0 || gr.x < inset) grains.splice(k, 1);
      }
    }
  }
  const grains = [];

  // Branches are inked in batches keyed by stream, depth band and thickness band.
  // Far branches fade toward the sky colour (aerial perspective); thick near ones get a foam highlight.
  function drawTree() {
    const batches = new Map();
    for (const g of segs) {
      const pr = g.pts.map(p => project(p[0], p[1], p[2]));
      if (pr.some(q => !q)) continue;
      const d = depthOf(pr[2].z), band = Math.min(3, (d * 4) | 0), thick = g.width * pr[2].s;
      const tb = thick > 3 ? 2 : thick > 1.1 ? 1 : 0;
      const key = `${g.stream || "-"}|${band}|${tb}|${g.root ? 1 : 0}`;
      let b = batches.get(key);
      if (!b) batches.set(key, (b = { stream: g.stream, band, tb, root: g.root, w: 0, n: 0, polys: [] }));
      b.polys.push(pr); b.w += thick; b.n++;
    }
    ctx.globalCompositeOperation = "source-over"; ctx.lineCap = "round"; ctx.lineJoin = "round";
    for (const b of batches.values()) {
      const base = b.root ? [120, 84, 52] : b.stream ? ink(STREAM[b.stream].color) : INDIGO;
      const fade = 0.25 + 0.75 * ((b.band + 0.5) / 4), col = mix(SKY, base, 0.5 + 0.5 * fade), w = b.w / b.n;
      // a foam outline under the ink keeps every branch legible over sky, sea and sand
      const passes = b.root ? [[Math.max(0.6, w), 0.4]] : [[Math.max(0.6, w * 1.2) + 2.2, 0.55 * fade, FOAM], [Math.max(0.7, w * 1.2), 0.95]];
      if (b.tb === 2 && !b.root) passes.push([Math.max(0.5, w * 0.22), 0.55, FOAM]);
      for (const [lw, a, c] of passes) {
        ctx.strokeStyle = rgba(c || col, a); ctx.lineWidth = lw; ctx.beginPath();
        for (const pr of b.polys) { ctx.moveTo(pr[0].x, pr[0].y); for (let i = 1; i < pr.length; i++) ctx.lineTo(pr[i].x, pr[i].y); }
        ctx.stroke();
      }
    }
  }

  function drawRibbons(t) {
    ctx.globalCompositeOperation = "source-over";
    for (const r of ribbons) {
      const pr = r.pts.map(p => project(...p)); if (pr.some(q => !q)) continue;
      const d = depthOf(pr[pr.length >> 1].z), fade = 0.3 + 0.7 * d, col = mix(SKY, r.col, fade);
      ctx.strokeStyle = rgba(col, 0.45); ctx.lineWidth = 1.2; ctx.beginPath();
      pr.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.stroke();
      // the fast running head, a brush stroke that thins behind it
      const L = pr.length, head = ((t / 1000) * r.speed + r.phase) % 1 * (L - 1), len = 14;
      for (let k = 0; k < len; k++) {
        const i0 = Math.floor(head) - k; if (i0 < 1) break;
        ctx.strokeStyle = rgba(col, (1 - k / len) * 0.95); ctx.lineWidth = (3 - k * 0.18) * Math.max(0.6, pr[i0].s * 1.4);
        ctx.beginPath(); ctx.moveTo(pr[i0 - 1].x, pr[i0 - 1].y); ctx.lineTo(pr[i0].x, pr[i0].y); ctx.stroke();
      }
      const hq = pr[Math.min(L - 1, Math.floor(head))];
      glowDot(hq.x, hq.y, 2.4 * fade + 1, r.col, fade);
      const end = pr[L - 1];
      if (d > 0.35) {
        ctx.font = "600 11px 'Segoe UI Variable Text', 'Segoe UI', Inter, sans-serif"; ctx.fillStyle = rgba(col, 0.95);
        ctx.fillText(`${r.symbol} ${r.change >= 0 ? "+" : ""}${r.change.toFixed(2)}%`, end.x + 8, end.y + 4);
      }
    }
  }

  // a bead of ink with a foam halo, so it reads on sky, sea and sand alike
  function glowDot(x, y, r, col, a) {
    ctx.globalCompositeOperation = "source-over";
    const g = ctx.createRadialGradient(x, y, 0, x, y, r * 3.2);
    g.addColorStop(0, rgba(FOAM, 0.9 * a)); g.addColorStop(1, rgba(FOAM, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r * 3.2, 0, 6.283); ctx.fill();
    ctx.fillStyle = rgba(col, a); ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill();
  }

  function drawTips(t) {
    for (const tip of tips) {
      const q = project(...tip.p); tip.q = q; if (!q) continue;
      const d = depthOf(q.z), it = tip.item;
      if (!it) { ctx.fillStyle = rgba(mix(SKY, ink(STREAM[tip.stream].color), 0.3 + 0.6 * d), 0.9); ctx.fillRect(q.x - 0.8, q.y - 0.8, 1.6, 1.6); continue; }
      let col = ink(STREAM[tip.stream].color);
      if (typeof it.change === "number") col = it.change >= 0 ? GAIN : LOSS;
      const tw = 0.75 + 0.25 * Math.sin(t / 500 + tip.p[0]);
      const r = (1.4 + Math.min(2.8, (it.weight || 1) * 0.25)) * (0.55 + d * 0.8) * (hover === tip ? 1.8 : 1);
      glowDot(q.x, q.y, r, col, (0.35 + 0.65 * d) * tw);
    }
  }

  function drawLabels() {
    ctx.globalCompositeOperation = "source-over";
    ctx.font = "500 13px 'Segoe UI Variable Text', 'Segoe UI', Inter, sans-serif"; ctx.textAlign = "center"; ctx.shadowColor = "rgba(255,246,230,.95)"; ctx.shadowBlur = 6;
    mains.forEach(g => {
      const p = g.p, q = project(p[0] * 1.25, p[1] + 40, p[2] * 1.25); if (!q) return;
      const d = depthOf(q.z); if (d < 0.3) return;
      ctx.fillStyle = rgba(mix(SKY, ink(STREAM[g.stream].color), 0.35 + 0.65 * d), 1);
      ctx.fillText(STREAM[g.stream].label, q.x, q.y);
    });
    ctx.textAlign = "start"; ctx.shadowBlur = 0;
  }

  function drawComets(dt) {
    ctx.globalCompositeOperation = "source-over";
    for (let k = comets.length - 1; k >= 0; k--) {
      const c = comets[k]; c.t += dt / 1000 / c.dur;
      const e = 1 - Math.pow(1 - Math.min(c.t, 1), 3), tp = c.tip.p;
      const p = [c.from[0] + (tp[0] - c.from[0]) * e, c.from[1] + (tp[1] - c.from[1]) * e, c.from[2] + (tp[2] - c.from[2]) * e];
      const q = project(...p);
      if (q) c.trail.push(q); if (c.trail.length > 16) c.trail.shift();
      for (let i = 1; i < c.trail.length; i++) {
        const f = i / c.trail.length;
        ctx.strokeStyle = rgba(ink(c.col), f * 0.8); ctx.lineWidth = f * 2.6;
        ctx.beginPath(); ctx.moveTo(c.trail[i - 1].x, c.trail[i - 1].y); ctx.lineTo(c.trail[i].x, c.trail[i].y); ctx.stroke();
      }
      if (q) glowDot(q.x, q.y, 2.4, ink(c.col), 0.95);
      if (c.t >= 1) {
        comets.splice(k, 1);
        const tq = project(...tp); if (tq) sparks.push({ x: tq.x, y: tq.y, r: 0, col: c.col });
        pulses.push(makePulse(c.tip, c.item, c.col, { ...c.opts, speed: (c.opts.speed || 1.6) * (reduced ? 0.5 : 1) }));
      }
    }
  }
  const sparks = [];

  function drawPulses(dt) {
    ctx.globalCompositeOperation = "source-over";
    const step = dt / 16.7;
    for (let k = pulses.length - 1; k >= 0; k--) {
      const p = pulses[k]; p.i += p.speed * step;
      const idx = Math.min(p.path.length - 1, p.i | 0), q = project(...p.path[idx]);
      if (q) { p.trail.push(q); if (p.trail.length > 10) p.trail.shift(); }
      for (let i = 1; i < p.trail.length; i++) {
        const f = i / p.trail.length; ctx.strokeStyle = rgba(LOSS, f * 0.7); ctx.lineWidth = f * p.size * 1.2;
        ctx.beginPath(); ctx.moveTo(p.trail[i - 1].x, p.trail[i - 1].y); ctx.lineTo(p.trail[i].x, p.trail[i].y); ctx.stroke();
      }
      if (q) glowDot(q.x, q.y, p.size * 0.8, LOSS, 0.95); // seal-red beads of news running down the ink
      if (idx >= p.path.length - 1) { pulses.splice(k, 1); bloom = 1; waves.push({ r: 0, col: p.col }); onArrive(p); }
    }
    for (let k = sparks.length - 1; k >= 0; k--) {
      const s = sparks[k]; s.r += 2.2 * step;
      ctx.strokeStyle = rgba(ink(s.col), Math.max(0, 0.8 - s.r / 30)); ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.283); ctx.stroke();
      if (s.r > 24) sparks.splice(k, 1);
    }
    // shockwaves rolling out across the plain when something lands
    for (let k = waves.length - 1; k >= 0; k--) {
      const w = waves[k]; w.r += 14 * step;
      const a = Math.max(0, 0.45 * (1 - w.r / 900)); if (!a) { waves.splice(k, 1); continue; }
      ctx.strokeStyle = rgba([150, 104, 62], a * 0.8); ctx.lineWidth = 1.5; ctx.beginPath();
      for (let i = 0; i <= 72; i++) { const an = (i / 72) * Math.PI * 2, q = project(Math.cos(an) * w.r, 0, Math.sin(an) * w.r); if (!q) continue; i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }
      ctx.stroke();
    }
    bloom *= 0.95;
    const base = project(0, 0, 0);
    if (base) {
      const b = ctx.createRadialGradient(base.x, base.y, 0, base.x, base.y, 130 + bloom * 90);
      b.addColorStop(0, `rgba(255,236,200,${0.03 + bloom * 0.3})`); b.addColorStop(1, "rgba(255,236,200,0)");
      ctx.fillStyle = b; ctx.beginPath(); ctx.arc(base.x, base.y, 240, 0, 6.283); ctx.fill();
    }
  }

  // gulls cross the sky now and then: two ink strokes that flap
  function drawMeteors(dt) {
    if (!reduced && Math.random() < (focus ? 0.006 : 0.002))
      meteors.push({ x: W + 20, y: H * (0.12 + Math.random() * 0.3), vx: -(0.8 + Math.random() * 1.2), vy: (Math.random() - 0.5) * 0.3, life: 1, ph: Math.random() * 6, sz: 4 + Math.random() * 5 });
    ctx.globalCompositeOperation = "source-over"; ctx.strokeStyle = rgba(INDIGO, 0.75); ctx.lineWidth = 1.4;
    for (let k = meteors.length - 1; k >= 0; k--) {
      const m = meteors[k], s = dt / 16.7; m.x += m.vx * s; m.y += m.vy * s; m.ph += 0.18 * s;
      const flap = Math.sin(m.ph) * m.sz * 0.6;
      ctx.beginPath(); ctx.moveTo(m.x - m.sz, m.y - flap); ctx.quadraticCurveTo(m.x - m.sz * 0.4, m.y - m.sz * 0.2, m.x, m.y); ctx.quadraticCurveTo(m.x + m.sz * 0.4, m.y - m.sz * 0.2, m.x + m.sz, m.y - flap); ctx.stroke();
      if (m.x < inset - 20) meteors.splice(k, 1);
    }
  }

  function drawTooltip() {
    const tip = hover, it = tip && tip.item; if (!it || !tip.q || !focus) return;
    const lines = [it.title || "", it.sub || ""].filter(Boolean).map(s => String(s).slice(0, 72));
    ctx.globalCompositeOperation = "source-over";
    ctx.font = "600 13px 'Segoe UI Variable Text', 'Segoe UI', Inter, sans-serif";
    const w = Math.max(...lines.map(l => ctx.measureText(l).width)) + 26, h = 20 + lines.length * 18;
    let x = tip.q.x + 16, y = tip.q.y - h - 10; if (x + w > W - 8) x = tip.q.x - w - 16; if (y < 70) y = tip.q.y + 16;
    ctx.fillStyle = "rgba(251,245,233,0.97)"; ctx.strokeStyle = rgba(INDIGO, 0.25);
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 4); ctx.fill(); ctx.stroke();
    ctx.fillStyle = rgba(LOSS, 1); ctx.fillRect(x, y, 3, h);
    lines.forEach((l, i) => { ctx.fillStyle = i ? "rgba(70,84,118,0.95)" : "#18284f"; ctx.font = i ? "12px 'Segoe UI Variable Text', 'Segoe UI', Inter, sans-serif" : "600 13px 'Segoe UI Variable Text', 'Segoe UI', Inter, sans-serif"; ctx.fillText(l, x + 13, y + 24 + i * 18); });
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
    drawSea(now);
    drawDunes(now, false); // the crest the tree grows from
    drawTree();
    drawRibbons(now);
    drawTips(now);
    drawLabels();
    drawComets(dt);
    drawPulses(dt);
    drawDunes(now, true);  // nearer dunes pass in front of the roots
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
