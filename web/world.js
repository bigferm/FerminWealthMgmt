// The Nexus, in 3D, drawn from Luke's two reference images: a tree of lightning with a blazing white
// trunk, its crown a dense fan of jagged cyan-white branches, standing on icy rippled dunes under a
// deep blue, star-filled sky with teal haze. The camera orbits slowly (drag to turn it). Every great
// limb is a stream of your financial life; the lights at the branch tips are live items. New
// information arrives as comets that strike a tip, then race down the branches into the trunk, and
// now and then a bolt arcs off the crown. Canvas 2D with a small perspective projector; additive
// blending means nothing needs depth sorting.
const World = (() => {
  // The tree is one material: a white-hot core in a cyan glow. Streams tint it only slightly.
  const CORE = [236, 252, 255], CYAN = [96, 214, 255], FILAMENT = [214, 246, 255];
  const STREAMS = [
    { key: "portfolio", label: "Portfolio", color: [200, 240, 255] },
    { key: "markets", label: "Markets", color: [140, 230, 255] },
    { key: "news", label: "Newswire", color: [220, 236, 255] },
    { key: "research", label: "Research", color: [160, 200, 255] },
    { key: "hustle", label: "Side income", color: [150, 240, 230] },
    { key: "cash", label: "Cash flow", color: [190, 210, 255] },
  ];
  const STREAM = Object.fromEntries(STREAMS.map(s => [s.key, s]));
  const GAIN = [134, 240, 190], LOSS = [255, 134, 150];
  // the dunes: moonlit ice-blue sand, deep cobalt in the hollows
  const SAND_LIT = [206, 222, 255], SAND_MID = [104, 136, 222], SAND_DEEP = [20, 34, 96];

  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let bg, fx, bctx, ctx, W = 0, H = 0, dpr = 1, inset = 0;
  let segs = [], tips = [], mains = [], stars = [], comets = [], pulses = [], waves = [], ribbons = [], meteors = [], bolts = [];
  let focus = false, hover = null, bloom = 0, frame = 0, last = performance.now();
  let yaw = 0.35, yawVel = reduced ? 0 : 0.045, pitch = 0, drag = null, mouse = { x: 0, y: 0 };
  let onPick = () => {}, onArrive = () => {}, onParallax = () => {};
  let hiStream = null, motes = [], par = { x: 0, y: 0 }, dirty = true, flash = {}, trunk = null, strands = [];

  // camera
  const CAM = { dist: 1380, height: 320, f: 1, cx: 0, cy: 0 };
  let cosY = 1, sinY = 0;
  // Every screen has its own camera shot, so changing screens is a camera move through the
  // same world rather than a page swap. shift moves the tree sideways (fraction of the stage
  // width), yaw turns it, zoom is the player's own scroll-wheel dolly on the Nexus.
  const SHOTS = {
    nexus: { dist: 1850, height: 110, yaw: 0, shift: 0.17 },   // the tree stands right of the title card
    // off Now the tree is a landmark on the far horizon, so it never tangles with the numbers.
    // Each chapter still sees it from its own side, so changing chapters is still a camera move.
    overview: { dist: 4200, height: 150, yaw: 0.55, shift: 0.38 },
    portfolio: { dist: 4200, height: 150, yaw: -0.7, shift: 0.38 },
    forecast: { dist: 5200, height: 260, yaw: -0.25, shift: 0.38 },
    markets: { dist: 4000, height: 130, yaw: 1.4, shift: 0.38 },
    screener: { dist: 4000, height: 130, yaw: 2.1, shift: 0.38 },
    news: { dist: 4600, height: 180, yaw: -1.3, shift: 0.38 },
    research: { dist: 3800, height: 170, yaw: 0.9, shift: 0.38 },
    cashflow: { dist: 4200, height: 120, yaw: -2.0, shift: 0.38 },
    settings: { dist: 4200, height: 120, yaw: 2.8, shift: 0.38 },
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
    onPick = h.onPick || onPick; onArrive = h.onArrive || onArrive; onParallax = h.onParallax || onParallax; inset = h.inset || 0;
    // the pointer anywhere on the page leans the camera a little, so the panels read as floating in front
    addEventListener("pointermove", e => { mouse = { x: e.clientX, y: e.clientY }; dirty = true; }, { passive: true });
    addEventListener("resize", resize);
    fx.addEventListener("pointerdown", e => { drag = { x: e.clientX, yaw, moved: 0 }; fx.setPointerCapture(e.pointerId); });
    fx.addEventListener("pointermove", e => {
      if (drag) { const dx = e.clientX - drag.x; drag.moved = Math.max(drag.moved, Math.abs(dx)); yaw = drag.yaw - dx * 0.006; }
      const h0 = hover; hover = pickTip(e.clientX, e.clientY); if (h0 !== hover) dirty = true;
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
    dirty = true;
  }

  // ---------- the backdrop, painted by hand ----------
  // The sky and the dunes are painted once per window size into an offscreen canvas, stroke by
  // stroke: tapered brush marks that follow a flow field, broken crest lines, sand speckle. Camera
  // moves only slide that painting a little and relight it around the tree, so the paint costs
  // nothing per frame.
  const groundPoint = () => ({ x: CAM.cx, y: CAM.cy + CAM.height * CAM.f / CAM.dist });
  let land = null, LW = 0;

  const hash = (x, y) => { let h = (x * 374761393 + y * 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967295; };
  function vnoise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  const fbm = (x, y) => { let s = 0, a = 0.5, f = 1; for (let i = 0; i < 4; i++) { s += a * vnoise(x * f, y * f); f *= 2.03; a *= 0.5; } return s / 0.94; };

  // One brush mark: a ribbon that follows the flow field, swelling in the middle and tapering at
  // both ends, laid down as a few bristles with slightly different paint loads.
  function brush(c, x, y, len, width, col, alpha, flow, bristles = 3) {
    const n = Math.max(4, Math.round(len / 7)), pts = [];
    let px = x, py = y;
    for (let i = 0; i <= n; i++) { pts.push([px, py]); const a = flow(px, py); px += Math.cos(a) * len / n; py += Math.sin(a) * len / n; }
    for (let b = 0; b < bristles; b++) {
      const off = (b - (bristles - 1) / 2) * width * 0.38, load = alpha * (0.55 + 0.45 * rnd()), wb = width * (0.45 + 0.35 * rnd());
      c.fillStyle = rgba(col, load); c.beginPath();
      const L = [], R = [];
      for (let i = 0; i <= n; i++) {
        const t = i / n, [qx, qy] = pts[i], [nx, ny] = pts[Math.min(n, i + 1)], [mx, my] = pts[Math.max(0, i - 1)];
        let dx = nx - mx, dy = ny - my; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
        const w = wb * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.15 + 0.02)), 0.7) * (0.8 + 0.4 * rnd());
        L.push([qx - dy * (off + w), qy + dx * (off + w)]); R.push([qx - dy * (off - w), qy + dx * (off - w)]);
      }
      L.forEach(([a, b2], i) => (i ? c.lineTo(a, b2) : c.moveTo(a, b2)));
      for (let i = R.length - 1; i >= 0; i--) c.lineTo(R[i][0], R[i][1]);
      c.closePath(); c.fill();
    }
  }

  function paintLandscape() {
    LW = Math.round(W * 1.25); const hz = CAM.cy, depth = H - hz, lx = LW * 0.6; // the light stands about where the tree does
    land = land || document.createElement("canvas");
    land.width = LW * dpr; land.height = H * dpr;
    const c = land.getContext("2d"); c.setTransform(dpr, 0, 0, dpr, 0, 0);
    seed = 31337;
    // the ground coat of the sky
    const g = c.createLinearGradient(0, 0, 0, hz);
    g.addColorStop(0, "#01030f"); g.addColorStop(0.4, "#05103a"); g.addColorStop(0.78, "#0d2a78"); g.addColorStop(1, "#2a5fb4");
    c.fillStyle = g; c.fillRect(0, 0, LW, H);
    // sky strokes: long swirling marks, darker and sparser high up, teal and pale near the light
    const skyFlow = (x, y) => (fbm(x * 0.0011, y * 0.0032) - 0.5) * 1.3 + Math.sin(x * 0.0021 + y * 0.006) * 0.18;
    const skyN = Math.round(LW * hz / 520);
    for (let k = 0; k < skyN; k++) {
      const y = hz * Math.pow(rnd(), 0.55), x = rnd() * LW, h = y / hz, near = Math.exp(-(((x - lx) / (LW * 0.25)) ** 2));
      let col = mix([6, 16, 56], [34, 84, 186], h);
      if (rnd() < 0.18 + near * 0.3 && h > 0.45) col = mix(col, [52, 176, 206], 0.6 + rnd() * 0.3);
      if (rnd() < 0.05 && h > 0.55) col = [150, 196, 245];
      brush(c, x, y, 24 + rnd() * 110 * (0.4 + h), 2 + rnd() * 10 * (0.4 + h), col, 0.04 + rnd() * 0.1 * (0.4 + h), skyFlow, 3);
    }
    // a band of luminous mist laid on the horizon with the side of the brush
    const mistFlow = (x, y) => (vnoise(x * 0.004, y * 0.02) - 0.5) * 0.5;
    for (let k = 0; k < LW / 6; k++) {
      const x = rnd() * LW, y = hz - 50 + rnd() * 80, near = Math.exp(-(((x - lx) / (LW * 0.3)) ** 2));
      brush(c, x, y, 60 + rnd() * 160, 3 + rnd() * 8, mix([110, 170, 240], [200, 240, 255], near * rnd()), 0.05 + near * 0.1, mistFlow, 2);
    }
    // The dunes are a real heightfield, ray-marched column by column (the old voxel-terrain trick),
    // so crests hide the slopes behind them and every face takes light from the moon above and a
    // cyan rim from the tree. Rendered at half size and softened, it reads as paint, not polygons.
    paintDunes(c, hz, lx);
    // sand speckle and a whisper of grit over the sky
    for (let k = 0; k < LW * H / 55; k++) {
      const x = rnd() * LW, y = hz + rnd() * depth, a = 0.04 + rnd() * 0.1;
      c.fillStyle = rnd() < 0.5 ? rgba(SAND_LIT, a) : rgba(SAND_DEEP, a); c.fillRect(x, y, 1, 1);
    }
  }

  function duneHeight(x, z) {
    const warp = fbm(x * 0.05 + 7, z * 0.06) * 3.2;
    const s = z * 0.2 + Math.sin(x * 0.07 + warp) * 0.8 + warp * 0.6, f = s - Math.floor(s);
    // a long windward slope up to the crest, then a steeper, rounded fall into the lee
    const prof = f < 0.72 ? Math.pow(Math.sin(f / 0.72 * Math.PI / 2), 1.6) : 0.5 + 0.5 * Math.cos((f - 0.72) / 0.28 * Math.PI);
    return prof * 0.95 * (0.5 + 0.5 * fbm(x * 0.03, z * 0.03 + 9)) + fbm(x * 0.018 + 3, z * 0.02) * 0.8;
  }

  function paintDunes(c, hz, lx) {
    const S = 2, cw = Math.ceil(LW / S), ch = Math.ceil((H - hz) / S) + 1, F = H * 0.95 / S, camH = 1.9, lxS = lx / S;
    const img = new ImageData(cw, ch), d = img.data;
    const ybuf = new Float32Array(cw).fill(ch);
    const mist = [128, 168, 236];
    for (let sx = 0; sx < cw; sx++) {
      let yTop = ch;
      for (let z = 1.1; z < 160; z *= 1.008) {
        const x = (sx - lxS) * z / F, h = duneHeight(x, z);
        const y = Math.floor((camH - h) * F / z);       // rows below the horizon
        if (y >= yTop) continue;
        // normal from the heightfield, plus fine wind ripples on the near sand
        const e = 0.12, hx = (duneHeight(x + e, z) - h) / e, hz2 = (duneHeight(x, z + e) - h) / e;
        const rip = Math.sin(z * 6 + x * 1.4 + fbm(x * 0.4, z * 0.4) * 9) * 0.34 * Math.max(0, 1 - z / 40);
        let nx = -hx + rip * 0.3, ny = 1, nz = -hz2 + rip; const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
        const md = Math.max(0, nx * -0.36 + ny * 0.46 + nz * -0.81), moon = md * md * (3 - 2 * md); // low moonlight from behind the viewer: sculpts the faces
        const tl = Math.hypot(-x, 2.4 - h, 60 - z), rim = Math.max(0, (nx * -x + ny * (2.4 - h) + nz * (60 - z)) / tl);
        const near = Math.exp(-((x / (z * 0.5 + 6)) ** 2)) * 0.6 + 0.4;          // sand near the tree's line catches more of it
        let r = SAND_DEEP[0] + (SAND_MID[0] - SAND_DEEP[0]) * moon + (SAND_LIT[0] - SAND_MID[0]) * Math.pow(moon, 5) * 1.25 + 90 * Math.pow(rim, 6) * near;
        let g = SAND_DEEP[1] + (SAND_MID[1] - SAND_DEEP[1]) * moon + (SAND_LIT[1] - SAND_MID[1]) * Math.pow(moon, 5) * 1.25 + 150 * Math.pow(rim, 6) * near;
        let b = SAND_DEEP[2] + (SAND_MID[2] - SAND_DEEP[2]) * moon + (SAND_LIT[2] - SAND_MID[2]) * Math.pow(moon, 5) * 1.25 + 160 * Math.pow(rim, 6) * near;
        const fog = 1 - Math.exp(-z * 0.042);
        r += (mist[0] - r) * fog; g += (mist[1] - g) * fog; b += (mist[2] - b) * fog;
        for (let yy = Math.max(0, y); yy < yTop; yy++) {
          const o = (yy * cw + sx) * 4, j = (hash(sx, yy) - 0.5) * 10;               // a little grain in the paint
          d[o] = r + j; d[o + 1] = g + j; d[o + 2] = b + j; d[o + 3] = 255;
        }
        yTop = Math.max(0, y);
        if (!yTop) break;
      }
      for (let yy = 0; yy < yTop; yy++) { const o = (yy * cw + sx) * 4; d[o] = mist[0]; d[o + 1] = mist[1]; d[o + 2] = mist[2]; d[o + 3] = 255; }
    }
    const tmp = document.createElement("canvas"); tmp.width = cw; tmp.height = ch; tmp.getContext("2d").putImageData(img, 0, 0);
    c.imageSmoothingQuality = "high"; c.filter = "blur(1.2px)"; c.drawImage(tmp, 0, hz, cw * S, ch * S); c.filter = "none";
    // the horizon dissolves into mist instead of ending on a line
    const m = c.createLinearGradient(0, hz - 60, 0, hz + (H - hz) * 0.16);
    m.addColorStop(0, "rgba(128,168,236,0)"); m.addColorStop(0.42, "rgba(140,180,240,0.7)"); m.addColorStop(1, "rgba(128,168,236,0)");
    c.fillStyle = m; c.fillRect(0, hz - 60, LW, (H - hz) * 0.16 + 60);
  }

  function paintSky() {
    if (!land || LW !== Math.round(W * 1.25) || land.height !== Math.floor(H * dpr)) paintLandscape();
    const hz = CAM.cy, gp = groundPoint();
    // the painting slides a little with the camera, the light follows the tree
    const slide = (LW - W) * (0.5 - (shot.shift - 0.17) * 1.2);
    bctx.globalCompositeOperation = "source-over";
    bctx.drawImage(land, -Math.max(0, Math.min(LW - W, slide)), 0, LW, H);
    bctx.globalCompositeOperation = "lighter";
    const halo = bctx.createRadialGradient(gp.x, hz * 0.6, 0, gp.x, hz * 0.6, Math.max(W, H) * 0.5);
    halo.addColorStop(0, "rgba(70,200,240,0.2)"); halo.addColorStop(0.45, "rgba(40,120,210,0.06)"); halo.addColorStop(1, "rgba(20,60,160,0)");
    bctx.fillStyle = halo; bctx.fillRect(0, 0, W, H);
    bctx.save(); bctx.translate(gp.x, gp.y); bctx.scale(1, 0.32);
    const pool = bctx.createRadialGradient(0, 0, 0, 0, 0, (W - inset) * 0.42);
    pool.addColorStop(0, "rgba(205,245,255,0.34)"); pool.addColorStop(0.3, "rgba(110,200,255,0.1)"); pool.addColorStop(1, "rgba(60,120,230,0)");
    bctx.fillStyle = pool; bctx.beginPath(); bctx.arc(0, 0, (W - inset) * 0.42, 0, 6.283); bctx.fill(); bctx.restore();
    // the sand falls into deep blue toward the corners, and the words on the left get a darker field
    bctx.globalCompositeOperation = "source-over";
    const fall = bctx.createRadialGradient(gp.x, gp.y, Math.min(W, H) * 0.15, gp.x, gp.y, Math.max(W, H) * 0.95);
    fall.addColorStop(0, "rgba(3,8,30,0)"); fall.addColorStop(0.6, "rgba(3,8,30,0.35)"); fall.addColorStop(1, "rgba(2,5,20,0.75)");
    bctx.fillStyle = fall; bctx.fillRect(0, hz, W, H - hz);
    const left = bctx.createLinearGradient(inset, 0, inset + (W - inset) * 0.55, 0);
    left.addColorStop(0, "rgba(1,4,18,0.6)"); left.addColorStop(1, "rgba(1,4,18,0)");
    bctx.fillStyle = left; bctx.fillRect(inset, 0, (W - inset) * 0.55, H);
  }


  // ---------- grow the tree of lightning in 3D ----------
  function grow() {
    seed = 1987; segs = []; tips = []; mains = [];
    const root = { p: [0, 0, 0], parent: null, level: 0 };
    const trunkTop = { p: [0, 330, 0], parent: root, level: 0, stream: null };
    trunk = addSeg(root, trunkTop, 52, "trunk");
    // the trunk is a braid of light: strands that flare at the foot, pinch at the waist and open
    // into the crown, twisting a little, so its edges are torn rather than a clean column
    strands = [];
    for (let k = 0; k < 11; k++) {
      const a0 = rnd() * 6.283, tw = (rnd() - 0.5) * 0.012, wob = 0.6 + rnd() * 0.6, pts = [];
      for (let y = 0; y <= 330; y += 16.5) {
        const u = y / 330, r = (34 * Math.pow(1 - u, 3) + 10 + 30 * Math.pow(u, 4)) * wob + (rnd() - 0.5) * 5;
        const a = a0 + y * tw;
        pts.push([Math.cos(a) * r + (rnd() - 0.5) * 3, y, Math.sin(a) * r + (rnd() - 0.5) * 3]);
      }
      strands.push({ pts, w: 1.6 + rnd() * 3.2, a: 0.5 + rnd() * 0.5 });
    }
    // a few short roots of light splash across the sand at the base
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * Math.PI * 2 + rnd() * 0.4, r = 60 + rnd() * 150;
      addSeg(root, { p: [Math.cos(a) * r, 2, Math.sin(a) * r], parent: root, level: 4 }, 2.4, "root");
    }
    // each stream sends two great limbs out of the crown: one climbing, one spreading wide
    STREAMS.forEach((s, i) => {
      for (const [el, off] of [[0.75 + rnd() * 0.25, 0], [0.18 + rnd() * 0.2, 0.5]]) {
        const az = ((i + off) / STREAMS.length) * Math.PI * 2 + 0.3 + (rnd() - 0.5) * 0.3;
        const dir = [Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)];
        branch(trunkTop, dir, 150 + rnd() * 40, 9, 1, s.key);
      }
    });
    for (const s of STREAMS) {
      const ts = tips.filter(t => t.stream === s.key), c = [0, 0, 0];
      ts.forEach(t => { c[0] += t.p[0]; c[1] += t.p[1]; c[2] += t.p[2]; });
      mains.push({ stream: s.key, p: c.map(v => v / ts.length) });
    }
  }

  // A segment is a jagged run of six points: lightning, not wood. The trunk is nearly straight.
  function addSeg(a, b, width, kind = "branch") {
    const d = [b.p[0] - a.p[0], b.p[1] - a.p[1], b.p[2] - a.p[2]], L = Math.hypot(...d);
    const jag = kind === "trunk" ? 0.012 : kind === "root" ? 0.08 : 0.11;
    const pts = [];
    for (let i = 0; i <= 5; i++) {
      const t = i / 5, e = i && i < 5 ? 1 : 0;
      pts.push([a.p[0] + d[0] * t + (rnd() - 0.5) * L * jag * 2 * e, a.p[1] + d[1] * t + (rnd() - 0.5) * L * jag * 2 * e, a.p[2] + d[2] * t + (rnd() - 0.5) * L * jag * 2 * e]);
    }
    const seg = { from: a, to: b, pts, width, stream: b.stream || null, level: b.level, kind };
    if (kind !== "twig") b.seg = seg;
    segs.push(seg);
    return seg;
  }

  function rotateDir(d, amt) {
    // nudge a direction by a random rotation, keep it unit length, bias gently skyward
    const v = [d[0] + (rnd() - 0.5) * amt, d[1] + (rnd() - 0.5) * amt * 0.7 + 0.04, d[2] + (rnd() - 0.5) * amt];
    const l = Math.hypot(...v); return v.map(x => x / l);
  }

  function branch(from, dir, len, width, level, stream) {
    const to = { p: [from.p[0] + dir[0] * len, from.p[1] + dir[1] * len, from.p[2] + dir[2] * len], parent: from, level, stream };
    addSeg(from, to, width);
    // fine twigs crackle off the finer branches, the dense filigree of the crown
    if (level >= 3 && rnd() < 0.6) {
      const td = rotateDir(dir, 1.8), tl = len * (0.3 + rnd() * 0.3);
      addSeg(to, { p: [to.p[0] + td[0] * tl, to.p[1] + td[1] * tl, to.p[2] + td[2] * tl], parent: to, level: level + 1, stream }, width * 0.4, "twig");
    }
    if (level >= 6) { to.tip = true; tips.push(to); return; }
    const kids = level < 2 ? 3 : 2;
    for (let k = 0; k < kids; k++) branch(to, rotateDir(dir, 1.05), len * (0.72 + rnd() * 0.1), width * 0.62, level + 1, stream);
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
    dirty = true;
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
      stars = Array.from({ length: 1400 }, () => {
        const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2, r = 9000;
        const y = Math.abs(u) * r * 0.9 + 300, rr = Math.sqrt(1 - u * u) * r;
        const tone = rnd(), col = tone < 0.07 ? "255,236,212" : tone < 0.2 ? "176,220,255" : "214,232,255";
        return { p: [Math.cos(th) * rr, y, Math.sin(th) * rr], m: rnd() ** 4 * 1.8 + 0.3, ph: rnd() * 6.28, col, cut: rnd() * 0.6 };
      });
    }
    for (const s of stars) {
      const q = project(...s.p); if (!q || q.y > CAM.cy + pitch * 60) continue;
      const a = 0.45 + 0.55 * Math.abs(Math.sin(s.ph + t * 0.0006));
      ctx.fillStyle = `rgba(${s.col},${a * 0.85})`;
      ctx.fillRect(q.x, q.y, s.m, s.m);
      // the brightest few carry a four-point glint, each one cut at its own slight angle and length
      if (s.m > 1.45) {
        const L = s.m * (2.6 + s.cut * 3), c = Math.cos(s.cut - 0.3), d = Math.sin(s.cut - 0.3), x = q.x + s.m / 2, y = q.y + s.m / 2;
        ctx.strokeStyle = `rgba(${s.col},${a * 0.38})`; ctx.lineWidth = 0.6; ctx.beginPath();
        ctx.moveTo(x - c * L, y - d * L); ctx.lineTo(x + c * L, y + d * L);
        ctx.moveTo(x + d * L * 0.7, y - c * L * 0.7); ctx.lineTo(x - d * L * 0.7, y + c * L * 0.7); ctx.stroke();
      }
    }
  }

  // Branches are stroked in batches keyed by stream, depth band and thickness band: a wide cyan
  // glow, a tighter one, and a white-hot core. A stream that just took a strike flares brighter.
  function drawTree() {
    const batches = new Map();
    for (const g of segs) {
      if (g.kind === "trunk") continue;
      const pr = g.pts.map(p => project(p[0], p[1], p[2]));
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
      const glow = b.stream ? mix(CYAN, STREAM[b.stream].color, 0.25) : CYAN;
      const lift = (hiStream && b.stream === hiStream ? 1.6 : 1) * (1 + (flash[b.stream] || 0) * 1.4);
      const fade = (0.35 + 0.65 * ((b.band + 0.5) / 4)) * lift, w = b.w / b.n;
      for (const [lw, a, col] of [[w * 7 + 2, 0.03 * fade, glow], [w * 2.6 + 0.6, 0.12 * fade, glow], [Math.max(0.6, w * 0.7), Math.min(1, 0.85 * fade), focus ? CORE : CYAN]]) {
        ctx.strokeStyle = rgba(col, a); ctx.lineWidth = lw; ctx.beginPath();
        for (const pr of b.polys) { ctx.moveTo(pr[0].x, pr[0].y); for (let i = 1; i < pr.length; i++) ctx.lineTo(pr[i].x, pr[i].y); }
        ctx.stroke();
      }
    }
  }

  // The trunk: a column of white fire, wrapped in cyan, flaring where it meets the crown and
  // spilling a pool of light onto the sand at its foot.
  function drawTrunk(t) {
    if (!trunk) return;
    const pr = trunk.pts.map(p => project(...p)); if (pr.some(q => !q)) return;
    const s = pr[0].s, w = trunk.width * s, breathe = reduced ? 1 : 0.94 + 0.06 * Math.sin(t * 0.0021) + (Math.random() < 0.04 ? 0.08 : 0);
    ctx.globalCompositeOperation = "lighter"; ctx.lineCap = "round"; ctx.lineJoin = "round";
    // soft cyan sheath: a horizontal falloff, so the glow has no hard edge
    const sheathA = focus ? 0.3 : 0.1, bx = (pr[0].x + pr[pr.length - 1].x) / 2, top0 = pr[pr.length - 1].y, sheath = ctx.createLinearGradient(bx - w * 4, 0, bx + w * 4, 0);
    sheath.addColorStop(0, "rgba(60,190,255,0)"); sheath.addColorStop(0.5, `rgba(120,225,255,${sheathA * breathe})`); sheath.addColorStop(1, "rgba(60,190,255,0)");
    ctx.fillStyle = sheath; ctx.fillRect(bx - w * 4, top0, w * 8, pr[0].y - top0);
    ctx.shadowColor = "rgba(110,225,255,0.9)"; ctx.shadowBlur = Math.min(60, w * 1.6);
    for (const [k, a, col] of focus ? [[0.75, 0.45, FILAMENT], [0.42, 0.95, CORE], [0.18, 1, [255, 255, 255]]] : [[0.7, 0.2, CYAN], [0.3, 0.4, CYAN]]) {
      ctx.strokeStyle = rgba(col, a * breathe); ctx.lineWidth = w * k; ctx.beginPath();
      pr.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.stroke();
      ctx.shadowBlur = 0;
    }
    // the braid around the core
    for (const st of strands) {
      const sp = st.pts.map(p => project(...p)); if (sp.some(q => !q)) continue;
      const flick = reduced ? 1 : 0.85 + 0.15 * Math.sin(t * 0.004 + st.w * 9);
      for (const [k, a, col] of focus ? [[3.2, 0.1, CYAN], [1.2, 0.5, FILAMENT], [0.5, 0.9, CORE]] : [[2.2, 0.08, CYAN], [0.8, 0.25, CYAN]]) {
        ctx.strokeStyle = rgba(col, a * st.a * flick * breathe); ctx.lineWidth = Math.max(0.5, st.w * s * k); ctx.beginPath();
        sp.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.stroke();
      }
    }
    const top = pr[pr.length - 1], base = pr[0];
    // cyan haze through the whole crown, then the white flare where trunk meets crown
    const cy = project(0, 520, 0) || top, Rc = 620 * s;
    const hz2 = ctx.createRadialGradient(cy.x, cy.y, 0, cy.x, cy.y, Rc);
    hz2.addColorStop(0, `rgba(110,225,255,${0.3 * breathe})`); hz2.addColorStop(0.5, "rgba(60,170,240,0.08)"); hz2.addColorStop(1, "rgba(40,120,230,0)");
    ctx.fillStyle = hz2; ctx.beginPath(); ctx.arc(cy.x, cy.y, Rc, 0, 6.283); ctx.fill();
    const R = 340 * s * (1 + bloom * 0.5);
    const f = ctx.createRadialGradient(top.x, top.y, 0, top.x, top.y, R);
    f.addColorStop(0, `rgba(255,255,255,${0.95 * breathe})`); f.addColorStop(0.12, `rgba(200,245,255,${0.55 * breathe})`);
    f.addColorStop(0.45, "rgba(80,200,255,0.12)"); f.addColorStop(1, "rgba(40,140,255,0)");
    ctx.fillStyle = f; ctx.beginPath(); ctx.arc(top.x, top.y, R, 0, 6.283); ctx.fill();
    // the splash of light at the foot, flattened onto the ground
    ctx.save(); ctx.translate(base.x, base.y); ctx.scale(1, 0.22);
    const Rb = 420 * s * (1 + bloom * 0.6), p = ctx.createRadialGradient(0, 0, 0, 0, 0, Rb);
    p.addColorStop(0, `rgba(255,255,255,${0.9 * breathe})`); p.addColorStop(0.15, "rgba(170,235,255,0.5)"); p.addColorStop(1, "rgba(60,160,255,0)");
    ctx.fillStyle = p; ctx.beginPath(); ctx.arc(0, 0, Rb, 0, 6.283); ctx.fill(); ctx.restore();
  }

  // Now and then a bolt arcs off the crown into the dark: built by midpoint displacement in 3D,
  // it flickers for a third of a second and makes its stream flare.
  function spawnBolt(tip) {
    if (!tip) return;
    const out = [tip.p[0], tip.p[1] * 0.25, tip.p[2]], l = Math.hypot(...out) || 1, len = 260 + Math.random() * 420;
    const end = [tip.p[0] + out[0] / l * len, tip.p[1] + (Math.random() - 0.3) * 160, tip.p[2] + out[2] / l * len];
    const jag = (a, b, depth, amp) => {
      if (!depth) return [a, b];
      const m = a.map((v, i) => (v + b[i]) / 2 + (Math.random() - 0.5) * amp);
      return [...jag(a, m, depth - 1, amp / 2).slice(0, -1), ...jag(m, b, depth - 1, amp / 2)];
    };
    const main = jag(tip.p, end, 5, len * 0.35), forks = [];
    for (let k = 0; k < 2; k++) {
      const from = main[3 + ((Math.random() * (main.length - 6)) | 0)];
      const to = from.map((v, i) => v + (end[i] - tip.p[i]) * 0.35 + (Math.random() - 0.5) * 200);
      forks.push(jag(from, to, 4, len * 0.2));
    }
    bolts.push({ paths: [main, ...forks], life: 1 });
    flash[tip.stream] = 1;
  }

  function drawBolts(dt, t) {
    for (const k in flash) flash[k] *= Math.pow(0.9, dt / 16.7);
    ctx.globalCompositeOperation = "lighter"; ctx.lineJoin = "round";
    for (let k = bolts.length - 1; k >= 0; k--) {
      const b = bolts[k]; b.life -= dt / 340;
      if (b.life <= 0) { bolts.splice(k, 1); continue; }
      const on = Math.random() < 0.75 ? b.life : b.life * 0.25;
      b.paths.forEach((path, n) => {
        const pr = path.map(p => project(...p)); if (pr.some(q => !q)) return;
        for (const [lw, a, col] of [[7, 0.06, CYAN], [2.4, 0.25, CYAN], [n ? 0.7 : 1.1, 0.95, CORE]]) {
          ctx.strokeStyle = rgba(col, a * on); ctx.lineWidth = lw * (n ? 0.6 : 1); ctx.beginPath();
          pr.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.stroke();
        }
      });
    }
  }

  // ---------- data streams: slow motes of light running from every lit tip down into the trunk ----------
  function drawMotes(dt) {
    if (reduced || !tips.length || !focus) return;
    const want = 150;
    while (motes.length < want) {
      const lit = tips.filter(tp => tp.item), pool = lit.length ? lit : tips, tip = pool[(Math.random() * pool.length) | 0];
      motes.push({ path: pathToTrunk(tip), u: Math.random() * 6, v: 0.004 + Math.random() * 0.006, stream: tip.stream });
    }
    if (motes.length > want) motes.length = want;
    ctx.globalCompositeOperation = "lighter";
    for (const m of motes) {
      m.u += m.v * dt;
      if (m.u >= m.path.length - 1) { m.u = 0; continue; }
      const i = m.u | 0, f = m.u - i, a = m.path[i], b = m.path[i + 1];
      const q = project(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f); if (!q) continue;
      const d = depthOf(q.z), col = mix(CORE, STREAM[m.stream].color, 0.3), lift = hiStream === m.stream ? 1.6 : 1;
      ctx.fillStyle = rgba(col, Math.min(1, (0.18 + 0.5 * d) * lift)); const sz = 0.8 + d * 1.1;
      ctx.fillRect(q.x - sz / 2, q.y - sz / 2, sz, sz);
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
      const q = project(...tip.p); tip.q = q; if (!q) continue;
      const d = depthOf(q.z), it = tip.item;
      if (!it) { ctx.fillStyle = rgba(STREAM[tip.stream].color, 0.25 + 0.4 * d); ctx.fillRect(q.x - 0.7, q.y - 0.7, 1.4, 1.4); continue; }
      let col = STREAM[tip.stream].color;
      if (typeof it.change === "number") col = it.change >= 0 ? GAIN : LOSS;
      const tw = 0.75 + 0.25 * Math.sin(t / 500 + tip.p[0]);
      const r = (1.6 + Math.min(3.2, (it.weight || 1) * 0.3)) * (0.55 + d * 0.8) * (hover === tip ? 2 : hiStream === tip.stream ? 1.3 : 1);
      glowDot(q.x, q.y, r, col, (0.35 + 0.65 * d) * tw);
    }
  }

  function drawLabels() {
    const named = (hover && hover.stream) || hiStream;
    if (!focus || !named) return;   // check before touching the context: a shadow left on would blur every later stroke
    ctx.globalCompositeOperation = "source-over";
    ctx.font = "italic 15px 'Times New Roman', 'Liberation Serif', Times, serif"; ctx.textAlign = "center"; ctx.shadowColor = "rgba(0,0,0,.9)"; ctx.shadowBlur = 8;
    mains.forEach(g => {
      if (g.stream !== named) return;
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
        if (focus && !reduced) spawnBolt(c.tip);   // the strike is the news landing: lightning always means something arrived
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
    ctx.font = "15px 'Times New Roman', 'Liberation Serif', Times, serif";
    const w = Math.max(...lines.map(l => ctx.measureText(l).width)) + 26, h = 20 + lines.length * 18;
    let x = tip.q.x + 16, y = tip.q.y - h - 10; if (x + w > W - 8) x = tip.q.x - w - 16; if (y < 70) y = tip.q.y + 16;
    ctx.fillStyle = "rgba(5,12,24,0.9)"; ctx.strokeStyle = rgba(STREAM[tip.stream].color, 0.5);
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 10); ctx.fill(); ctx.stroke();
    lines.forEach((l, i) => { ctx.fillStyle = i ? "rgba(175,195,215,0.95)" : "#f1f8ff"; ctx.font = i ? "italic 13px 'Times New Roman', 'Liberation Serif', Times, serif" : "15px 'Times New Roman', 'Liberation Serif', Times, serif"; ctx.fillText(l, x + 13, y + 24 + i * 18); });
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
    // the camera leans toward the pointer; the panels shift the other way, at most 3px
    const mx = W ? mouse.x / W - 0.5 : 0, my = H ? mouse.y / H - 0.5 : 0;
    const targetPitch = 0;
    pitch += (targetPitch - pitch) * 0.04;
    const px = reduced ? 0 : -mx * 6, py = reduced ? 0 : -my * 6;
    par.x += (px - par.x) * 0.06; par.y += (py - par.y) * 0.06;
    onParallax(par.x, par.y);
    cosY = Math.cos(yaw + shot.yaw + (reduced ? 0 : mx * (focus ? 0 : 0.05))); sinY = Math.sin(yaw + shot.yaw + (reduced ? 0 : mx * (focus ? 0 : 0.05)));
    ctx.clearRect(0, 0, W, H);
    drawStars(t);
    if (focus) drawMeteors(dt);
    drawTrunk(t);
    drawMotes(dt);
    drawTree();
    drawBolts(dt, t);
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

  function setFocus(on) { focus = on; document.body.classList.toggle("nexus", on); moving = true; dirty = true; }
  function highlight(stream) { hiStream = stream || null; dirty = true; }

  return { init, setData, pulseFrom, setFocus, travel, setInset, highlight, STREAMS };
})();
