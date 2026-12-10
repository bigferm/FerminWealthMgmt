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
  // three irregular dash rhythms, so every drawn line breaks where a brush would lift, never on a beat
  const DASH = [[38, 5, 11, 3, 64, 9, 7, 4, 23, 12], [17, 3, 52, 7, 9, 2, 30, 14], [71, 6, 14, 4, 26, 3, 5, 9, 40, 11]];
  // the dry brush that drags beside the lightning's white core: thin, broken, offset a hair
  const BRISTLE = [6, 2, 1, 3, 11, 2, 3, 5, 2, 1];

  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let bg, fx, bctx, ctx, W = 0, H = 0, dpr = 1, inset = 0;
  let segs = [], tips = [], mains = [], stars = [], comets = [], pulses = [], waves = [], ribbons = [], meteors = [], bolts = [];
  let focus = false, hover = null, bloom = 0, frame = 0, last = performance.now();
  let yaw = 0.35, yawVel = reduced ? 0 : 0.045, pitch = 0, drag = null, mouse = { x: 0, y: 0 };
  let onPick = () => {}, onArrive = () => {}, onParallax = () => {};
  let hiStream = null, motes = [], par = { x: 0, y: 0 }, dirty = true, flash = {}, nextBolt = 0, trunk = null;

  // camera
  const CAM = { dist: 1380, height: 320, f: 1, cx: 0, cy: 0 };
  let cosY = 1, sinY = 0;
  // Every screen has its own camera shot, so changing screens is a camera move through the
  // same world rather than a page swap. shift moves the tree sideways (fraction of the stage
  // width), yaw turns it, zoom is the player's own scroll-wheel dolly on the Nexus.
  const SHOTS = {
    nexus: { dist: 1850, height: 110, yaw: 0, shift: 0.17 },   // the tree stands right of the title card
    overview: { dist: 1750, height: 520, yaw: 0.55, shift: 0.24 },
    portfolio: { dist: 980, height: 600, yaw: -0.7, shift: 0.26 },
    forecast: { dist: 2600, height: 1100, yaw: -0.25, shift: 0.24 },   // pulled far back and up: the long view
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
    makeGrain();
    resize();
    requestAnimationFrame(loop);
  }

  // Film grain for the whole frame: a tile of clumped noise (two octaves, so it reads as silver halide
  // rather than TV static), handed to CSS, which lays it over everything and jogs it a few times a second.
  function makeGrain() {
    const S = 220, c = document.createElement("canvas"); c.width = c.height = S;
    const g = c.getContext("2d"), d = g.createImageData(S, S), coarse = new Float32Array((S / 2) * (S / 2));
    for (let i = 0; i < coarse.length; i++) coarse[i] = Math.random();
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const v = (Math.random() * 0.55 + coarse[(y >> 1) * (S / 2) + (x >> 1)] * 0.45) * 255, i = (y * S + x) * 4;
      d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255;
    }
    g.putImageData(d, 0, 0);
    document.documentElement.style.setProperty("--grain", `url(${c.toDataURL()})`);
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

  // ---------- the static backdrop: blue night sky, nebula haze and the rippled dunes ----------
  // Painted on the back canvas only when the camera moves, so the dunes cost nothing per frame.
  const groundPoint = () => ({ x: CAM.cx, y: CAM.cy + CAM.height * CAM.f / CAM.dist });

  function paintSky() {
    const hz = CAM.cy, gp = groundPoint();
    bctx.globalCompositeOperation = "source-over";
    // the whole canvas is repainted from opaque sky first, so the additive light below never piles up
    const g = bctx.createLinearGradient(0, 0, 0, hz);
    g.addColorStop(0, "#01030f"); g.addColorStop(0.35, "#040c2e"); g.addColorStop(0.72, "#0b2266"); g.addColorStop(1, "#2556b0");
    bctx.fillStyle = g; bctx.fillRect(0, 0, W, H);
    // cloud: laid on in long dragged strokes, banked in strata low in the sky, the way a painter
    // scumbles thin colour across a dark ground. No round blobs.
    seed = 4242; bctx.globalCompositeOperation = "lighter"; bctx.lineCap = "round";
    for (let k = 0; k < 12; k++) {
      const cx = inset + rnd() * (W - inset), cy = hz * (0.22 + rnd() * 0.74), rw = W * (0.1 + rnd() * 0.22), rh = hz * (0.025 + rnd() * 0.06);
      const c = rnd() < 0.45 ? [58, 178, 214] : [72, 112, 232], tilt = (rnd() - 0.5) * 0.1;
      for (let j = 0; j < 52; j++) {
        const u = rnd() * 2 - 1, v = rnd() * 2 - 1; if (u * u + v * v > 1) continue;
        const x = cx + u * rw, y = cy + v * rh + u * rw * tilt, len = rw * (0.12 + rnd() * 0.55) * (1 - Math.abs(v) * 0.5);
        bctx.strokeStyle = rgba(rnd() < 0.15 ? [150, 200, 255] : c, 0.018 + rnd() * 0.045);
        bctx.lineWidth = 0.8 + rnd() * rh * (rnd() < 0.3 ? 0.9 : 0.25);
        bctx.beginPath(); bctx.moveTo(x - len / 2, y - len * tilt * 0.5);
        bctx.quadraticCurveTo(x + (rnd() - 0.5) * len * 0.3, y + (rnd() - 0.5) * rh * 0.6, x + len / 2, y + len * tilt * 0.5);
        bctx.stroke();
      }
    }
    // the tree's own teal light filling the sky behind it
    const halo = bctx.createRadialGradient(gp.x, hz * 0.62, 0, gp.x, hz * 0.62, Math.max(W, H) * 0.55);
    halo.addColorStop(0, "rgba(70,200,240,0.26)"); halo.addColorStop(0.4, "rgba(40,120,210,0.1)"); halo.addColorStop(1, "rgba(20,60,160,0)");
    bctx.fillStyle = halo; bctx.fillRect(0, 0, W, hz);
    paintDunes(hz, gp);
    // the surface of the painting itself: a sheet of brush marks laid over everything in soft light,
    // so the gradients underneath break into strokes the way paint does on a canvas
    if (!tex || tex.width !== Math.round(W) || tex.height !== Math.round(H)) tex = paintTexture(W, H, hz);
    bctx.globalCompositeOperation = "soft-light"; bctx.globalAlpha = 1;
    bctx.drawImage(tex, 0, 0, W, H);
    bctx.globalAlpha = 1; bctx.globalCompositeOperation = "source-over";
  }

  // Grey brushwork on neutral grey: lighter and darker marks only matter in soft-light. The sky gets long
  // flat horizontal drags; the sand gets short strokes that follow the wind ripple; the edges of the frame
  // get rougher, heavier marks, like the edge of a painted board. Painted once per window size.
  let tex = null;
  function paintTexture(w, h, hz) {
    const c = document.createElement("canvas"); c.width = Math.round(w); c.height = Math.round(h);
    const g = c.getContext("2d"); g.fillStyle = "rgb(128,128,128)"; g.fillRect(0, 0, w, h);
    seed = 31337; g.lineCap = "round";
    const n = Math.round((w * h) / 380);
    for (let k = 0; k < n; k++) {
      const x = rnd() * w, y = rnd() * h, sky = y < hz, edge = Math.max(0, 1 - Math.min(x, w - x, y, h - y) / (Math.min(w, h) * 0.12));
      // sky: broad, soft, low-contrast sweeps that curve with the wind; sand: short, firmer marks along the ripple
      const len = sky ? 40 + rnd() * 150 : 6 + rnd() * 34 * (0.4 + (y - hz) / (h - hz));
      const ang = sky ? Math.sin(x * 0.0021 + y * 0.0047) * 0.16 + (rnd() - 0.5) * 0.12 : Math.sin(x * 0.006 + y * 0.021) * 0.35 + (rnd() - 0.5) * 0.15;
      const v = sky ? 128 + (rnd() < 0.5 ? 1 : -1) * (25 + rnd() * 45) : rnd() < 0.5 ? 170 + rnd() * 70 : 20 + rnd() * 60;
      g.strokeStyle = `rgba(${v | 0},${v | 0},${v | 0},${(sky ? 0.035 + rnd() * 0.07 : 0.09 + rnd() * 0.2) * (1 + edge * 1.4)})`;
      g.lineWidth = (sky ? 4 + rnd() * 14 : 0.6 + rnd() * 2.2) * (1 + edge);
      const dx = Math.cos(ang) * len / 2, dy = Math.sin(ang) * len / 2;
      g.beginPath(); g.moveTo(x - dx, y - dy); g.quadraticCurveTo(x, y + (rnd() - 0.5) * 3, x + dx, y + dy); g.stroke();
    }
    // a scatter of dry flecks where the brush skipped
    for (let k = 0; k < n * 0.4; k++) {
      const v = rnd() < 0.5 ? 215 : 45; g.fillStyle = `rgba(${v},${v},${v},${0.12 + rnd() * 0.2})`;
      g.fillRect(rnd() * w, rnd() * h, 0.6 + rnd() * 1.6, 0.6 + rnd());
    }
    return c;
  }

  // Seven bands of dunes from the horizon to the bottom of the screen, nearer bands taller and wider.
  // Each is lit ice-white on its crest, falls to cobalt in its hollow, and is combed with wind ripples.
  function paintDunes(hz, gp) {
    const N = 6, depth = H - hz, step = 6;
    bctx.globalCompositeOperation = "source-over";
    for (let i = 0; i < N; i++) {
      const p = Math.pow((i + 1) / N, 1.5), yb = hz + depth * (0.02 + p * 1.0), amp = depth * (0.03 + 0.17 * p);
      const wl = (W - inset) * (0.16 + 0.5 * p) * (0.8 + 0.4 * ((i * 37) % 10) / 10), ph = i * 2.1, nearer = yb - amp * 0.5 > gp.y;
      const ridge = [];
      for (let x = inset - step; x <= W + step; x += step) {
        const a = (x / wl) * Math.PI * 2 + ph, s = 0.5 + 0.5 * Math.sin(a + 0.8 * Math.sin(a)); // skewed: sharp crest, long lee
        const s2 = 0.5 + 0.5 * Math.sin(a * 0.41 + ph * 1.3), s3 = Math.sin(a * 2.7 + i * 3) * 0.06;
        let y = yb - amp * (0.62 * s * s + 0.38 * s2 + s3);
        if (nearer) { const d = Math.abs(x - gp.x) / ((W - inset) * 0.09); if (d < 1) y = Math.max(y, gp.y + 6 - (gp.y + 6 - y) * d * d); }
        ridge.push([x, y]);
      }
      const top = Math.min(...ridge.map(r => r[1]));
      const lit = 0.85 * Math.min(1, p * 2.2);   // far sand sits in the mist; the middle distance catches the most light                       // far sand catches the horizon glow
      const fill = bctx.createLinearGradient(0, top, 0, top + amp * 2.6 + 30);
      fill.addColorStop(0, rgba(mix(SAND_MID, SAND_LIT, lit), 1));
      fill.addColorStop(0.35, rgba(SAND_MID, 1));
      fill.addColorStop(1, rgba(SAND_DEEP, 1));
      const body = new Path2D(); body.moveTo(inset, H); ridge.forEach(([x, y]) => body.lineTo(x, y)); body.lineTo(W, H); body.closePath();
      bctx.fillStyle = fill; bctx.fill(body);
      // then the sand is laid on in strokes over that wash: broad, flat, slightly off-colour, dragged
      // along the dune, lighter near the crest and sinking to cobalt below, so no band is one clean gradient
      bctx.save(); bctx.clip(body); seed = 500 + i * 13; bctx.lineCap = "round";
      const strokes = Math.round((90 + p * 260) * (W - inset) / 1400), span = amp * 2.4 + 30;
      for (let j = 0; j < strokes; j++) {
        const x = inset + rnd() * (W - inset), k = Math.max(0, Math.min(ridge.length - 2, Math.round((x - inset + step) / step)));
        const r0 = ridge[k], r1 = ridge[k + 1], v = rnd() ** 1.4, y = r0[1] + 2 + v * span;
        const ang = Math.atan2(r1[1] - r0[1], step) * (1 - v) + (rnd() - 0.5) * 0.06, len = (18 + rnd() * 110) * (0.4 + p);
        const col = v < 0.3 ? mix(SAND_LIT, SAND_MID, v / 0.3 + rnd() * 0.3) : mix(SAND_MID, SAND_DEEP, (v - 0.3) / 0.7 + (rnd() - 0.5) * 0.3);
        const hue = rnd() < 0.18 ? [col[0] - 18, col[1] + 10, col[2] + 6] : col;   // a few strokes lean teal
        bctx.strokeStyle = rgba(hue, (0.07 + rnd() * 0.16) * (v < 0.3 ? lit + 0.25 : 1));
        bctx.lineWidth = (1.5 + rnd() * 6) * (0.4 + p);
        const dx = Math.cos(ang) * len / 2, dy = Math.sin(ang) * len / 2;
        bctx.beginPath(); bctx.moveTo(x - dx, y - dy); bctx.quadraticCurveTo(x, y + (rnd() - 0.5) * 4 * p, x + dx, y + dy); bctx.stroke();
      }
      bctx.restore();
      // light and shade by slope: faces turned toward the tree glow, lee faces fall into cobalt.
      // One horizontal gradient per layer carries the shading, so it costs a single fill.
      const band = new Path2D(); band.moveTo(ridge[0][0], ridge[0][1]);
      ridge.forEach(([x, y]) => band.lineTo(x, y));
      for (let k = ridge.length - 1; k >= 0; k--) band.lineTo(ridge[k][0], ridge[k][1] + amp * 1.4 + 12);
      band.closePath();
      const shade = bctx.createLinearGradient(inset - step, 0, W + step, 0), glow = bctx.createLinearGradient(inset - step, 0, W + step, 0);
      ridge.forEach(([x, y], k) => {
        const n = ridge[Math.min(ridge.length - 1, k + 1)], m = ridge[Math.max(0, k - 1)];
        const slope = (n[1] - m[1]) / (2 * step) * Math.tanh((x - gp.x) / ((W - inset) * 0.06)) * (W / (amp * 18 + 1)); // facing the tree is negative
        const u = (x - inset + step) / (W - inset + 2 * step);
        shade.addColorStop(Math.max(0, Math.min(1, u)), rgba(SAND_DEEP, Math.max(0, Math.min(0.7, slope * 0.5))));
        glow.addColorStop(Math.max(0, Math.min(1, u)), rgba(SAND_LIT, Math.max(0, Math.min(0.28, -slope * 0.22))));
      });
      bctx.fillStyle = shade; bctx.fill(band);
      bctx.globalCompositeOperation = "lighter"; bctx.fillStyle = glow; bctx.fill(band); bctx.globalCompositeOperation = "source-over";
      // a bright line of moonlight along the crest
      // the crest is drawn twice, a loaded stroke and a dry one, both broken where the brush lifted
      const crest = new Path2D(); ridge.forEach(([x, y], k) => (k ? crest.lineTo(x, y) : crest.moveTo(x, y)));
      const sc = 0.7 + p * 1.4;
      bctx.setLineDash(DASH[i % 3].map(v => v * sc * 2.2)); bctx.lineDashOffset = i * 53;
      bctx.strokeStyle = rgba(SAND_LIT, 0.42 * lit * Math.min(1, p * 3)); bctx.lineWidth = 0.7 + p * 1.3; bctx.stroke(crest);
      bctx.setLineDash(DASH[(i + 1) % 3].map(v => v * sc)); bctx.lineDashOffset = i * 17;
      bctx.save(); bctx.translate(0, 1.5 + p * 2);
      bctx.strokeStyle = rgba(SAND_LIT, 0.16 * lit); bctx.lineWidth = 0.5 + p * 0.5; bctx.stroke(crest); bctx.restore();
      // wind ripples combed down the slope, following the crest: uneven weights, broken runs
      const lines = 6 + Math.round(p * 18), gap = 2 + p * 5.5;
      for (let k = 1; k <= lines; k++) {
        const lightRow = k % 2 || k % 5 === 0;
        bctx.strokeStyle = rgba(lightRow ? SAND_LIT : SAND_DEEP, (lightRow ? 0.12 : 0.15) * (1 - k / (lines + 3)) * (0.7 + ((k * 13) % 7) / 10));
        bctx.lineWidth = (0.35 + ((k * 7) % 5) * 0.22) * (0.7 + p * 0.9);
        bctx.setLineDash(DASH[(k + i) % 3].map(v => v * sc)); bctx.lineDashOffset = k * 41 + i * 11;
        bctx.beginPath();
        ridge.forEach(([x, y], n) => {
          const yy = y + k * gap * (1 + k * 0.04) + Math.sin(x * (0.009 / (0.4 + p)) + k * 0.9 + i) * gap * (0.8 + k * 0.15);
          n ? bctx.lineTo(x, yy) : bctx.moveTo(x, yy);
        });
        bctx.stroke();
      }
      bctx.setLineDash([]);
      // flecks of moonlight caught on the crest and just below it, placed by hand (well, by seed)
      seed = 900 + i * 7; bctx.lineCap = "round";
      for (let k = 2; k < ridge.length - 2; k++) {
        if (rnd() > 0.16 + p * 0.1) continue;
        const [x, y] = ridge[k], n = ridge[k + 1], len = 2 + rnd() * 9 * (0.5 + p), dy = rnd() * gap * 2.5;
        const ang = Math.atan2(n[1] - y, n[0] - x);
        bctx.strokeStyle = rgba(rnd() < 0.2 ? [255, 255, 255] : SAND_LIT, (0.12 + rnd() * 0.3) * lit);
        bctx.lineWidth = 0.5 + rnd() * (0.6 + p);
        bctx.beginPath(); bctx.moveTo(x, y + dy); bctx.lineTo(x + Math.cos(ang) * len, y + dy + Math.sin(ang) * len); bctx.stroke();
      }
    }
    // the far edge of the sand is never a ruled line: a band of haze sits on it, and a few ragged wisps
    // drag across it at uneven heights
    bctx.globalCompositeOperation = "source-over";
    const haze = bctx.createLinearGradient(0, hz - 44, 0, hz + 40);
    haze.addColorStop(0, "rgba(60,104,206,0)"); haze.addColorStop(0.5, "rgba(66,108,206,0.62)"); haze.addColorStop(1, "rgba(70,116,214,0)");
    bctx.fillStyle = haze; bctx.fillRect(inset, hz - 44, W - inset, 84);
    seed = 777; bctx.lineCap = "round";
    for (let k = 0; k < 70; k++) {
      const x = inset + rnd() * (W - inset), y = hz - 18 + rnd() * 36, len = 30 + rnd() * 160;
      bctx.strokeStyle = rgba(rnd() < 0.5 ? SAND_LIT : [60, 100, 200], 0.05 + rnd() * 0.12); bctx.lineWidth = 1 + rnd() * 4;
      bctx.beginPath(); bctx.moveTo(x, y); bctx.quadraticCurveTo(x + len / 2, y + (rnd() - 0.5) * 5, x + len, y + (rnd() - 0.5) * 3); bctx.stroke();
    }
    // mist along the horizon, brightest under the tree
    bctx.globalCompositeOperation = "lighter";
    const mist = bctx.createLinearGradient(0, hz - 70, 0, hz + depth * 0.2);
    mist.addColorStop(0, "rgba(120,190,255,0)"); mist.addColorStop(0.45, "rgba(150,210,255,0.2)"); mist.addColorStop(1, "rgba(150,210,255,0)");
    bctx.fillStyle = mist; bctx.fillRect(inset, hz - 70, W - inset, depth * 0.2 + 70);
    const pool = bctx.createRadialGradient(gp.x, gp.y, 0, gp.x, gp.y, (W - inset) * 0.45);
    pool.addColorStop(0, "rgba(200,245,255,0.3)"); pool.addColorStop(0.25, "rgba(110,200,255,0.12)"); pool.addColorStop(1, "rgba(60,120,230,0)");
    bctx.fillStyle = pool; bctx.fillRect(0, 0, W, H);
    // the sand falls into deep blue toward the corners, away from the tree
    bctx.globalCompositeOperation = "source-over";
    const fall = bctx.createRadialGradient(gp.x, gp.y, Math.min(W, H) * 0.15, gp.x, gp.y, Math.max(W, H) * 0.95);
    fall.addColorStop(0, "rgba(3,8,30,0)"); fall.addColorStop(0.6, "rgba(3,8,30,0.4)"); fall.addColorStop(1, "rgba(2,5,20,0.8)");
    bctx.fillStyle = fall; bctx.fillRect(0, hz, W, H - hz);
    const left = bctx.createLinearGradient(inset, 0, inset + (W - inset) * 0.55, 0);
    left.addColorStop(0, "rgba(1,4,18,0.62)"); left.addColorStop(1, "rgba(1,4,18,0)");
    bctx.fillStyle = left; bctx.fillRect(inset, 0, (W - inset) * 0.55, H);
  }

  // ---------- grow the tree of lightning in 3D ----------
  function grow() {
    seed = 1987; segs = []; tips = []; mains = [];
    const root = { p: [0, 0, 0], parent: null, level: 0 };
    const trunkTop = { p: [0, 330, 0], parent: root, level: 0, stream: null };
    trunk = addSeg(root, trunkTop, 52, "trunk");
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
      const path = new Path2D();
      for (const pr of b.polys) { path.moveTo(pr[0].x, pr[0].y); for (let i = 1; i < pr.length; i++) path.lineTo(pr[i].x, pr[i].y); }
      for (const [lw, a, col] of [[w * 6 + 2, 0.022 * fade, glow], [w * 2.4 + 0.6, 0.1 * fade, glow], [Math.max(0.6, w * 0.7), Math.min(1, 0.85 * fade), focus ? CORE : CYAN]]) {
        ctx.strokeStyle = rgba(col, a); ctx.lineWidth = lw; ctx.stroke(path);
      }
      // dry brush: on the heavier limbs, two broken hair-lines drag beside the core, offset either way,
      // so a limb reads as a stroke of paint with ragged edges rather than a clean vector
      if (b.tb >= 1) {
        const o = Math.max(0.8, w * 0.55);
        ctx.setLineDash(BRISTLE.map(v => v * (0.6 + w * 0.25)));
        for (const [dx, dy, off, a] of [[o, -o * 0.6, 0, 0.32], [-o * 0.8, o * 0.5, 7, 0.22]]) {
          ctx.save(); ctx.translate(dx, dy); ctx.lineDashOffset = off + b.band * 3;
          ctx.strokeStyle = rgba(FILAMENT, a * fade); ctx.lineWidth = 0.55; ctx.stroke(path); ctx.restore();
        }
        ctx.setLineDash([]);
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
    for (const [k, a, col] of focus ? [[1.5, 0.5, FILAMENT], [0.9, 0.95, CORE], [0.45, 1, [255, 255, 255]]] : [[1.2, 0.22, CYAN], [0.5, 0.4, CYAN]]) {
      ctx.strokeStyle = rgba(col, a * breathe); ctx.lineWidth = w * k; ctx.beginPath();
      pr.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.stroke();
      ctx.shadowBlur = 0;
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
  function spawnBolt() {
    const tip = tips[(Math.random() * tips.length) | 0]; if (!tip) return;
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
    if (focus && !reduced && t > nextBolt) { spawnBolt(); nextBolt = t + 2500 + Math.random() * 4500; }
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
    if (reduced || !tips.length) return;
    const want = focus ? 150 : 70;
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
    ctx.globalCompositeOperation = "source-over";
    ctx.font = "italic 15px 'Times New Roman', 'Liberation Serif', Times, serif"; ctx.textAlign = "center"; ctx.shadowColor = "rgba(0,0,0,.9)"; ctx.shadowBlur = 8;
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
    // a slip of paper, not a pill: square, near-black, with one ruled line in the stream's colour along its top
    ctx.fillStyle = "rgba(2,6,22,0.92)"; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = rgba(STREAM[tip.stream].color, 0.7); ctx.fillRect(x, y, w * 0.62, 1); ctx.fillRect(x + w * 0.66, y, w * 0.22, 1);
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
