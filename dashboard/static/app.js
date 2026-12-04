/* VAHAN Registrations Explorer — vanilla JS, SVG charts, no dependencies */

const NS = "http://www.w3.org/2000/svg";
const PALETTE = ["#2dd4bf", "#60a5fa", "#f472b6", "#fbbf24", "#a78bfa", "#34d399",
  "#fb7185", "#38bdf8", "#facc15", "#c084fc", "#4ade80", "#fda4af", "#93c5fd", "#fdba74",
  "#5eead4", "#d8b4fe", "#fca5a5", "#86efac", "#fcd34d", "#a5b4fc"];

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const state = {
  fmt: "in",
  meta: null,
  rtos: [],
  scope: { state: "RJ", rto: "14" },
  series: null,
  filtered: null,
  drill: null,
  metric: "annual",
  log: false,
  range: null,
  selectedYear: null,
  breakdown: null,
  dim: "vehicleClasses",
  topN: 8,
  compMode: "abs",
  hidden: new Set(),
  compare: [],
  compareOn: false,
  sortKey: "year",
  sortDir: -1,
  tableQuery: "",
};

/* ------------------------------------------------------------------ utils */
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const sum = arr => arr.reduce((a, b) => a + b, 0);
const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function fmtCompact(n) {
  if (n == null || isNaN(n)) return "–";
  const a = Math.abs(n);
  if (state.fmt === "plain") return Math.round(n).toLocaleString("en-IN");
  if (a >= 1e7) return (n / 1e7).toFixed(2).replace(/\.00$/, "") + " Cr";
  if (a >= 1e5) return (n / 1e5).toFixed(2).replace(/\.?0+$/, "") + " L";
  if (a >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "k";
  return String(Math.round(n));
}
const fmtInt = n => (n == null || isNaN(n)) ? "–" : Math.round(n).toLocaleString("en-IN");
const fmtPct = (v, d = 1) => (v == null || !isFinite(v)) ? "–" : (v >= 0 ? "+" : "") + v.toFixed(d) + "%";

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add("hidden"), 2400);
}

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") n.className = v;
    else if (k === "html") n.innerHTML = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (v != null) n.setAttribute(k, v);
  }
  kids.flat().forEach(k => k != null && n.append(k.nodeType ? k : document.createTextNode(k)));
  return n;
}
function svgEl(tag, attrs = {}) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
  return n;
}
async function api(path, params) {
  const q = new URLSearchParams(params || {}).toString();
  const r = await fetch(path + (q ? "?" + q : ""));
  const d = await r.json();
  if (!r.ok || d.error) throw new Error(d.error || r.statusText);
  return d;
}
function niceStep(span, target = 5) {
  const raw = span / target;
  if (!isFinite(raw) || raw <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / p;
  const m = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return m * p;
}
function yearTicks(y0, y1) {
  const span = y1 - y0;
  const steps = [1, 2, 5, 10, 20, 25, 50, 100];
  const step = steps.find(s => span / s <= 9) || 100;
  const out = [];
  for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) out.push(y);
  return out;
}

/* --------------------------------------------------------------- derived */
const srcYears = () => (state.drill && state.filtered) ? state.filtered.years : (state.series ? state.series.years : {});
const currentYears = () => Object.keys(srcYears()).map(Number).sort((a, b) => a - b);
const currentCounts = () => srcYears();
function inRange(years) {
  if (!state.range) return years;
  const [a, b] = state.range;
  return years.filter(y => y >= a && y <= b);
}
function cumulativeSeries(years, counts) { let r = 0; return years.map(y => (r += counts[y] || 0)); }
function yoySeries(years, counts) {
  return years.map((y, i) => i === 0 ? null : (counts[y - 1] ? (counts[y] - counts[y - 1]) / counts[y - 1] * 100 : null));
}

/* ------------------------------------------------------------------ KPIs */
function renderKPIs() {
  const years = currentYears();
  if (!years.length || !state.series) return;
  const counts = currentCounts();
  const now = years[years.length - 1];
  const total = state.drill && state.filtered ? state.filtered.total : state.series.total;
  const lastFull = now - 1;
  const ytd = counts[now] || 0, lf = counts[lastFull] || 0, prev = counts[lastFull - 1] || 0;
  const yoy = prev ? (lf - prev) / prev * 100 : null;
  const base = Math.max(years[0], lastFull - 10);
  const cagr = (lastFull - base) > 0 && counts[base] > 0
    ? (Math.pow(counts[lastFull] / counts[base], 1 / (lastFull - base)) - 1) * 100 : null;

  let peak = years[0], peakV = 0;
  years.filter(y => y < now).forEach(y => { if (counts[y] > peakV) { peakV = counts[y]; peak = y; } });

  const host = $("#kpis");
  host.innerHTML = "";
  const card = (label, value, sub, cls = "", accent = false) => el("div", { class: "kpi" + (accent ? " accent" : "") },
    el("div", { class: "k-label" }, label),
    el("div", { class: "k-val" }, value),
    el("div", { class: "k-sub " + cls, html: sub }));

  host.append(
    card("Registered vehicles", fmtCompact(total),
      state.drill ? `filtered to ${escapeHtml(state.drill.value)}`
        : `as on ${new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}`, "", true),
    card(`${now} so far`, fmtCompact(ytd), lf ? `YTD, already ${(ytd / lf * 100).toFixed(0)}% of full ${lastFull}` : "year-to-date"),
    card(`${lastFull} full year`, fmtCompact(lf), yoy == null ? "no prior year" : `<span class="${yoy >= 0 ? "up" : "down"}">${fmtPct(yoy)}</span> vs ${lastFull - 1}`),
    card("10-year CAGR", cagr == null ? "–" : fmtPct(cagr), `${base} → ${lastFull}`, cagr >= 0 ? "up" : "down"),
    card("Peak year", String(peak), `${fmtCompact(peakV)} registrations`),
    card("Years on record", String(years.length), `years with data · ${years[0]}–${now}`),
  );
}

