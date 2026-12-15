// The cosmos: the space behind Ferminal. One WebGL canvas draws three drifting layers of glowing
// orbs, each layer a sheet that ripples as it flows, over a deep blue-black sky with a slow spiral
// galaxy; a second pass draws the galaxy's stars as points. Your day sets the mood: gains warm and
// brighten the whole sky toward teal, drawdowns dim it toward rose. New information sends a ripple
// through the sheets. If WebGL is missing the page keeps a plain gradient (data-cosmos="off").
const Cosmos = (() => {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const QUAD_VS = `attribute vec2 aPos; void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;
  const SKY_FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 uRes; uniform float uTime, uMood, uLayers, uPulseS, uPulseT;
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec3 orbs(vec2 uv, float t, float scale, float speed, float seed) {
  vec2 p = uv * scale;
  p.y += sin(p.x * 0.5 + t * speed + seed) * 0.45 + sin(p.x * 1.3 - t * speed * 0.6 + seed * 2.0) * 0.15;
  p.x += t * speed * 0.4;
  vec2 id = floor(p), f = fract(p);
  vec3 col = vec3(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 o = vec2(float(i), float(j)), cid = id + o;
      float r = h21(cid + seed);
      vec2 c = o + 0.5 + (vec2(h21(cid + 1.7 + seed), h21(cid + 9.2 + seed)) - 0.5) * 0.6 - f;
      float rad = 0.07 + 0.15 * r * r, d = length(c);
      float core = smoothstep(rad, rad * 0.25, d);
      float glow = exp(-d * d / (rad * rad * 7.0)) * 0.4;
      float tw = 0.65 + 0.35 * sin(t * (0.4 + r) + r * 40.0);
      vec3 hue = mix(mix(vec3(0.62, 0.52, 1.0), vec3(0.35, 0.85, 1.0), step(0.55, r)), vec3(1.0, 0.62, 0.78), step(0.86, r));
      col += hue * (core * 0.8 + glow) * tw;
    }
  }
  return col;
}
void main() {
  vec2 uv = (gl_FragCoord.xy * 2.0 - uRes) / min(uRes.x, uRes.y);
  float t = uTime;
  vec3 sky = mix(vec3(0.016, 0.018, 0.045), vec3(0.03, 0.025, 0.085), smoothstep(-1.0, 1.0, uv.y));
  // the galaxy: a slow spiral, off to one side so the workspace sits across its dust
  vec2 g = uv - vec2(0.55, 0.12);
  float r = length(g), a = atan(g.y, g.x);
  float arms = pow(0.5 + 0.5 * cos(2.0 * (a - log(r + 0.05) * 3.2) + t * 0.03), 3.0);
  vec3 tint = mix(vec3(0.62, 0.5, 1.0), mix(vec3(1.0, 0.45, 0.62), vec3(0.3, 0.95, 0.8), smoothstep(-1.0, 1.0, uMood)), abs(uMood) * 0.7);
  sky += tint * arms * exp(-r * 1.25) * 0.5 + tint * exp(-r * 5.0) * 0.55;
  vec3 col = sky;
  vec3 layer;
  for (int l = 0; l < 3; l++) {
    if (float(l) >= uLayers) break;
    float fl = float(l);
    layer = orbs(uv + vec2(fl * 3.1, fl * 1.3), t, 2.2 + fl * 1.7, 0.18 + fl * 0.1, 3.0 + fl * 11.0);
    col += layer * mix(0.62, 0.28, fl / 2.0) * mix(vec3(1.0), tint * 1.3, abs(uMood) * 0.35);
  }
  float rd = (length(uv - vec2(0.2, 0.0)) - uPulseT * 1.1) * 2.6;
  float ripple = uPulseS * exp(-uPulseT / 1.5) * exp(-rd * rd);
  col += tint * ripple * 0.5;
  col *= 0.82 + 0.28 * uMood;
  gl_FragColor = vec4(col, 1.0);
}`;
  const STAR_VS = `
attribute vec3 aSeed; uniform vec2 uRes; uniform float uTime, uDpr;
varying float vA;
void main() {
  float r = 0.06 + aSeed.y * 1.5;
  float ang = aSeed.x * 6.2831 + uTime * 0.045 / (0.25 + r);
  vec2 p = vec2(cos(ang) * r, sin(ang) * r * 0.55);
  p = vec2(p.x * 0.8 - p.y * 0.35, p.x * 0.35 + p.y * 0.8) + vec2(0.55, 0.12);
  vec2 s = vec2(uRes.y / uRes.x, 1.0) * (uRes.x > uRes.y ? 1.0 : uRes.x / uRes.y);
  float m = min(uRes.x, uRes.y);
  gl_Position = vec4(p * m / uRes, 0.0, 1.0);
  gl_PointSize = (1.2 + aSeed.z * 2.8) * uDpr;
  vA = (0.35 + 0.65 * aSeed.z) * exp(-r * 0.6);
}`;
  const STAR_FS = `
precision mediump float;
uniform float uMood; varying float vA;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.0, d) * vA;
  vec3 tint = mix(vec3(0.85, 0.82, 1.0), mix(vec3(1.0, 0.7, 0.8), vec3(0.7, 1.0, 0.92), smoothstep(-1.0, 1.0, uMood)), abs(uMood) * 0.6);
  gl_FragColor = vec4(tint * a, a);
}`;

  let canvas, gl, skyP, starP, quadBuf, starBuf, starCount = 0;
  let mood = 0, moodTarget = 0, layers = 3, quality = "high", pulseS = 0, pulseAt = -99;
  let raf = 0, lost = false, off = false, t0 = performance.now(), last = 0, dpr = 1, ready = false;
  let probe = [], probed = false, stat = { frames: 0 };

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const now = () => (performance.now() - t0) / 1000;

  function compile(type, src) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  function program(vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs)); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }
  function build() {
    skyP = program(QUAD_VS, SKY_FS); starP = program(STAR_VS, STAR_FS);
    quadBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    starBuf = gl.createBuffer(); fillStars();
    ready = true;
  }
  function fillStars() {
    starCount = quality === "high" ? 3600 : 1700;
    const d = new Float32Array(starCount * 3);
    let s = 7;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < starCount; i++) { d[i * 3] = rnd(); d[i * 3 + 1] = Math.pow(rnd(), 1.6); d[i * 3 + 2] = rnd(); }
    gl.bindBuffer(gl.ARRAY_BUFFER, starBuf); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW);
  }
  function fit() {
    if (!canvas) return;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  }
  function draw(time) {
    if (!ready || lost) return;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.disable(gl.BLEND);
    gl.useProgram(skyP);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    const ap = gl.getAttribLocation(skyP, "aPos"); gl.enableVertexAttribArray(ap); gl.vertexAttribPointer(ap, 2, gl.FLOAT, false, 0, 0);
    const u = (p, n) => gl.getUniformLocation(p, n);
    gl.uniform2f(u(skyP, "uRes"), canvas.width, canvas.height);
    gl.uniform1f(u(skyP, "uTime"), time); gl.uniform1f(u(skyP, "uMood"), mood); gl.uniform1f(u(skyP, "uLayers"), layers);
    gl.uniform1f(u(skyP, "uPulseS"), pulseS); gl.uniform1f(u(skyP, "uPulseT"), Math.max(0, time - pulseAt));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(starP);
    gl.bindBuffer(gl.ARRAY_BUFFER, starBuf);
    const as = gl.getAttribLocation(starP, "aSeed"); gl.enableVertexAttribArray(as); gl.vertexAttribPointer(as, 3, gl.FLOAT, false, 0, 0);
    gl.uniform2f(u(starP, "uRes"), canvas.width, canvas.height);
    gl.uniform1f(u(starP, "uTime"), time); gl.uniform1f(u(starP, "uDpr"), dpr); gl.uniform1f(u(starP, "uMood"), mood);
    gl.drawArrays(gl.POINTS, 0, starCount);
    gl.disableVertexAttribArray(as); gl.disableVertexAttribArray(ap);
    stat.frames++;
  }
  function frame(ts) {
    raf = 0;
    if (lost || off || document.hidden) return;
    const dt = last ? Math.min(0.1, (ts - last) / 1000) : 0.016; last = ts;
    mood += (moodTarget - mood) * (1 - Math.exp(-dt / 0.7));
    // a slow machine drops to the lighter sky after its first 90 frames, and to none if that is still too slow
    if (!probed && stat.frames > 5) {
      probe.push(dt * 1000);
      if (probe.length >= 90) {
        const slow = probe.reduce((a, b) => a + b, 0) / probe.length > 24;
        probe = [];
        if (!slow) probed = true;
        else if (quality === "high") setQuality("low");   // measure again at the lighter setting
        else { turnOff(); return; }                        // still too slow: leave the page on its gradient
      }
    }
    draw(now());
    raf = requestAnimationFrame(frame);
  }
  function turnOff() {
    off = true; if (raf) cancelAnimationFrame(raf); raf = 0;
    document.documentElement.dataset.cosmos = "off";
  }
  function start() {
    if (off) return;
    if (reduced) { fit(); draw(30); return; }
    if (!raf && !lost && !document.hidden) { last = 0; raf = requestAnimationFrame(frame); }
  }
  function redrawStatic() { if (reduced) { mood = moodTarget; fit(); draw(30); } }

  function init(c) {
    canvas = c;
    try {
      gl = c.getContext("webgl", { antialias: false, alpha: false, powerPreference: "high-performance", failIfMajorPerformanceCaveat: true });
      if (!gl) throw new Error("no webgl");
      build();
    } catch (e) {
      document.documentElement.dataset.cosmos = "off";
      return false;
    }
    document.documentElement.dataset.cosmos = "on";
    fit();
    addEventListener("resize", () => { fit(); redrawStatic(); });
    document.addEventListener("visibilitychange", () => { if (document.hidden) { if (raf) cancelAnimationFrame(raf); raf = 0; } else start(); });
    c.addEventListener("webglcontextlost", e => { e.preventDefault(); lost = true; if (raf) cancelAnimationFrame(raf); raf = 0; });
    c.addEventListener("webglcontextrestored", () => { lost = false; try { build(); fit(); start(); } catch (e) { document.documentElement.dataset.cosmos = "off"; } });
    start();
    return true;
  }
  function setMood(m) { moodTarget = clamp(+m || 0, -1, 1); redrawStatic(); }
  function pulse(strength = 0.6) { if (reduced) return; pulseS = clamp(strength, 0, 1); pulseAt = now(); }
  function setQuality(q) {
    quality = q === "low" ? "low" : "high"; layers = quality === "low" ? 2 : 3;
    if (ready && !lost) fillStars();
    redrawStatic();
  }
  function destroy() {
    if (raf) cancelAnimationFrame(raf); raf = 0; ready = false;
    if (gl) { gl.deleteProgram(skyP); gl.deleteProgram(starP); gl.deleteBuffer(quadBuf); gl.deleteBuffer(starBuf); }
    delete document.documentElement.dataset.cosmos;
  }

  return { init, setMood, pulse, setQuality, destroy };
})();
