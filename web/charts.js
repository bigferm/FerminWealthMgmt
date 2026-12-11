// Tiny dependency-free SVG charts, so the hub works fully offline.
const Charts = (() => {
  const NS = "http://www.w3.org/2000/svg";
  const el = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
  const PALETTE = ["#ffb224", "#5aa9ff", "#2bd486", "#a78bfa", "#ff7ab6", "#4fd1c5", "#f6e05e", "#ff8a4c"];

  function line(container, points, { height = 220, color, fill = true, yFormat = v => v.toFixed(0), label = "Line chart" } = {}) {
    container.innerHTML = "";
    if (!points.length) { container.innerHTML = '<div class="empty">No data to chart yet.</div>'; return; }
    const w = container.clientWidth || 600, h = height, pad = { l: 8, r: 56, t: 10, b: 20 };
    const ys = points.map(p => p.y), min = Math.min(...ys), max = Math.max(...ys), span = max - min || 1;
    const up = ys[ys.length - 1] >= ys[0];
    const c = color || (up ? "#2bd486" : "#ff5468");
    const x = i => pad.l + (i / Math.max(points.length - 1, 1)) * (w - pad.l - pad.r);
    const y = v => pad.t + (1 - (v - min) / span) * (h - pad.t - pad.b);
    const first = points[0], last = points[points.length - 1];
    const svg = el("svg", { width: w, height: h, viewBox: `0 0 ${w} ${h}`, role: "img", tabindex: 0,
      "aria-label": `${label}, from ${first.x} to ${last.x}: ${yFormat(first.y)} to ${yFormat(last.y)}, low ${yFormat(min)}, high ${yFormat(max)}. Use the left and right arrow keys to read values.` });
    const id = "g" + Math.random().toString(36).slice(2);
    const defs = el("defs"), grad = el("linearGradient", { id, x1: 0, x2: 0, y1: 0, y2: 1 });
    grad.append(el("stop", { offset: "0%", "stop-color": c, "stop-opacity": .28 }), el("stop", { offset: "100%", "stop-color": c, "stop-opacity": 0 }));
    defs.append(grad); svg.append(defs);
    for (let i = 0; i <= 3; i++) {
      const v = min + (span * i) / 3, yy = y(v);
      svg.append(el("line", { x1: pad.l, x2: w - pad.r, y1: yy, y2: yy, stroke: "rgba(140,190,255,.14)", "stroke-dasharray": "2 4" }));
      const t = el("text", { x: w - pad.r + 6, y: yy + 3 }); t.textContent = yFormat(v); svg.append(t);
    }
    const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.y).toFixed(1)}`).join("");
    if (fill) svg.append(el("path", { d: `${d}L${x(points.length - 1)},${h - pad.b}L${x(0)},${h - pad.b}Z`, fill: `url(#${id})` }));
    svg.append(el("path", { d, fill: "none", stroke: c, "stroke-width": 1.6, "stroke-linejoin": "round" }));
    [0, Math.floor(points.length / 2), points.length - 1].forEach(i => {
      const t = el("text", { x: Math.min(Math.max(x(i) - 24, 0), w - pad.r - 50), y: h - 4 }); t.textContent = points[i].x; svg.append(t);
    });
    // hover crosshair
    const cross = el("line", { y1: pad.t, y2: h - pad.b, stroke: "#7a8696", visibility: "hidden" });
    const dot = el("circle", { r: 3.5, fill: c, visibility: "hidden" });
    const tip = el("text", { x: pad.l + 4, y: pad.t + 10, visibility: "hidden" }); tip.style.fill = "#d8dee6";
    svg.append(cross, dot, tip);
    let at = points.length - 1;
    const show = i => {
      at = Math.max(0, Math.min(points.length - 1, i));
      const p = points[at], xi = x(at);
      cross.setAttribute("x1", xi); cross.setAttribute("x2", xi); dot.setAttribute("cx", xi); dot.setAttribute("cy", y(p.y));
      tip.textContent = `${p.x}   ${yFormat(p.y)}`;
      [cross, dot, tip].forEach(n => n.setAttribute("visibility", "visible"));
    };
    const hide = () => [cross, dot, tip].forEach(n => n.setAttribute("visibility", "hidden"));
    svg.addEventListener("mousemove", e => { const r = svg.getBoundingClientRect(); show(Math.round(((e.clientX - r.left - pad.l) / (w - pad.l - pad.r)) * (points.length - 1))); });
    svg.addEventListener("mouseleave", () => { if (document.activeElement !== svg) hide(); });
    svg.addEventListener("focus", () => show(at));
    svg.addEventListener("blur", hide);
    svg.addEventListener("keydown", e => {
      const d = { ArrowLeft: -1, ArrowRight: 1, Home: -1e9, End: 1e9, PageUp: -10, PageDown: 10 }[e.key];
      if (d) { e.preventDefault(); e.stopPropagation(); show(at + d); }
    });
    container.append(svg);
  }

  function donut(container, slices, { size = 170, thickness = 22, center = "", label = "" } = {}) {
    container.innerHTML = "";
    const total = slices.reduce((a, s) => a + s.value, 0) || 1, r = size / 2 - thickness / 2, C = 2 * Math.PI * r;
    const svg = el("svg", { width: size, height: size, viewBox: `0 0 ${size} ${size}`, role: "img",
      "aria-label": `${label || "Allocation"}: ${slices.map(s => `${s.label || "slice"} ${Math.round((s.value / total) * 100)}%`).join(", ")}` });
    let off = 0;
    slices.forEach((s, i) => {
      const len = (s.value / total) * C;
      svg.append(el("circle", { cx: size / 2, cy: size / 2, r, fill: "none", stroke: s.color || PALETTE[i % PALETTE.length],
        "stroke-width": thickness, "stroke-dasharray": `${Math.max(len - 2, 0)} ${C}`, "stroke-dashoffset": -off,
        transform: `rotate(-90 ${size / 2} ${size / 2})` }));
      off += len;
    });
    const t = el("text", { x: size / 2, y: size / 2 + 5, "text-anchor": "middle" }); t.textContent = center;
    t.style.cssText = "fill:#d8dee6;font:600 14px var(--mono)"; svg.append(t);
    container.append(svg);
  }

  function bars(container, rows, { height = 160, color = "#ffd27a", label = "Bar chart" } = {}) {
    container.innerHTML = "";
    if (!rows.length) { container.innerHTML = '<div class="empty">No data to chart yet.</div>'; return; }
    const w = container.clientWidth || 400, max = Math.max(...rows.map(r => Math.abs(r.value))) || 1, bw = w / rows.length;
    const svg = el("svg", { width: w, height, viewBox: `0 0 ${w} ${height}`, role: "img", "aria-label": `${label}: ${rows.length} bars, highest ${rows.reduce((a, r) => r.value > a.value ? r : a).label}` });
    rows.forEach((r, i) => {
      const bh = (Math.abs(r.value) / max) * (height - 30);
      svg.append(el("rect", { x: i * bw + 4, y: height - 18 - bh, width: Math.max(bw - 8, 2), height: bh, rx: 2, fill: r.color || color }));
      const t = el("text", { x: i * bw + bw / 2, y: height - 4, "text-anchor": "middle" }); t.textContent = r.label; svg.append(t);
    });
    container.append(svg);
  }

  return { line, donut, bars, PALETTE };
})();