/* ------------------------------------------------------------- main chart */
function drawMain() {
  const host = $("#mainChart");
  if (!state.series) return;
  host.innerHTML = "";
  const years = inRange(currentYears());
  if (!years.length) return;
  const counts = currentCounts();

  const W = host.clientWidth || 820, H = host.clientHeight || 320;
  const M = { t: 14, r: 18, b: 26, l: 64 };
  const iw = W - M.l - M.r, ih = H - M.t - M.b;
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}` });
  host.append(svg);
  const g = svgEl("g", { transform: `translate(${M.l},${M.t})` });
  svg.append(g);

  const compareMode = state.compare.length > 0;
  const seriesList = compareMode
    ? state.compare.map((c, i) => {
      const map = {};
      Object.entries(c.years).forEach(([k, v]) => map[+k] = v);
      let run = 0;
      return {
        name: c.label, color: c.color || PALETTE[i % PALETTE.length],
        values: years.map(y => {
          if (state.metric === "cumulative") { run += map[y] || 0; return run; }
          return map[y] || 0;
        }),
      };
    })
    : [{
      name: state.drill ? state.drill.value : "Registrations",
      color: "#2dd4bf",
      values: state.metric === "annual" ? years.map(y => counts[y] || 0)
        : state.metric === "cumulative" ? cumulativeSeries(years, counts)
          : yoySeries(years, counts),
    }];

  const isYoy = state.metric === "yoy";
  const all = seriesList.flatMap(s => s.values).filter(v => v != null && isFinite(v));
  let vmin = isYoy ? Math.min(0, ...all) : 0;
  let vmax = Math.max(...all, 1);
  if (state.log && !isYoy) vmin = Math.max(1, Math.min(...all.filter(v => v > 0)) || 1);

  const x = y => years.length === 1 ? iw / 2 : ((y - years[0]) / (years[years.length - 1] - years[0])) * iw;
  const yTop = vmax * 1.06;                     // headroom so the peak never touches the frame
  const yScale = v => {
    if (state.log && !isYoy) {
      const lo = Math.log10(Math.max(1, vmin)), hi = Math.log10(Math.max(vmax, vmin + 1));
      return ih - ((Math.log10(Math.max(1, v)) - lo) / ((hi - lo) || 1)) * ih;
    }
    return ih - ((v - vmin) / ((yTop - vmin) || 1)) * ih;
  };

  const ticksY = [];
  if (state.log && !isYoy) {
    for (let e = Math.floor(Math.log10(vmax)); e >= Math.floor(Math.log10(Math.max(1, vmin))); e--)
      for (const m of [1, 2, 5]) { const v = m * Math.pow(10, e); if (v >= vmin && v <= vmax) ticksY.push(v); }
    ticksY.sort((a, b) => b - a);
  } else {
    const step = niceStep(vmax - vmin, 5);
    for (let v = Math.ceil(vmin / step) * step; v <= vmax + step * 1e-6; v += step) ticksY.push(v);
  }
  ticksY.forEach(v => {
    const yy = yScale(v);
    g.append(svgEl("line", { x1: 0, x2: iw, y1: yy, y2: yy, stroke: "currentColor", "stroke-opacity": (isYoy && v === 0) ? .32 : .07 }));
    const t = svgEl("text", { x: -10, y: yy + 3.5, "text-anchor": "end", fill: "currentColor", "fill-opacity": .45, "font-size": 10.5 });
    t.textContent = isYoy ? v.toFixed(0) + "%" : fmtCompact(v);
    g.append(t);
  });
  yearTicks(years[0], years[years.length - 1]).forEach(y => {
    const xx = x(y);
    g.append(svgEl("line", { x1: xx, x2: xx, y1: ih, y2: ih + 4, stroke: "currentColor", "stroke-opacity": .25 }));
    const t = svgEl("text", { x: xx, y: ih + 17, "text-anchor": "middle", fill: "currentColor", "fill-opacity": .5, "font-size": 10.5 });
    t.textContent = y;
    g.append(t);
  });
  // always label the final year
  const lastTick = yearTicks(years[0], years[years.length - 1]).pop();
  const lastYr = years[years.length - 1];
  if (lastYr - lastTick >= 3) {
    const t = svgEl("text", { x: iw, y: ih + 17, "text-anchor": "end", fill: "currentColor", "fill-opacity": .5, "font-size": 10.5 });
    t.textContent = lastYr;
    g.append(t);
  }

  seriesList.forEach((s, si) => {
    if (isYoy) {
      const bw = Math.max(2, Math.min(16, (iw / years.length) * .7));
      s.values.forEach((v, i) => {
        if (v == null) return;
        const xx = x(years[i]), y0 = yScale(0), y1 = yScale(v);
        g.append(svgEl("rect", {
          x: xx - bw / 2, y: Math.min(y0, y1), width: bw, height: Math.max(1, Math.abs(y1 - y0)),
          fill: v >= 0 ? "#34d399" : "#f87171", "fill-opacity": .8, rx: 1.5,
        }));
      });
      return;
    }
    const pts = s.values.map((v, i) => [x(years[i]), yScale(v)]);
    if (pts.length > 1 && state.metric === "annual" && !compareMode) {
      const area = `M${pts[0][0]},${ih} ` + pts.map(p => `L${p[0]},${p[1]}`).join(" ") + ` L${pts[pts.length - 1][0]},${ih} Z`;
      const gid = `grad${si}`;
      const defs = svgEl("defs");
      const grad = svgEl("linearGradient", { id: gid, x1: 0, y1: 0, x2: 0, y2: 1 });
      grad.append(svgEl("stop", { offset: "0%", "stop-color": s.color, "stop-opacity": .35 }));
      grad.append(svgEl("stop", { offset: "100%", "stop-color": s.color, "stop-opacity": .015 }));
      defs.append(grad); svg.append(defs);
      g.append(svgEl("path", { d: area, fill: `url(#${gid})` }));
    }
    g.append(svgEl("path", {
      d: "M" + pts.map(p => p.join(",")).join(" L"),
      fill: "none", stroke: s.color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round",
      "stroke-dasharray": compareMode && si % 2 ? "6 3" : null,
    }));
    if (years.length <= 40 || compareMode) {
      pts.forEach(p => g.append(svgEl("circle", { cx: p[0], cy: p[1], r: 2.2, fill: s.color })));
    }
  });

  // annotate the peak full year
  if (!compareMode && state.metric === "annual" && years.length > 2) {
    const nowY = years[years.length - 1];
    let pkY = null, pkV = -1;
    years.forEach(y => { if (y < nowY && (counts[y] || 0) > pkV) { pkV = counts[y] || 0; pkY = y; } });
    if (pkY) {
      const px = x(pkY), py = yScale(pkV);
      const right = px > iw * 0.72;
      g.append(svgEl("circle", { cx: px, cy: py, r: 3.4, fill: "none", stroke: "#fbbf24", "stroke-width": 1.6 }));
      const t = svgEl("text", {
        x: right ? px - 7 : px + 7, y: Math.max(10, py - 7),
        "text-anchor": right ? "end" : "start",
        fill: "#fbbf24", "font-size": 10, "font-weight": 600,
      });
      t.textContent = `peak ${pkY}`;
      g.append(t);
    }
  }

  if (state.selectedYear && years.includes(state.selectedYear)) {
    const xx = x(state.selectedYear);
    g.append(svgEl("line", { x1: xx, x2: xx, y1: 0, y2: ih, stroke: "#2dd4bf", "stroke-opacity": .5, "stroke-dasharray": "3 3" }));
  }

  // ---- interaction (coordinates relative to g)
  const hover = svgEl("g", {});
  g.append(hover);
  const hit = svgEl("rect", { x: -6, y: -M.t, width: iw + 12, height: ih + M.t + M.b, fill: "transparent", style: "cursor:crosshair" });
  g.append(hit);

  const pxOf = ev => {
    const r = svg.getBoundingClientRect();
    return (ev.clientX - r.left) * (W / r.width) - M.l;
  };
  const nearest = px => years.reduce((a, b) => Math.abs(x(b) - px) < Math.abs(x(a) - px) ? b : a);
  const yearAt = px => {
    const rel = clamp(px / iw, 0, 1);
    return Math.round(years[0] + rel * (years[years.length - 1] - years[0]));
  };

  let dragStart = null, brush = null, moved = false;

  hit.addEventListener("pointerdown", ev => {
    hit.setPointerCapture(ev.pointerId);
    dragStart = pxOf(ev);
    moved = false;
    hideTip();
  });

  hit.addEventListener("pointermove", ev => {
    const px = pxOf(ev);
    if (dragStart != null) {
      if (Math.abs(px - dragStart) > 3) moved = true;
      if (!brush) {
        brush = svgEl("rect", { y: 0, height: ih, fill: "#2dd4bf", "fill-opacity": .12, stroke: "#2dd4bf", "stroke-opacity": .55 });
        g.append(brush);
      }
      brush.setAttribute("x", Math.min(dragStart, px));
      brush.setAttribute("width", Math.abs(px - dragStart));
      return;
    }
    if (px < -8 || px > iw + 8) { hover.innerHTML = ""; hideTip(); return; }
    const yr = nearest(px), xx = x(yr);
    hover.innerHTML = "";
    hover.append(svgEl("line", { x1: xx, x2: xx, y1: 0, y2: ih, stroke: "currentColor", "stroke-opacity": .22 }));
    const rows = seriesList.map(s => {
      const v = s.values[years.indexOf(yr)];
      const yy = yScale(v);
      hover.append(svgEl("circle", { cx: xx, cy: yy, r: 3.6, fill: s.color, stroke: "var(--panel)", "stroke-width": 1.5 }));
      return `<div class="tt-row"><span><span class="dot" style="background:${s.color}"></span>${escapeHtml(s.name)}</span><b>${fmtInt(v)}</b></div>`;
    }).join("");
    const gr = counts[yr - 1] ? ((counts[yr] - counts[yr - 1]) / counts[yr - 1] * 100) : null;
    const extra = (!isYoy && gr != null && !compareMode)
      ? `<div class="tt-row"><span>vs ${yr - 1}</span><b style="color:${gr >= 0 ? "var(--good)" : "var(--bad)"}">${fmtPct(gr)}</b></div>` : "";
    showTip(ev.clientX, ev.clientY, `<div class="tt-title">${yr}${yr === years[years.length - 1] ? " · YTD" : ""}</div>${rows}${extra}`);
  });

  hit.addEventListener("pointerup", ev => {
    const px = pxOf(ev);
    const start = dragStart;
    dragStart = null;
    if (brush) { brush.remove(); brush = null; }
    hideTip();
    if (moved && start != null) {
      const a = yearAt(Math.min(start, px)), b = yearAt(Math.max(start, px));
      if (b > a) { setRange([a, b]); return; }
    }
    selectYear(nearest(px));
  });

  hit.addEventListener("pointerleave", () => { hover.innerHTML = ""; hideTip(); });

  // legend (comparison mode only)
  const legendHost = $("#mainLegend");
  legendHost.innerHTML = "";
  if (compareMode) {
    seriesList.forEach(s => legendHost.append(el("div", { class: "lg-item", title: "Total over the visible range" },
      el("span", { class: "dot", style: `background:${s.color}` }),
      el("span", {}, s.name),
      el("span", { class: "pct" }, fmtCompact(sum(s.values.filter(v => v != null)))))));
  }
}

