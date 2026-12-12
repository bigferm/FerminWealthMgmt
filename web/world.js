// The Body: your finances as a figure drawn the way Obsidian's 3D graph draws a vault. A few
// hundred small nodes, sized by how many links they have, joined by hairline spindles into the
// shape of a standing body, floating in violet-black space. In its chest beats a heart made of
// spindles: fibres that bow out from one pole to the other, the way a cell's spindle does.
// Every region is a stream of your financial life (the head thinks: research; the chest holds
// the money moves, next to the heart; arms, legs and gut carry the rest). New information
// arrives as comets that strike a node and run along the spindles into the heart, which answers
// with a harder beat; every beat sends a wave of light back out through the whole body.
// Canvas 2D with a small perspective projector; additive blending means no depth sorting.
const World = (() => {
  // Obsidian's graph colours from the second brain: purple, cyan, orange, teal, violet, pink, gold
  const STREAMS = [
    { key: "moves", label: "Money moves", color: [255, 214, 140] },
    { key: "portfolio", label: "Portfolio", color: [167, 139, 250] },
    { key: "markets", label: "Markets", color: [103, 232, 249] },
    { key: "research", label: "Research", color: [196, 181, 253] },
    { key: "news", label: "Newswire", color: [253, 186, 116] },
    { key: "hustle", label: "Side income", color: [94, 234, 212] },
    { key: "cash", label: "Cash flow", color: [249, 168, 212] },
  ];
  const STREAM = Object.fromEntries(STREAMS.map(s => [s.key, s]));
  const LINK = [176, 168, 230], NODE = [214, 208, 255], HEART = [255, 84, 120], HEART_HOT = [255, 214, 226];
  const GAIN = [134, 240, 190], LOSS = [255, 134, 150];

  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let bg, fx, bctx, ctx, W = 0, H = 0, dpr = 1, inset = 0;
  let nodes = [], links = [], tips = [], mains = [], fibres = [], vessels = [], heartNode = null;
  let stars = [], dust = [], comets = [], pulses = [], waves = [], ribbons = [], motes = [], sparks = [];
  let focus = false, hover = null, bloom = 0, last = performance.now(), frame = 0;
  let yaw = 0, yawVel = reduced ? 0 : 0.06, pitch = 0, drag = null, mouse = { x: 0, y: 0 };
  let onPick = () => {}, onArrive = () => {}, onParallax = () => {};
  let hiStream = null, par = { x: 0, y: 0 }, dirty = true, flash = {};
  // the heartbeat: a lub and a dub, about 62 a minute; something arriving makes the next one strong
  let beatAt = 0, beatStrength = 1, beatEvery = 970;
  const HEART_AT = [-20, 478, -26];

  const CAM = { dist: 1150, height: 380, f: 1, cx: 0, cy: 0 };
  let cosY = 1, sinY = 0;
  // Each chapter has its own camera shot: on Now the body stands close, right of the title card;
  // elsewhere it is a distant figure at the edge of the frame, seen from that chapter's side.
  const far = (yaw, dist = 2700) => ({ dist, height: 400, yaw, shift: 0.38 });
  const SHOTS = {
    nexus: { dist: 1000, height: 370, yaw: 0, shift: 0.17 },
    moves: { dist: 2500, height: 470, yaw: 0.15, shift: 0.38 },   // Moves looks at the heart
    overview: far(0.55), portfolio: far(-0.7), forecast: far(-0.25, 3200), markets: far(1.4), screener: far(2.1),
    news: far(-1.3, 3000), research: far(0.9, 2500), cashflow: far(-2.0), settings: far(2.8),
  };
  const shot = { ...SHOTS.nexus, dist: 3800, height: 1500, yaw: -0.9 }; // the opening: we descend from far out
  let aim = SHOTS.nexus, zoom = 1, moving = true;

  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  function project(x, y, z) {
    const rx = x * cosY - z * sinY, rz = x * sinY + z * cosY + CAM.dist;
    if (rz < 40) return null;
    const s = CAM.f / rz;
    return { x: CAM.cx + rx * s, y: CAM.cy - (y - CAM.height) * s + pitch * 60, s, z: rz };
  }
  const depthOf = z => Math.max(0, Math.min(1, (CAM.dist + 380 - z) / 760)); // 1 = nearest

  function init(bgCanvas, fxCanvas, h = {}) {
    bg = bgCanvas; fx = fxCanvas; bctx = bg.getContext("2d"); ctx = fx.getContext("2d");
    onPick = h.onPick || onPick; onArrive = h.onArrive || onArrive; onParallax = h.onParallax || onParallax; inset = h.inset || 0;
    addEventListener("pointermove", e => { mouse = { x: e.clientX, y: e.clientY }; dirty = true; }, { passive: true });
    addEventListener("resize", resize);
    fx.addEventListener("pointerdown", e => { drag = { x: e.clientX, yaw, moved: 0 }; fx.setPointerCapture(e.pointerId); });
    fx.addEventListener("pointermove", e => {
      if (drag) { const dx = e.clientX - drag.x; drag.moved = Math.max(drag.moved, Math.abs(dx)); yaw = drag.yaw - dx * 0.006; }
      const h0 = hover; hover = pickTip(e.clientX, e.clientY); if (h0 !== hover) dirty = true;
      fx.style.cursor = drag && drag.moved > 4 ? "grabbing" : hover && hover.item ? "pointer" : "grab";
    });
    fx.addEventListener("pointerup", () => {
      const click = drag && drag.moved < 5; drag = null;
      if (click && hover && hover.item) onPick(hover.item);
    });
    fx.addEventListener("pointerleave", () => { hover = null; });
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
    CAM.cy = H * 0.52; placeCamera();
    space = null; paintSpace();
    if (!nodes.length) grow();
    dirty = true;
  }

  // ---------- space: violet-black, a slow nebula, painted once per window size ----------
  let space = null;
  const hash = (x, y) => { let h = (x * 374761393 + y * 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967295; };
  function vnoise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  const fbm = (x, y) => { let s = 0, a = 0.5, f = 1; for (let i = 0; i < 5; i++) { s += a * vnoise(x * f, y * f); f *= 2.03; a *= 0.5; } return s; };

  function paintSpace() {
    if (!space) {
      // the nebula at a quarter of the resolution, then laid on soft: clouds should never look sharp
      const S = 4, sw = Math.ceil(W * 1.3 / S), sh = Math.ceil(H / S);
      const small = document.createElement("canvas"); small.width = sw; small.height = sh;
      const sc = small.getContext("2d"), img = sc.createImageData(sw, sh), d = img.data;
      for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
        const n = fbm(x * 0.012 + 3, y * 0.016), m = fbm(x * 0.03 + 11, y * 0.03 + 5);
        const cloud = Math.max(0, n - 0.42) * 2.2, wisp = Math.max(0, m - 0.55) * 1.6;
        const i = (y * sw + x) * 4;
        d[i] = 7 + cloud * 70 + wisp * 30; d[i + 1] = 7 + cloud * 34 + wisp * 50; d[i + 2] = 14 + cloud * 120 + wisp * 70; d[i + 3] = 255;
      }
      sc.putImageData(img, 0, 0);
      space = document.createElement("canvas"); space.width = Math.ceil(W * 1.3 * dpr); space.height = Math.ceil(H * dpr);
      const c = space.getContext("2d"); c.imageSmoothingQuality = "high"; c.filter = "blur(6px)";
      c.drawImage(small, 0, 0, space.width, space.height);
    }
    const slide = (W * 0.3) * (0.5 - (shot.shift - 0.17) * 1.2);
    bctx.globalCompositeOperation = "source-over";
    bctx.drawImage(space, -Math.max(0, Math.min(W * 0.3, slide)), 0, W * 1.3, H);
    // a violet halo behind the figure, warmer where the heart is
    const c = project(0, 420, 0) || { x: CAM.cx, y: CAM.cy, s: 0.5 }, R = Math.max(W, H) * 0.55;
    bctx.globalCompositeOperation = "lighter";
    const halo = bctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, R);
    halo.addColorStop(0, "rgba(130,96,250,0.16)"); halo.addColorStop(0.4, "rgba(80,60,190,0.06)"); halo.addColorStop(1, "rgba(30,20,90,0)");
    bctx.fillStyle = halo; bctx.fillRect(0, 0, W, H);
    // the words on the left get a darker field
    bctx.globalCompositeOperation = "source-over";
    const left = bctx.createLinearGradient(inset, 0, inset + (W - inset) * 0.55, 0);
    left.addColorStop(0, "rgba(5,5,12,0.65)"); left.addColorStop(1, "rgba(5,5,12,0)");
    bctx.fillStyle = left; bctx.fillRect(inset, 0, (W - inset) * 0.55, H);
  }

  // ---------- grow the body ----------
  // The figure is a set of capsules (two ends, two radii) standing about 700 units tall, facing
  // the camera. Nodes are scattered through each capsule's outer shell; each is linked to its
  // nearest neighbours, which reads as a graph that happens to have the shape of a body.
  const PARTS = [
    // [stream, from, to, r0, r1, nodes]
    ["research", [0, 612, -4], [0, 668, 0], 50, 46, 70],                 // head
    ["research", [0, 560, 0], [0, 600, 0], 22, 24, 10],                  // neck
    ["moves", [0, 410, 0], [0, 528, 0], 92, 104, 120],                  // chest, around the heart
    ["news", [0, 300, 0], [0, 405, 0], 70, 90, 70],                     // gut, narrowing to the waist
    ["news", [0, 248, 0], [0, 298, 0], 92, 80, 40],                     // hips
    ["portfolio", [-118, 532, 0], [-168, 400, -10], 30, 24, 40],        // right upper arm (its own right)
    ["portfolio", [-168, 400, -10], [-196, 282, -34], 23, 17, 32],      // right forearm
    ["portfolio", [-196, 282, -34], [-204, 214, -44], 17, 13, 20],      // right hand
    ["markets", [118, 532, 0], [168, 400, -10], 30, 24, 40],
    ["markets", [168, 400, -10], [196, 282, -34], 23, 17, 32],
    ["markets", [196, 282, -34], [204, 214, -44], 17, 13, 20],
    ["cash", [-52, 250, 0], [-62, 140, -8], 42, 30, 48],               // right thigh
    ["cash", [-62, 140, -8], [-70, 26, 4], 28, 19, 36],                // right shin
    ["cash", [-70, 26, 4], [-74, 6, -46], 18, 14, 14],                  // right foot
    ["hustle", [52, 250, 0], [62, 140, -8], 42, 30, 48],
    ["hustle", [62, 140, -8], [70, 26, 4], 28, 19, 36],
    ["hustle", [70, 26, 4], [74, 6, -46], 18, 14, 14],
  ];

  function grow() {
    seed = 1987; nodes = []; links = []; tips = []; mains = []; fibres = []; vessels = [];
    // the shoulders: a yoke across the top of the chest so the arms hang from something
    const parts = [...PARTS, ["moves", [-118, 532, 0], [118, 532, 0], 30, 30, 34]];
    for (const [stream, a, b, r0, r1, n] of parts) {
      const axis = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...axis), u = axis.map(v => v / L);
      // two directions across the axis
      const ref = Math.abs(u[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      let v = [u[1] * ref[2] - u[2] * ref[1], u[2] * ref[0] - u[0] * ref[2], u[0] * ref[1] - u[1] * ref[0]];
      const lv = Math.hypot(...v); v = v.map(x => x / lv);
      const w = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      for (let k = 0; k < n; k++) {
        const t = rnd(), th = rnd() * Math.PI * 2, r = (r0 + (r1 - r0) * t) * (0.72 + 0.28 * Math.sqrt(rnd()));
        // the torso is deeper than it is wide only a little: flatten front to back
        const flat = stream === "moves" || stream === "news" ? 0.6 : 1;
        const p = [0, 1, 2].map(i => a[i] + axis[i] * t + (v[i] * Math.cos(th) + w[i] * Math.sin(th) * (i === 2 ? flat : 1)) * r);
        nodes.push({ p, stream, links: 0, parent: null, d: Infinity });
      }
    }
    // the head is round: pull its nodes onto a sphere
    nodes.filter(n => n.p[1] > 605).forEach(n => { const c = [0, 640, 0], d = dist3(n.p, c), r = 52 * (0.8 + 0.2 * rnd()); n.p = n.p.map((x, i) => c[i] + (x - c[i]) / d * r); });
    heartNode = { p: HEART_AT.slice(), stream: "moves", links: 0, parent: null, d: 0, heart: true };
    nodes.push(heartNode);

    // links: each node to its three nearest, never across a long gap
    const N = nodes.length, seen = new Set();
    const addLink = (i, j) => {
      const key = i < j ? i * N + j : j * N + i; if (seen.has(key) || i === j) return;
      seen.add(key); links.push({ a: nodes[i], b: nodes[j], len: dist3(nodes[i].p, nodes[j].p) }); nodes[i].links++; nodes[j].links++;
    };
    for (let i = 0; i < N; i++) {
      const near = [];
      for (let j = 0; j < N; j++) if (j !== i) near.push([dist3(nodes[i].p, nodes[j].p), j]);
      near.sort((x, y) => x[0] - y[0]);
      const k = nodes[i].heart ? 9 : 3;
      for (let q = 0; q < k && near[q][0] < (nodes[i].heart ? 120 : 80); q++) addLink(i, near[q][1]);
    }
    // join any island to the body at its closest point, so every node has a way to the heart
    const comp = () => {
      const id = new Array(N).fill(-1), adj = nodes.map(() => []);
      links.forEach(l => { const a = nodes.indexOf(l.a), b = nodes.indexOf(l.b); adj[a].push(b); adj[b].push(a); });
      let c = 0;
      for (let i = 0; i < N; i++) if (id[i] < 0) { const st = [i]; id[i] = c; while (st.length) { const x = st.pop(); for (const y of adj[x]) if (id[y] < 0) { id[y] = c; st.push(y); } } c++; }
      return { id, c };
    };
    for (let guard = 0; guard < 40; guard++) {
      const { id, c } = comp(); if (c === 1) break;
      const home = id[N - 1];
      let best = null;
      for (let i = 0; i < N; i++) if (id[i] !== home) for (let j = 0; j < N; j++) if (id[j] === home) {
        const d = dist3(nodes[i].p, nodes[j].p); if (!best || d < best[0]) best = [d, i, j];
      }
      addLink(best[1], best[2]);
    }
    // shortest way from every node to the heart, along the links
    const adj = new Map(nodes.map(n => [n, []]));
    links.forEach(l => { adj.get(l.a).push([l.b, l.len]); adj.get(l.b).push([l.a, l.len]); });
    const open = [heartNode];
    while (open.length) {
      let bi = 0; for (let i = 1; i < open.length; i++) if (open[i].d < open[bi].d) bi = i;
      const n = open.splice(bi, 1)[0];
      for (const [m, len] of adj.get(n)) if (n.d + len < m.d) { if (m.d === Infinity) open.push(m); m.d = n.d + len; m.parent = n; }
    }
    links.forEach(l => (l.mid = (l.a.d + l.b.d) / 2));

    // the lights: in each region, the nodes farthest from the heart (fingertips, toes, the crown)
    for (const s of STREAMS) {
      const own = nodes.filter(n => n.stream === s.key && !n.heart).sort((a, b) => b.d - a.d);
      const pick = own.filter((_, i) => i % 2 === 0).slice(0, s.key === "moves" ? 16 : 14);
      pick.forEach(n => { n.tip = true; tips.push(n); });
      const c = [0, 0, 0]; own.forEach(n => { c[0] += n.p[0]; c[1] += n.p[1]; c[2] += n.p[2]; });
      mains.push({ stream: s.key, p: c.map(v => v / own.length) });
      // a vessel: the path from the farthest light of each region back to the heart, drawn a little warmer
      vessels.push({ stream: s.key, path: pathToTrunk(own[0]) });
    }

    // the heart: spindle fibres from the top pole to the apex, each a heart outline turned about the
    // long axis, so together they bow out into two lobes and meet at both ends
    const K = 30;
    for (let k = 0; k < K; k++) {
      const phi = (k / K) * Math.PI, pts = [];
      for (let i = 0; i <= 48; i++) {
        const t = (i / 48) * Math.PI;     // one side of the outline, top cusp to apex
        const x = 16 * Math.sin(t) ** 3, y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
        const tw = phi + (i / 48) * 0.5;  // a slight twist, as heart muscle has
        pts.push([x * Math.cos(tw) * 2.7, (y + 4) * 2.7, x * Math.sin(tw) * 1.8]);
      }
      fibres.push({ pts, w: 0.6 + rnd() * 0.9, a: 0.5 + rnd() * 0.5, ph: rnd() * 6.28 });
    }
  }

  function pathToTrunk(node) {
    const out = [];
    for (let n = node; n; n = n.parent) out.push(n.p);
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
    dirty = true;
  }

  function buildRibbons(list) {
    ribbons = list.slice(0, 7).map((r, i) => {
      const closes = r.points, lo = Math.min(...closes), hi = Math.max(...closes), span = hi - lo || 1;
      const radius = 520 + (i % 3) * 70, a0 = i * 0.9 + 0.4, arc = 1.9 + (i % 2) * 0.5, base = 160 + i * 70;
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
    const a = Math.random() * Math.PI * 2, r = 1800 + Math.random() * 900;
    comets.push({ from: [Math.cos(a) * r, 600 + Math.random() * 900, Math.sin(a) * r], tip, item, col, t: 0,
      dur: reduced ? 1.6 : 0.55 + Math.random() * 0.35, trail: [], opts });
  }

  function makePulse(tip, item, col, opts) {
    return { path: pathToTrunk(tip), u: 0, speed: opts.speed || 1.1 + Math.random() * 0.6, col, size: opts.size || 2.4,
      item: item || tip.item, stream: tip.stream, trail: [] };
  }

  // ---------- the heartbeat ----------
  // lub at 0, dub 180 ms later, quiet until the next; returns how far the heart is swollen (0 to ~1)
  function beat(now) {
    if (reduced) return 0.3;
    if (now - beatAt > beatEvery) { beatAt = now; beatStrength = Math.max(1, beatStrength * 0.6); }
    const t = now - beatAt, lub = Math.exp(-(((t - 40) / 55) ** 2)), dub = Math.exp(-(((t - 230) / 60) ** 2)) * 0.6;
    return (lub + dub) * beatStrength;
  }
  const strongBeat = () => { beatAt = performance.now() - beatEvery; beatStrength = 1.9; };
  // how far the beat's wave has travelled out from the heart, in body units
  const waveFront = now => (now - beatAt) * 0.9;

  // ---------- drawing ----------
  function drawStars(t) {
    if (!stars.length) {
      seed = 99;
      stars = Array.from({ length: 1500 }, () => {
        const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2, r = 9000, rr = Math.sqrt(1 - u * u) * r;
        const tone = rnd(), col = tone < 0.1 ? "255,226,236" : tone < 0.35 ? "200,186,255" : "226,224,255";
        return { p: [Math.cos(th) * rr, u * r + 400, Math.sin(th) * rr], m: rnd() ** 4 * 1.8 + 0.3, ph: rnd() * 6.28, col };
      });
      // a thin galaxy of dust turning around the figure's feet
      dust = Array.from({ length: 520 }, () => {
        const a = rnd() * Math.PI * 2, r = 240 + rnd() ** 0.7 * 620, arm = Math.sin(a * 2 + r * 0.008);
        return { a, r, y: (rnd() - 0.5) * 26 * (1 - r / 900) + 4, b: 0.25 + 0.75 * Math.max(0, arm) * rnd() };
      });
    }
    for (const s of stars) {
      const q = project(...s.p); if (!q) continue;
      const a = 0.45 + 0.55 * Math.abs(Math.sin(s.ph + t * 0.0006));
      ctx.fillStyle = `rgba(${s.col},${a * 0.8})`; ctx.fillRect(q.x, q.y, s.m, s.m);
    }
    ctx.globalCompositeOperation = "lighter";
    const spin = t * 0.00002;
    for (const d of dust) {
      const q = project(Math.cos(d.a + spin) * d.r, d.y, Math.sin(d.a + spin) * d.r); if (!q) continue;
      ctx.fillStyle = rgba(LINK, d.b * (0.12 + 0.3 * depthOf(q.z))); ctx.fillRect(q.x, q.y, 1.2, 1.2);
    }
  }

  // The links: hairlines in three depth bands, brightened where the beat's wave is passing.
  function drawLinks(now) {
    const front = waveFront(now), strength = Math.min(1.5, beatStrength), buckets = new Map();
    for (const l of links) {
      const a = l.a.q, b = l.b.q; if (!a || !b) continue;
      const d = depthOf((a.z + b.z) / 2), band = Math.min(2, (d * 3) | 0);
      const wv = reduced ? 0 : Math.exp(-(((l.mid - front) / 70) ** 2)) * Math.max(0, 1 - front / 900) * strength;
      const lit = Math.min(3, Math.round(wv * 3));
      const st = hiStream && (l.a.stream === hiStream || flash[l.a.stream] > 0.05) ? l.a.stream : "";
      const key = `${band}|${lit}|${st}`;
      let g = buckets.get(key); if (!g) buckets.set(key, (g = { band, lit, st, segs: [] }));
      g.segs.push(a, b);
    }
    ctx.globalCompositeOperation = "lighter"; ctx.lineCap = "round";
    for (const g of buckets.values()) {
      const base = (focus ? 0.16 : 0.1) + g.band * (focus ? 0.11 : 0.05), boost = g.lit * 0.18;
      const col = g.st ? mix(LINK, STREAM[g.st].color, 0.6) : g.lit ? mix(LINK, HEART_HOT, g.lit / 4) : LINK;
      ctx.strokeStyle = rgba(col, Math.min(1, base + boost + (g.st ? 0.15 + (flash[g.st] || 0) * 0.4 : 0)));
      ctx.lineWidth = 0.6 + g.band * 0.25 + g.lit * 0.25;
      ctx.beginPath();
      for (let i = 0; i < g.segs.length; i += 2) { ctx.moveTo(g.segs[i].x, g.segs[i].y); ctx.lineTo(g.segs[i + 1].x, g.segs[i + 1].y); }
      ctx.stroke();
    }
  }

  // Nodes as small round dots, larger the more links they hold, as in the graph view.
  function drawNodes() {
    ctx.globalCompositeOperation = "lighter";
    const byCol = new Map();
    for (const n of nodes) {
      if (n.heart || n.tip && n.item) continue;
      const q = n.q; if (!q) continue;
      const d = depthOf(q.z), r = (0.6 + Math.min(4, n.links) * 0.28) * (0.5 + d * 0.9) * Math.max(0.55, q.s * 1.3);
      const key = n.stream === hiStream ? n.stream : "";
      let g = byCol.get(key); if (!g) byCol.set(key, (g = []));
      g.push([q.x, q.y, r, d]);
    }
    for (const [key, list] of byCol) {
      const col = key ? STREAM[key].color : NODE;
      for (const band of [0, 1, 2]) {
        ctx.fillStyle = rgba(col, [0.22, 0.45, 0.8][band] * (focus ? 1 : 0.6));
        ctx.beginPath();
        for (const [x, y, r, d] of list) if (Math.min(2, (d * 3) | 0) === band) { ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, 6.283); }
        ctx.fill();
      }
    }
  }

  // The vessels: each region's main way to the heart, a warm thread that swells with the beat.
  function drawVessels(swell) {
    ctx.globalCompositeOperation = "lighter"; ctx.lineJoin = "round"; ctx.lineCap = "round";
    for (const v of vessels) {
      const pr = v.path.map(p => project(...p)); if (pr.some(q => !q)) continue;
      const col = mix(HEART, STREAM[v.stream].color, 0.45), lift = hiStream === v.stream ? 1.8 : 1;
      for (const [lw, a] of [[4, 0.04], [1.2, 0.2]]) {
        ctx.strokeStyle = rgba(col, Math.min(1, a * (focus ? 1 : 0.5) * (1 + swell * 0.6) * lift)); ctx.lineWidth = lw;
        ctx.beginPath(); pr.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.stroke();
      }
    }
  }

  // The heart: spindle fibres in crimson, white-hot where they cross, swelling on lub and dub.
  function drawHeart(swell, t) {
    const c = project(...HEART_AT); if (!c) return;
    const sc = 1 + swell * 0.13, R = 150 * c.s * (1 + swell * 0.35 + bloom * 0.4);
    ctx.globalCompositeOperation = "lighter";
    const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, R);
    g.addColorStop(0, `rgba(255,130,160,${0.45 + swell * 0.3})`); g.addColorStop(0.35, `rgba(220,60,120,${0.1 + swell * 0.08})`); g.addColorStop(1, "rgba(120,40,160,0)");
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c.x, c.y, R, 0, 6.283); ctx.fill();
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    const turn = reduced ? 0 : t * 0.00025;
    for (const f of fibres) {
      const cs = Math.cos(turn), sn = Math.sin(turn);
      const pr = f.pts.map(p => project(HEART_AT[0] + (p[0] * cs - p[2] * sn) * sc, HEART_AT[1] + p[1] * sc, HEART_AT[2] + (p[0] * sn + p[2] * cs) * sc));
      if (pr.some(q => !q)) continue;
      const shimmer = reduced ? 1 : 0.8 + 0.2 * Math.sin(t * 0.003 + f.ph);
      for (const [k, a, col] of [[3.2, 0.08, HEART], [1, 0.5, HEART], [0.45, 0.9, HEART_HOT]]) {
        ctx.strokeStyle = rgba(col, Math.min(1, a * f.a * shimmer * (0.75 + swell * 0.5) * (focus ? 1 : 0.6)));
        ctx.lineWidth = Math.max(0.4, f.w * k * c.s * 1.6);
        ctx.beginPath(); pr.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.stroke();
      }
    }
  }

  // ---------- data streams: slow motes running from every lit node along the spindles into the heart ----------
  function drawMotes(dt) {
    if (reduced || !tips.length || !focus) return;
    const want = 130;
    while (motes.length < want) {
      const lit = tips.filter(tp => tp.item), pool = lit.length ? lit : tips, tip = pool[(Math.random() * pool.length) | 0];
      motes.push({ path: pathToTrunk(tip), u: Math.random() * 4, v: 0.003 + Math.random() * 0.004, stream: tip.stream });
    }
    ctx.globalCompositeOperation = "lighter";
    for (const m of motes) {
      m.u += m.v * dt;
      if (m.u >= m.path.length - 1) { m.u = 0; continue; }
      const i = m.u | 0, f = m.u - i, a = m.path[i], b = m.path[i + 1];
      const q = project(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f); if (!q) continue;
      const d = depthOf(q.z), col = STREAM[m.stream].color, lift = hiStream === m.stream ? 1.6 : 1;
      ctx.fillStyle = rgba(col, Math.min(1, (0.2 + 0.5 * d) * lift)); const sz = 0.9 + d * 1.2;
      ctx.fillRect(q.x - sz / 2, q.y - sz / 2, sz, sz);
    }
  }

  function drawRibbons(t) {
    ctx.globalCompositeOperation = "lighter";
    for (const r of ribbons) {
      const pr = r.pts.map(p => project(...p)); if (pr.some(q => !q)) continue;
      const d = depthOf(pr[pr.length >> 1].z), fade = 0.25 + 0.75 * d;
      ctx.strokeStyle = rgba(r.col, 0.26 * fade); ctx.lineWidth = 1.1; ctx.beginPath();
      pr.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.stroke();
      const L = pr.length, head = ((t / 1000) * r.speed + r.phase) % 1 * (L - 1), len = 14;
      for (let k = 0; k < len; k++) {
        const i0 = Math.floor(head) - k; if (i0 < 1) break;
        ctx.strokeStyle = rgba(r.col, (1 - k / len) * 0.85 * fade); ctx.lineWidth = (2.4 - k * 0.14) * Math.max(0.6, pr[i0].s * 1.4);
        ctx.beginPath(); ctx.moveTo(pr[i0 - 1].x, pr[i0 - 1].y); ctx.lineTo(pr[i0].x, pr[i0].y); ctx.stroke();
      }
      const hq = pr[Math.min(L - 1, Math.floor(head))];
      glowDot(hq.x, hq.y, 3 * fade + 1, r.col, 0.85 * fade);
      const end = pr[L - 1];
      if (d > 0.35) {
        ctx.globalCompositeOperation = "source-over";
        ctx.font = "12px 'Times New Roman', 'Liberation Serif', Times, serif"; ctx.fillStyle = rgba(r.col, 0.9 * fade);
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
      const q = tip.q, it = tip.item; if (!q || !it) continue;
      const d = depthOf(q.z);
      let col = STREAM[tip.stream].color;
      if (typeof it.change === "number") col = it.change >= 0 ? GAIN : LOSS;
      const tw = 0.75 + 0.25 * Math.sin(t / 500 + tip.p[0]);
      const r = (1.4 + Math.min(3, (it.weight || 1) * 0.3)) * (0.55 + d * 0.8) * (hover === tip ? 2 : hiStream === tip.stream ? 1.3 : 1);
      glowDot(q.x, q.y, r, col, (0.35 + 0.65 * d) * tw * (focus ? 1 : 0.6));
    }
  }

  function drawLabels() {
    const named = (hover && hover.stream) || hiStream;
    if (!focus || !named) return;   // check before touching the context: a shadow left on would blur every later stroke
    ctx.globalCompositeOperation = "source-over";
    ctx.font = "italic 15px 'Times New Roman', 'Liberation Serif', Times, serif"; ctx.textAlign = "center"; ctx.shadowColor = "rgba(0,0,0,.9)"; ctx.shadowBlur = 8;
    mains.forEach(g => {
      if (g.stream !== named) return;
      const p = g.p, q = project(p[0] * 1.6, p[1] + 30, p[2] - 60); if (!q) return;
      ctx.fillStyle = rgba(STREAM[g.stream].color, 0.9);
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
        ctx.strokeStyle = rgba(c.col, f * 0.85); ctx.lineWidth = f * 2.4;
        ctx.beginPath(); ctx.moveTo(c.trail[i - 1].x, c.trail[i - 1].y); ctx.lineTo(c.trail[i].x, c.trail[i].y); ctx.stroke();
      }
      if (q) glowDot(q.x, q.y, 2.2, c.col, 0.95);
      if (c.t >= 1) {
        comets.splice(k, 1);
        const tq = project(...tp); if (tq) sparks.push({ x: tq.x, y: tq.y, r: 0, col: c.col });
        flash[c.tip.stream] = 1;
        pulses.push(makePulse(c.tip, c.item, c.col, { ...c.opts, speed: (c.opts.speed || 1.6) * (reduced ? 0.5 : 1) }));
      }
    }
  }

  function drawPulses(dt) {
    ctx.globalCompositeOperation = "lighter";
    const step = dt / 16.7;
    for (const k in flash) flash[k] *= Math.pow(0.92, step);
    for (let k = pulses.length - 1; k >= 0; k--) {
      const p = pulses[k]; p.u += p.speed * step * 0.18;
      const i = Math.min(p.path.length - 1, p.u | 0), f = Math.min(1, p.u - i), a = p.path[i], b = p.path[Math.min(p.path.length - 1, i + 1)];
      const q = project(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f);
      if (q) { p.trail.push(q); if (p.trail.length > 12) p.trail.shift(); }
      for (let j = 1; j < p.trail.length; j++) {
        const g = j / p.trail.length; ctx.strokeStyle = rgba(p.col, g * 0.6); ctx.lineWidth = g * p.size * 1.3;
        ctx.beginPath(); ctx.moveTo(p.trail[j - 1].x, p.trail[j - 1].y); ctx.lineTo(p.trail[j].x, p.trail[j].y); ctx.stroke();
      }
      if (q) glowDot(q.x, q.y, p.size, p.col, 0.9);
      if (i >= p.path.length - 1) { pulses.splice(k, 1); bloom = 1; strongBeat(); waves.push({ r: 0, col: p.col }); onArrive(p); }
    }
    for (let k = sparks.length - 1; k >= 0; k--) {
      const s = sparks[k]; s.r += 2.2 * step;
      ctx.strokeStyle = rgba(s.col, Math.max(0, 0.8 - s.r / 30)); ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.283); ctx.stroke();
      if (s.r > 24) sparks.splice(k, 1);
    }
    // a ring of light rolls out through the galaxy at the feet when something lands
    for (let k = waves.length - 1; k >= 0; k--) {
      const w = waves[k]; w.r += 12 * step;
      const a = Math.max(0, 0.4 * (1 - w.r / 900)); if (!a) { waves.splice(k, 1); continue; }
      ctx.strokeStyle = rgba(w.col, a); ctx.lineWidth = 1.2; ctx.beginPath();
      for (let i = 0; i <= 72; i++) { const an = (i / 72) * Math.PI * 2, q = project(Math.cos(an) * w.r, 2, Math.sin(an) * w.r); if (!q) continue; i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }
      ctx.stroke();
    }
    bloom *= 0.95;
  }

  function drawTooltip() {
    const tip = hover, it = tip && tip.item; if (!it || !tip.q || !focus) return;
    const lines = [it.title || "", it.sub || ""].filter(Boolean).map(s => String(s).slice(0, 72));
    ctx.globalCompositeOperation = "source-over";
    ctx.font = "15px 'Times New Roman', 'Liberation Serif', Times, serif";
    const w = Math.max(...lines.map(l => ctx.measureText(l).width)) + 26, h = 20 + lines.length * 18;
    let x = tip.q.x + 16, y = tip.q.y - h - 10; if (x + w > W - 8) x = tip.q.x - w - 16; if (y < 70) y = tip.q.y + 16;
    ctx.fillStyle = "rgba(10,10,20,0.92)"; ctx.strokeStyle = rgba(STREAM[tip.stream].color, 0.5);
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 10); ctx.fill(); ctx.stroke();
    lines.forEach((l, i) => { ctx.fillStyle = i ? "rgba(190,188,215,0.95)" : "#f4f2ff"; ctx.font = i ? "italic 13px 'Times New Roman', 'Liberation Serif', Times, serif" : "15px 'Times New Roman', 'Liberation Serif', Times, serif"; ctx.fillText(l, x + 13, y + 24 + i * 18); });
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
    const busy = moving || comets.length || pulses.length || waves.length || sparks.length;
    if (reduced && !busy && !dirty) { last = now; return; } // reduced motion: one still frame until something changes
    if (!focus && !busy && frame % 2) return;                 // half rate while it's a backdrop to a data screen
    const dt = Math.min(64, now - last); last = now; dirty = false;
    const t = reduced ? 0 : now;
    steer(dt);
    if (!drag) yaw += yawVel * dt / 1000 * (focus ? 1 : 0.15);
    const mx = W ? mouse.x / W - 0.5 : 0, my = H ? mouse.y / H - 0.5 : 0;
    pitch += (0 - pitch) * 0.04;
    const px = reduced ? 0 : -mx * 6, py = reduced ? 0 : -my * 6;
    par.x += (px - par.x) * 0.06; par.y += (py - par.y) * 0.06;
    onParallax(par.x, par.y);
    const ang = yaw + shot.yaw + (reduced ? 0 : mx * (focus ? 0 : 0.05));
    cosY = Math.cos(ang); sinY = Math.sin(ang);
    for (const n of nodes) n.q = project(...n.p);
    const swell = beat(now);
    ctx.clearRect(0, 0, W, H);
    drawStars(t);
    drawLinks(now);
    drawVessels(swell);
    drawNodes();
    drawMotes(dt);
    drawHeart(swell, t);
    drawRibbons(t);
    drawTips(t);
    drawLabels();
    drawComets(dt);
    drawPulses(dt);
    drawTooltip();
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
    placeCamera(); paintSpace();
    if (still && !drag) moving = false;
  }

  function travel(view) {
    const next = SHOTS[view] || SHOTS.overview;
    if (next === aim) return;
    aim = next; moving = true;
    if (view !== "nexus") zoom = 1;
    // a surge runs into the heart as the camera moves
    if (!reduced && tips.length) for (let i = 0; i < 4; i++) setTimeout(() => pulseFrom(STREAMS[(Math.random() * STREAMS.length) | 0].key, null, { quiet: true, size: 2.4, speed: 2.4 }), i * 90);
  }

  function setInset(px) { if (px !== inset) { inset = px; if (W) resize(); } }
  function setFocus(on) { focus = on; document.body.classList.toggle("nexus", on); moving = true; dirty = true; }
  function highlight(stream) { hiStream = stream || null; dirty = true; }

  return { init, setData, pulseFrom, setFocus, travel, setInset, highlight, STREAMS };
})();