/* ------------------------------------------------------- composition chart */
function drawComposition() {
  const host = $("#compChart");
  host.innerHTML = "";
  const bd = state.breakdown;
  if (!bd) {
    host.append(el("div", { class: "loading-overlay", html: '<span class="spinner"></span>Building breakdown…' }));
    return;
  }
  const years = inRange(bd.years);
  if (!years.length) return;

  const ranked = [...bd.series].sort((a, b) => b.total - a.total);
  const top = ranked.slice(0, state.topN);
  const rest = ranked.slice(state.topN);
  const use = top.slice();
  if (rest.length) use.push({ key: `Other (${rest.length})`, values: mergeValues(rest), total: sum(rest.map(r => r.total)), other: true });
  use.forEach((s, i) => s.color = PALETTE[i % PALETTE.length]);

  const totalsByYear = {};
  years.forEach(y => totalsByYear[y] = sum(use.map(s => s.values[y] || 0)));

  const W = host.clientWidth || 820, H = host.clientHeight || 300;
  const M = { t: 10, r: 16, b: 26, l: 64 };
  const iw = W - M.l - M.r, ih = H - M.t - M.b;
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}` });
  host.append(svg);
  const g = svgEl("g", { transform: `translate(${M.l},${M.t})` });
  svg.append(g);

  const pct = state.compMode === "pct";
  const band = iw / years.length;
  const bw = Math.max(1.5, Math.min(26, band * .78));

  let vmax = 0;
  years.forEach(y => vmax = Math.max(vmax, pct ? 100 : totalsByYear[y]));
  const vTop = vmax * 1.04;
  const step = niceStep(vmax, 5);
  for (let v = 0; v <= vmax + step * 1e-6; v += step) {
    const yy = ih - (v / (vTop || 1)) * ih;
    g.append(svgEl("line", { x1: 0, x2: iw, y1: yy, y2: yy, stroke: "currentColor", "stroke-opacity": .07 }));
    const t = svgEl("text", { x: -10, y: yy + 3.5, "text-anchor": "end", fill: "currentColor", "fill-opacity": .45, "font-size": 10.5 });
    t.textContent = pct ? v + "%" : fmtCompact(v);
    g.append(t);
  }
  yearTicks(years[0], years[years.length - 1]).forEach(y => {
    const idx = years.indexOf(y);
    if (idx < 0) return;
    const t = svgEl("text", { x: idx * band + band / 2, y: ih + 17, "text-anchor": "middle", fill: "currentColor", "fill-opacity": .5, "font-size": 10.5 });
    t.textContent = y;
    g.append(t);
  });
  {
    const ly = years[years.length - 1];
    const t = svgEl("text", { x: iw, y: ih + 17, "text-anchor": "end", fill: "currentColor", "fill-opacity": .5, "font-size": 10.5 });
    t.textContent = ly === new Date().getFullYear() ? `${ly} YTD` : ly;
    g.append(t);
  }

  const visible = use.filter(s => !state.hidden.has(s.key));
  years.forEach((y, yi) => {
    const total = totalsByYear[y] || 1;
    let acc = 0;
    visible.forEach(s => {
      const v = s.values[y] || 0;
      if (!v) return;
      const h = pct ? (v / total) * ih : (v / (vTop || 1)) * ih;
      g.append(svgEl("rect", {
        x: yi * band + (band - bw) / 2, y: ih - acc - h, width: bw, height: Math.max(0.5, h),
        fill: s.color, "fill-opacity": .92, rx: Math.min(2, bw / 3),
      }));
      acc += h;
    });
  });

  const hoverLine = svgEl("line", { y1: 0, y2: ih, stroke: "currentColor", "stroke-opacity": .35, opacity: 0 });
  g.append(hoverLine);

  // mark the partial (current) year
  const lastYear = years[years.length - 1];
  if (lastYear === new Date().getFullYear()) {
    g.append(svgEl("rect", {
      x: (years.length - 1) * band, y: 0, width: band, height: ih, fill: "none",
      stroke: "#fbbf24", "stroke-opacity": .35, "stroke-dasharray": "3 3",
    }));
  }

  const hit = svgEl("rect", { x: 0, y: 0, width: iw, height: ih, fill: "transparent", style: "cursor:pointer" });
  g.append(hit);

  const idxAt = ev => {
    const r = svg.getBoundingClientRect();
    const px = (ev.clientX - r.left) * (W / r.width) - M.l;
    return clamp(Math.floor(px / band), 0, years.length - 1);
  };

  hit.addEventListener("pointermove", ev => {
    const idx = idxAt(ev), y = years[idx];
    hoverLine.setAttribute("x1", idx * band + band / 2);
    hoverLine.setAttribute("x2", idx * band + band / 2);
    hoverLine.setAttribute("opacity", 1);
    const rows = visible.map(s => ({ s, v: s.values[y] || 0 })).filter(r => r.v > 0)
      .sort((a, b) => b.v - a.v).slice(0, 7)
      .map(r => `<div class="tt-row"><span><span class="dot" style="background:${r.s.color}"></span>${escapeHtml(r.s.key)}</span><b>${fmtInt(r.v)} · ${(r.v / (totalsByYear[y] || 1) * 100).toFixed(1)}%</b></div>`).join("");
    showTip(ev.clientX, ev.clientY, `<div class="tt-title">${y} · ${fmtInt(totalsByYear[y])} total</div>${rows}`);
  });
  hit.addEventListener("pointerleave", () => { hideTip(); hoverLine.setAttribute("opacity", 0); });

  // click selects the year; shift+click filters to the segment under the cursor
  hit.addEventListener("pointerup", ev => {
    const idx = idxAt(ev), y = years[idx];
    const r = svg.getBoundingClientRect();
    const relY = (ev.clientY - r.top) * (H / r.height) - M.t;
    let acc = 0, seg = null;
    const total = totalsByYear[y] || 1;
    for (const s of visible) {
      const v = s.values[y] || 0;
      if (!v) continue;
      const h = pct ? (v / total) * ih : (v / (vTop || 1)) * ih;
      if (relY >= ih - acc - h && relY <= ih - acc) { seg = s; break; }
      acc += h;
    }
    hideTip();
    if (seg && !seg.other && ev.shiftKey) drillTo(bd.dim, seg);
    else selectYear(y);
  });

  renderLegend(use, years, totalsByYear);
}

function mergeValues(list) {
  const out = {};
  list.forEach(s => { for (const [y, v] of Object.entries(s.values)) out[y] = (out[y] || 0) + v; });
  return out;
}

function renderLegend(use, years, totalsByYear) {
  const host = $("#compLegend");
  host.innerHTML = "";
  const grand = sum(years.map(y => totalsByYear[y] || 0)) || 1;
  use.forEach(s => {
    const share = sum(years.map(y => s.values[y] || 0)) / grand * 100;
    const item = el("div", { class: "lg-item" + (state.hidden.has(s.key) ? " off" : ""), title: "Click: toggle · Shift+click: filter to this segment" },
      el("span", { class: "dot", style: `background:${s.color}` }),
      el("span", {}, s.key),
      el("span", { class: "pct" }, share.toFixed(1) + "%"));
    item.addEventListener("click", ev => {
      if (ev.shiftKey && !s.other) { drillTo(state.breakdown.dim, s); return; }
      if (state.hidden.has(s.key)) state.hidden.delete(s.key); else state.hidden.add(s.key);
      drawComposition();
    });
    host.append(item);
  });
}

/* ------------------------------------------------------------------ heatmap */
function drawHeatmap() {
  const host = $("#heatChart");
  host.innerHTML = "";
  const bd = state.breakdown;
  if (!bd) return;
  const years = inRange(bd.years);
  if (!years.length) return;
  const ranked = [...bd.series].sort((a, b) => b.total - a.total).slice(0, 9);

  const W = host.clientWidth || 600, H = host.clientHeight || 300;
  const M = { t: 4, r: 8, b: 20, l: 148 };
  const iw = W - M.l - M.r, ih = H - M.t - M.b;
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}` });
  host.append(svg);
  const g = svgEl("g", { transform: `translate(${M.l},${M.t})` });
  svg.append(g);

  const cw = iw / years.length, ch = ih / ranked.length;
  const max = Math.max(...ranked.flatMap(s => years.map(y => s.values[y] || 0)), 1);

  ranked.forEach((s, ri) => {
    years.forEach((y, yi) => {
      const v = s.values[y] || 0;
      const t = v ? Math.pow(v / max, .42) : 0;
      const rect = svgEl("rect", {
        x: yi * cw, y: ri * ch, width: Math.max(1, cw - 1), height: Math.max(1, ch - 2),
        fill: v ? "#2dd4bf" : "currentColor",
        "fill-opacity": v ? .08 + t * .88 : .05,
        stroke: "var(--panel)", "stroke-width": .6,
        rx: 2, style: "cursor:pointer",
      });
      rect.addEventListener("pointerenter", ev => showTip(ev.clientX, ev.clientY,
        `<div class="tt-title">${y} · ${escapeHtml(s.key)}</div>
         <div class="tt-row"><span>registrations</span><b>${fmtInt(v)}</b></div>
         <div class="tt-row"><span>share of that year</span><b>${((v / (sum(ranked.map(r => r.values[y] || 0)) || 1)) * 100).toFixed(1)}%</b></div>`));
      rect.addEventListener("pointermove", ev => moveTip(ev.clientX, ev.clientY));
      rect.addEventListener("pointerleave", hideTip);
      rect.addEventListener("click", ev => {
        selectYear(y);
        if (ev.shiftKey) drillTo(bd.dim, s);
      });
      g.append(rect);
    });
    const lab = svgEl("text", { x: -8, y: ri * ch + ch / 2 + 3, "text-anchor": "end", fill: "currentColor", "fill-opacity": .62, "font-size": 9.5 });
    const titleEl = svgEl("title", {});
    titleEl.textContent = s.key;
    lab.append(titleEl);
    lab.textContent = s.key.length > 24 ? s.key.slice(0, 23) + "…" : s.key;
    lab.append(titleEl);
    g.append(lab);
  });

  $("#heatMax").textContent = fmtCompact(max);

  // colour scale lives in the card header (HTML), not the plot

  yearTicks(years[0], years[years.length - 1]).forEach(y => {
    const idx = years.indexOf(y);
    if (idx < 0) return;
    const t = svgEl("text", { x: idx * cw + cw / 2, y: ih + 13, "text-anchor": "middle", fill: "currentColor", "fill-opacity": .5, "font-size": 10 });
    t.textContent = y;
    g.append(t);
  });
}

/* -------------------------------------------------------------- year detail */
async function loadYearDetail(year) {
  const host = $("#yearDetail");
  if (!year) return;
  host.innerHTML = '<div class="muted" style="grid-column:1/-1"><span class="spinner"></span>Loading ' + year + "…</div>";
  try {
    const d = await api("/api/snapshot", { state: state.scope.state, rto: state.scope.rto, year });
    const blocks = [["vehicleClass", "By vehicle class"], ["fuel", "By fuel"], ["category", "By category"]];
    host.innerHTML = "";
    blocks.forEach(([key, title]) => {
      const all = d.dims[key] || [];
      const rows = all.slice().sort((a, b) => b.value - a.value).slice(0, 6);
      const tot = sum(all.map(r => r.value)) || 1;
      const block = el("div", { class: "mini-block" }, el("h3", {}, title));
      rows.forEach(r => block.append(el("div", { class: "hbar" },
        el("span", { class: "lbl", title: r.key }, r.key),
        el("span", { class: "val" }, fmtCompact(r.value)),
        el("div", { class: "track" }, el("div", { class: "fill", style: `width:${(r.value / tot * 100).toFixed(1)}%` })))));
      host.append(block);
    });
  } catch (e) {
    host.innerHTML = `<div class="muted" style="grid-column:1/-1">Could not load ${year}: ${escapeHtml(e.message)}</div>`;
  }
}

/* -------------------------------------------------------------------- table */
function renderTable() {
  const years = inRange(currentYears());
  if (!years.length) return;
  const counts = currentCounts();
  const totalInRange = sum(years.map(y => counts[y] || 0));
  const cum = {}; let run = 0;
  years.slice().sort((a, b) => a - b).forEach(y => { run += counts[y] || 0; cum[y] = run; });

  const q = state.tableQuery.trim();
  let rows = years.filter(y => !q || String(y).includes(q));
  rows.sort((a, b) => state.sortDir * (a - b));

  const head = $("#dataTable thead");
  const cols = [["year", "Year"], ["count", "Registrations"], ["yoy", "YoY"], ["cum", "Cumulative"], ["share", "Share"]];
  head.innerHTML = "";
  const tr = el("tr");
  cols.forEach(([k, label]) => {
    const th = el("th", { class: state.sortKey === k ? "sorted" : "" },
      label + (state.sortKey === k ? (state.sortDir < 0 ? " ↓" : " ↑") : ""));
    th.addEventListener("click", () => {
      if (state.sortKey === k) state.sortDir *= -1;
      else { state.sortKey = k; state.sortDir = -1; }
      renderTable();
    });
    tr.append(th);
  });
  head.append(tr);

  const body = $("#dataTable tbody");
  body.innerHTML = "";
  rows.forEach(y => {
    const c = counts[y] || 0, prev = counts[y - 1];
    const yoy = prev ? (c - prev) / prev * 100 : null;
    const partial = y === new Date().getFullYear();
    const tr = el("tr", { class: y === state.selectedYear ? "sel" : "" },
      el("td", {}, String(y), partial ? el("span", { class: "ytd" }, "YTD") : null),
      el("td", {}, fmtInt(c)),
      el("td", { style: yoy == null ? "" : `color:${yoy >= 0 ? "var(--good)" : "var(--bad)"}` }, yoy == null ? "–" : fmtPct(yoy)),
      el("td", {}, fmtInt(cum[y])),
      el("td", {}, totalInRange ? (c / totalInRange * 100).toFixed(2) + "%" : "–"));
    tr.addEventListener("click", () => selectYear(y));
    body.append(tr);
  });
  if (!rows.length) body.append(el("tr", {}, el("td", { colspan: 5, class: "muted" }, "No years match.")));
}

/* ----------------------------------------------------------------- insights */
function renderInsights() {
  const host = $("#insights");
  const years = currentYears();
  if (!years.length || !state.series) return;
  const counts = currentCounts();
  const now = years[years.length - 1];
  const out = [];

  const maxV = Math.max(...years.map(y => counts[y] || 0), 1);
  const minV = Math.max(200, maxV * 0.01);            // ignore the tiny pre-1970 years in growth stats
  let peak = years[0], pv = -1, trough = years[0], tv = Infinity;
  years.forEach(y => {
    const c = counts[y] || 0;
    if (y < now && c > pv) { pv = c; peak = y; }
    if (c >= minV && c < tv) { tv = c; trough = y; }
  });
  out.push(`Peak full year: <b>${peak}</b> with <b>${fmtInt(pv)}</b> registrations. Thinnest modern year: <b>${trough}</b> (${fmtInt(tv)}).`);

  let bj = null, bd = null;
  for (let i = 1; i < years.length; i++) {
    const p = counts[years[i - 1]], c = counts[years[i]];
    if (!p || p < minV || !c || c < minV) continue;
    const g = (c - p) / p * 100;
    if (!bj || g > bj.g) bj = { y: years[i], g };
    if (!bd || g < bd.g) bd = { y: years[i], g };
  }
  if (bj) out.push(`Sharpest rise <b class="up">${fmtPct(bj.g)}</b> in <b>${bj.y}</b>; sharpest fall <b class="down">${fmtPct(bd.g)}</b> in <b>${bd.y}</b>.`);

  const base = Math.max(years[0], now - 11);
  if (counts[base] > 0 && counts[now - 1] > 0) {
    const cagr = (Math.pow(counts[now - 1] / counts[base], 1 / ((now - 1) - base)) - 1) * 100;
    out.push(`Last decade trend: <b>${fmtPct(cagr)}</b> a year on average (${base} → ${now - 1}).`);
  }

  const last5 = years.slice(-6, -1);
  if (last5.length) out.push(`Average of the last five full years: <b>${fmtInt(sum(last5.map(y => counts[y] || 0)) / last5.length)}</b> a year.`);

  if (state.breakdown) {
    const ranked = [...state.breakdown.series].sort((a, b) => b.total - a.total);
    if (ranked.length) {
      const share = ranked[0].total / (sum(ranked.map(r => r.total)) || 1) * 100;
      out.push(`<b>${escapeHtml(ranked[0].key)}</b> alone is ${share.toFixed(1)}% of everything registered here.`);
      const recentYears = state.breakdown.years.slice(-3);
      const recent = ranked.map(s => ({ k: s.key, v: sum(recentYears.map(y => s.values[y] || 0)) }))
        .sort((a, b) => b.v - a.v);
      if (recent[0] && recent[0].v > 0 && recent[0].k !== ranked[0].key)
        out.push(`Fastest-rising segment over the last three years: <b>${escapeHtml(recent[0].k)}</b>.`);
    }
  }
  if (now === new Date().getFullYear())
    out.push(`${now} is partial — read it as year-to-date, not a full year.`);

  host.innerHTML = "";
  out.slice(0, 6).forEach(t => host.append(el("li", { html: t })));
}

/* ---------------------------------------------------------------- tooltip */
function showTip(cx, cy, html) {
  const t = $("#tooltip");
  t.innerHTML = html;
  t.classList.remove("hidden");
  moveTip(cx, cy);
}
function moveTip(cx, cy) {
  const t = $("#tooltip");
  const r = t.getBoundingClientRect();
  let x = cx + 16, y = cy - 12;
  if (x + r.width > window.innerWidth - 8) x = cx - r.width - 16;
  if (y + r.height > window.innerHeight - 8) y = window.innerHeight - r.height - 8;
  t.style.left = Math.max(8, x) + "px";
  t.style.top = Math.max(8, y) + "px";
}
const hideTip = () => $("#tooltip").classList.add("hidden");

/* ------------------------------------------------------------------ render */
function drawAll() {
  if (!state.series) return;
  drawMain();
  drawComposition();
  drawHeatmap();
  renderKPIs();
  renderInsights();
  renderTable();
  renderRangeLabel();
}

function renderRangeLabel() {
  const yrs = currentYears();
  if (!yrs.length || !state.range) return;
  const full = state.range[0] <= yrs[0] && state.range[1] >= yrs[yrs.length - 1];
  $("#rangeLabel").textContent = `${state.range[0]}–${state.range[1]}` + (full ? ` · full history (${yrs.length} years)` : " · zoomed");
  $("#resetZoom").classList.toggle("hidden", full);
}

function setRange(r) {
  state.range = r;
  if (state.selectedYear && (state.selectedYear < r[0] || state.selectedYear > r[1])) state.selectedYear = null;
  drawAll();
  fillYearSelect();
  syncHash();
}

function selectYear(y) {
  if (!y) return;
  state.selectedYear = y;
  $("#yearBadge").textContent = y;
  const ys = $("#yearSel");
  if (ys) ys.value = String(y);
  drawMain(); drawComposition(); renderTable();
  loadYearDetail(y);
}

/* --------------------------------------------------------------- drilling */
async function drillTo(dim, s) {
  if (!s || s.other) return;
  state.drill = { dim, value: s.key };
  state.filtered = null;
  renderDrillBar();
  await loadSeries();
}

function clearDrill() {
  state.drill = null;
  state.filtered = null;
  renderDrillBar();
  loadSeries();
}

function renderDrillBar() {
  const bar = $("#drillBar"), chips = $("#drillChips");
  if (!state.drill) { bar.classList.add("hidden"); return; }
  bar.classList.remove("hidden");
  chips.innerHTML = "";
  chips.append(el("div", { class: "chip" },
    el("span", { html: `${escapeHtml(dimLabel(state.drill.dim))}: <b>${escapeHtml(state.drill.value)}</b>` }),
    el("button", { title: "Clear filter", onclick: clearDrill }, "✕")));
}

function dimLabel(key) {
  const d = state.meta?.dims.find(d => d.key === key);
  return d ? d.label : key;
}

/* ---------------------------------------------------------------- loading */
async function loadSeries() {
  const { state: st, rto } = state.scope;
  const host = $("#mainChart");
  const overlay = el("div", { class: "loading-overlay", html: '<span class="spinner"></span>Fetching registrations…' });
  host.append(overlay);
  try {
    if (state.drill) {
      const d = await api("/api/series", { state: st, rto, dim: state.drill.dim, value: state.drill.value });
      state.filtered = { years: d.years, total: sum(Object.values(d.years)) };
    } else {
      state.series = await api("/api/series", { state: st, rto });
      $("#fetchedAt").textContent = "Data pulled " +
        new Date().toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) + ".";
    }
    const years = currentYears();
    const scopeKey = `${st}|${rto}`;
    if (state._lastScope !== scopeKey) { state._lastScope = scopeKey; state.range = null; }
    if (!state.range || state.range[0] < years[0] || state.range[1] > years[years.length - 1]) {
      state.range = [years[0], years[years.length - 1]];
    }
    if (!state.selectedYear || currentCounts()[state.selectedYear] == null) {
      state.selectedYear = years[years.length - 2] || years[years.length - 1];
    }
    $("#yearBadge").textContent = state.selectedYear;
    overlay.remove();
    drawAll();
    fillYearSelect();
    loadYearDetail(state.selectedYear);
    syncHash();
  } catch (e) {
    overlay.remove();
    toast("Load failed: " + e.message);
  }
}

async function loadBreakdown() {
  const { state: st, rto } = state.scope;
  drawComposition();
  try {
    state.breakdown = await api("/api/breakdown", { state: st, rto, dim: state.dim });
    drawComposition();
    drawHeatmap();
    renderInsights();
  } catch (e) {
    $("#compChart").innerHTML = `<div class="muted" style="padding:20px">Breakdown failed: ${escapeHtml(e.message)}</div>`;
  }
}

function fillYearSelect() {
  const sel = $("#yearSel");
  const years = currentYears().slice().reverse();
  sel.innerHTML = "";
  years.forEach(y => sel.append(el("option", { value: y }, y)));
  if (state.selectedYear) sel.value = String(state.selectedYear);
}

/* ----------------------------------------------------------------- compare */
function renderCompareBar() {
  $("#compareBar").classList.toggle("hidden", !state.compareOn);
  const chips = $("#compareChips");
  chips.innerHTML = "";
  const cur = `${state.scope.state}|${state.scope.rto}`;
  state.compare.forEach((c, i) => {
    chips.append(el("div", { class: "chip" + (c.scope === cur ? " cur" : "") },
      el("span", { class: "dot", style: `background:${c.color}` }),
      el("span", {}, c.label),
      c.scope === cur ? el("span", { class: "tag" }, "current") : null,
      el("button", { onclick: () => { state.compare.splice(i, 1); drawCompare(); } }, "✕")));
  });
  const btn = $("#addCompare");
  const already = state.compare.some(c => c.scope === cur);
  btn.disabled = already;
  btn.textContent = already ? "Current office added" : "+ Add current office";
}

function drawCompare() {
  state.compareOn = state.compare.length > 0;
  renderCompareBar();
  drawMain();
}

async function addCompare() {
  const { state: st, rto } = state.scope;
  const label = $("#rtoSel").selectedOptions[0]?.textContent.trim() || rto;
  const key = `${st}|${rto}`;
  if (state.compare.some(c => c.scope === key)) { toast("That office is already in the comparison"); return; }
  if (state.compare.length >= 5) { toast("Five series is the limit — remove one first"); return; }
  try {
    const d = await api("/api/series", { state: st, rto });
    state.compare.push({ scope: key, label, years: d.years, total: d.total, color: PALETTE[(state.compare.length + 1) % PALETTE.length] });
    drawCompare();
    toast(`Added ${label}`);
  } catch (e) { toast("Compare failed: " + e.message); }
}

/* -------------------------------------------------------------------- hash */
function syncHash() {
  const p = new URLSearchParams();
  p.set("s", state.scope.state);
  p.set("r", state.scope.rto);
  p.set("m", state.metric);
  p.set("d", state.dim);
  p.set("n", state.topN);
  if (state.range) p.set("y", state.range.join("-"));
  if (state.drill) p.set("x", `${state.drill.dim}:${state.drill.value}`);
  history.replaceState(null, "", "#" + p.toString());
}

function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  if (p.get("s")) state.scope.state = p.get("s");
  if (p.get("r")) state.scope.rto = p.get("r");
  if (p.get("m")) state.metric = p.get("m");
  if (p.get("d")) state.dim = p.get("d");
  if (p.get("n")) state.topN = clamp(parseInt(p.get("n"), 10) || 8, 3, 20);
  if (p.get("y")) {
    const [a, b] = p.get("y").split("-").map(Number);
    if (a && b) state.range = [a, b];
  }
  if (p.get("x")) {
    const [dim, ...rest] = p.get("x").split(":");
    state.drill = { dim, value: rest.join(":") };
  }
}

/* -------------------------------------------------------------------- init */
async function init() {
  try {
    state.meta = await api("/api/bootstrap");
  } catch (e) {
    document.body.innerHTML = `<div style="padding:40px;font-family:system-ui">Could not reach the data server: ${escapeHtml(e.message)}</div>`;
    return;
  }
  readHash();

  const sel = $("#stateSel");
  state.meta.states.forEach(s => sel.append(el("option", { value: s.code }, s.name)));
  sel.value = state.scope.state;

  const dimSel = $("#dimSel");
  state.meta.dims.forEach(d => dimSel.append(el("option", { value: d.key }, d.label)));
  dimSel.value = state.dim;

  sel.addEventListener("change", async () => {
    state.scope.state = sel.value;
    await loadRtos();
    state.scope.rto = state.rtos[0]?.code || "0";
    $("#rtoSel").value = state.scope.rto;
    state.compare = []; state.compareOn = false; state.drill = null;
    renderCompareBar(); renderDrillBar();
    await loadSeries(); loadBreakdown();
  });

  $("#rtoSel").addEventListener("change", async () => {
    state.scope.rto = $("#rtoSel").value;
    state.drill = null; renderDrillBar();
    renderCompareBar();
    await loadSeries(); loadBreakdown();
  });

  dimSel.addEventListener("change", () => { state.dim = dimSel.value; state.hidden.clear(); loadBreakdown(); syncHash(); });

  $("#topN").addEventListener("change", e => {
    state.topN = clamp(parseInt(e.target.value, 10) || 8, 3, 20);
    e.target.value = state.topN;
    drawComposition(); drawHeatmap(); syncHash();
  });

  $$("#modeSeg button").forEach(b => b.addEventListener("click", () => {
    $$("#modeSeg button").forEach(x => x.classList.remove("on"));
    b.classList.add("on");
    state.compMode = b.dataset.mode;
    drawComposition();
  }));

  $$("#metricSeg button").forEach(b => b.addEventListener("click", () => {
    $$("#metricSeg button").forEach(x => x.classList.remove("on"));
    b.classList.add("on");
    state.metric = b.dataset.metric;
    drawMain(); syncHash();
  }));

  $$("#fmtSeg button").forEach(b => b.addEventListener("click", () => {
    $$("#fmtSeg button").forEach(x => x.classList.remove("on"));
    b.classList.add("on");
    state.fmt = b.dataset.fmt;
    drawAll();
  }));

  $("#logBtn").addEventListener("click", () => {
    state.log = !state.log;
    $("#logBtn").classList.toggle("on", state.log);
    drawMain();
  });

  $("#resetZoom").addEventListener("click", () => setRange([currentYears()[0], currentYears().at(-1)]));

  $$(".presets button[data-preset]").forEach(b => b.addEventListener("click", () => {
    const yrs = currentYears();
    const last = yrs[yrs.length - 1];
    const n = b.dataset.preset === "all" ? null : parseInt(b.dataset.preset, 10);
    setRange(n ? [Math.max(yrs[0], last - n + 1), last] : [yrs[0], last]);
  }));

  document.addEventListener("keydown", e => {
    if (e.key === "Escape") { hideTip(); if (state.drill) clearDrill(); }
  });

  $("#themeBtn").addEventListener("click", () => {
    document.documentElement.dataset.theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    drawAll();
  });

  $("#exportBtn").addEventListener("click", exportJson);
  $("#refreshBtn").addEventListener("click", async () => {
    const btn = $("#refreshBtn");
    btn.textContent = "…";
    try {
      const r = await api("/api/refresh");
      toast(`Cache cleared (${r.cleared} entries) — reloading`);
      setTimeout(() => location.reload(), 700);
    } catch (e) { toast("Refresh failed: " + e.message); btn.textContent = "↻"; }
  });
  $("#csvBtn").addEventListener("click", exportCsv);
  $("#tableSearch").addEventListener("input", e => { state.tableQuery = e.target.value; renderTable(); });
  $("#yearSel").addEventListener("change", e => selectYear(parseInt(e.target.value, 10)));

  $("#compareBtn").addEventListener("click", () => { state.compareOn = true; renderCompareBar(); addCompare(); });
  $("#addCompare").addEventListener("click", addCompare);
  $("#clearCompare").addEventListener("click", () => { state.compare = []; drawCompare(); });

  let rt;
  window.addEventListener("resize", () => {
    clearTimeout(rt);
    rt = setTimeout(() => { if (state.series) drawAll(); }, 160);
  });

  await loadRtos();
  if (!state.rtos.some(r => r.code === state.scope.rto)) state.scope.rto = state.rtos[1]?.code || "0";
  $("#rtoSel").value = state.scope.rto;

  $$("#metricSeg button").forEach(b => b.classList.toggle("on", b.dataset.metric === state.metric));
  $$("#modeSeg button").forEach(b => b.classList.toggle("on", b.dataset.mode === state.compMode));
  if (state.drill) renderDrillBar();

  await loadSeries();
  loadBreakdown();
}

async function loadRtos() {
  state.rtos = await api("/api/rtos", { state: state.scope.state });
  const sel = $("#rtoSel");
  sel.innerHTML = "";
  const trivial = /FITNESS|CENTER|PVT|LTD|COMPANY|ENTERPRISES|MOTORS|ASSOCIATES|INDIA LIMITED/i;
  const main = state.rtos.filter(r => r.code === "0" || !trivial.test(r.name));
  const other = state.rtos.filter(r => r.code !== "0" && trivial.test(r.name));
  const mk = (label, list) => {
    if (!list.length) return;
    const og = el("optgroup", { label });
    list.forEach(r => og.append(el("option", { value: r.code }, r.name)));
    sel.append(og);
  };
  if (other.length) { mk("Offices", main); mk("Other (fitness, dealers)", other); }
  else main.forEach(r => sel.append(el("option", { value: r.code }, r.name)));
}

/* ------------------------------------------------------------------ export */
function exportCsv() {
  const years = currentYears().slice().sort((a, b) => a - b);
  const counts = currentCounts();
  let run = 0;
  const lines = [["year", "registrations", "yoy_pct", "cumulative"]];
  years.forEach(y => {
    run += counts[y] || 0;
    const prev = counts[y - 1];
    lines.push([y, counts[y] || 0, prev ? (((counts[y] - prev) / prev) * 100).toFixed(2) : "", run]);
  });
  download(`vahan-${state.scope.state}-${state.scope.rto}${state.drill ? "-" + state.drill.value.replace(/\W+/g, "_") : ""}.csv`,
    lines.map(r => r.join(",")).join("\n"), "text/csv");
}

function exportJson() {
  download(`vahan-${state.scope.state}-${state.scope.rto}.json`, JSON.stringify({
    scope: state.scope, drill: state.drill, fetched_at: new Date().toISOString(),
    series: state.series, breakdown_dim: state.dim,
    breakdown: state.breakdown?.series.map(s => ({ key: s.key, total: s.total, values: s.values })),
  }, null, 1), "application/json");
}

function download(name, text, mime) {
  const blob = new Blob([text], { type: mime });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast("Exported " + name);
}

init();
