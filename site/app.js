/* VAHAN Registrations Explorer — front end.
 *
 * Solid Glass material (solid-glass.css). No dependencies, no build step.
 *
 * Two data sources, one shape:
 *   static — the baked snapshot under data/ (what GitHub Pages serves; the
 *            upstream API refuses cross-origin browser calls, so the numbers
 *            have to be baked by scripts/bake_site.py)
 *   live   — dashboard/server.py, which proxies analytics.parivahan.gov.in
 *            with a 6 h disk cache. Detected by GET api/ping.
 *
 * Everything below talks to the adapter functions only, so the two modes
 * behave identically.
 */

const NS = 'http://www.w3.org/2000/svg';
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

const CUR = new Date().getFullYear();
const DEEP_NOTE = 'Full class / fuel / emission matrices are baked for Jaipur’s five offices and the Rajasthan total. '
  + 'For every other office run dashboard/server.py (live) or add it to DEEP in scripts/bake_site.py.';

/* ------------------------------------------------------------------ state */

const state = {
  mode: 'static',
  boot: null,
  stateCode: 'RJ',
  scope: null,          // {id,state,rto,name,kind}
  base: { v: {}, ys: [], total: 0 },
  v: {}, ys: [], total: 0,
  drill: null,          // {dim, value}
  metric: 'annual',
  log: false,
  range: [0, 0],
  year: CUR - 1,
  dim: 'vehicleClasses',
  topN: 5,
  pct: false,
  fmt: 'in',
  hidden: new Set(),
  compare: [],
  compareData: [],
  bd: {},               // dim -> breakdown
  bdPending: {},
  sortKey: 'year',
  sortDir: -1,
  query: '',
  theme: 'dark',
};

/* ---------------------------------------------------------------- numbers */

function indian(n) {
  n = Math.round(n);
  const s = String(Math.abs(n));
  const sign = n < 0 ? '−' : '';
  if (s.length <= 3) return sign + s;
  const head = s.slice(0, -3);
  const tail = s.slice(-3);
  return sign + head.replace(/(\d)(?=(\d\d)+\d$)/g, '$1,') + ',' + tail;
}

function trim(x, d = 2) {
  const s = x.toFixed(d);
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

function shortIN(n) {
  const a = Math.abs(n);
  if (a >= 1e7) return trim(n / 1e7) + ' Cr';
  if (a >= 1e5) return trim(n / 1e5) + ' L';
  if (a >= 1e3) return trim(n / 1e3, a >= 1e4 ? 0 : 1) + ' k';
  return String(Math.round(n));
}

const fmt = (n) => (state.fmt === 'in' ? shortIN(n) : indian(n));
const axisFmt = (n) => shortIN(n);
const pct = (x, d = 1) => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(d) + '%';

/* ------------------------------------------------------------------- data */

async function jget(url) {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(`${url} → ${r.status}`);
  return r.json();
}

async function detectMode() {
  try {
    const r = await fetch('api/ping', { cache: 'no-store' });
    if (r.ok) {
      const d = await r.json();
      if (d && d.ok) { state.mode = 'live'; return; }
    }
  } catch (_) { /* static host: expected */ }
  state.mode = 'static';
}

async function loadBoot() {
  if (state.mode === 'live') {
    const d = await jget('api/bootstrap');
    return { states: d.states, dims: d.dims, year: d.year, generated: null, deep: null, scopes: null };
  }
  const m = await jget('data/manifest.json');
  return { states: m.states, dims: m.dims, year: m.year, generated: m.generated, deep: m.deep, scopes: m.scopes };
}

async function scopesFor(stateCode) {
  if (state.mode === 'live') {
    const rows = await jget('api/rtos?state=' + encodeURIComponent(stateCode));
    return rows.map((r) => ({
      id: `${stateCode}|${r.code}`, state: stateCode, rto: r.code, name: r.name,
      kind: r.code === '0' ? 'state' : 'office',
    }));
  }
  return state.boot.scopes.filter((s) => s.state === stateCode);
}

const seriesCache = new Map();
async function seriesFor(scope) {
  if (scope.years) return { years: scope.years, total: scope.total };
  const hit = seriesCache.get(scope.id);
  if (hit) return hit;
  const p = jget(`api/series?state=${scope.state}&rto=${scope.rto}`)
    .then((d) => ({ years: d.years, total: d.total }));
  seriesCache.set(scope.id, p);
  return p;
}

const bdCache = new Map();
function breakdownFor(scope, dim) {
  const key = `${scope.id}|${dim}`;
  if (bdCache.has(key)) return bdCache.get(key);
  let p;
  if (state.mode === 'live') {
    p = jget(`api/breakdown?state=${scope.state}&rto=${scope.rto}&dim=${dim}`).catch(() => null);
  } else if (state.boot.deep && state.boot.deep.includes(scope.id)) {
    p = jget(`data/breakdown/${scope.id.replace('|', '_')}__${dim}.json`).catch(() => null);
  } else {
    p = Promise.resolve(null);
  }
  bdCache.set(key, p);
  return p;
}

/* ------------------------------------------------------------------- util */

const svgEl = (tag, attrs = {}) => {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
  return e;
};

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

function niceTicks(min, max, count = 5) {
  if (!isFinite(min) || !isFinite(max) || min === max) return [min];
  const span = max - min;
  const raw = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm >= 5 ? 5 : norm >= 2.5 ? 2.5 : norm >= 2 ? 2 : 1) * mag;
  const out = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-6; v += step) out.push(+v.toFixed(10));
  return out;
}

function yearTicks(y0, y1) {
  const span = Math.max(1, y1 - y0);
  const step = [1, 2, 5, 10, 20, 25, 50].find((s) => span / s <= 10) || 100;
  const out = [];
  for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) out.push(y);
  if (out[out.length - 1] !== y1) out.push(y1);
  return out;
}

function debounce(fn, ms = 90) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

/* ---------------------------------------------------------------- series */

function metricValues() {
  const { ys, v } = state;
  const out = new Map();
  if (state.metric === 'annual') {
    ys.forEach((y) => out.set(y, v[y]));
  } else if (state.metric === 'cumulative') {
    let acc = 0;
    ys.forEach((y) => { acc += v[y] || 0; out.set(y, acc); });
  } else {
    ys.forEach((y, i) => {
      const prev = ys[i - 1];
      const p = prev != null ? v[prev] : 0;
      out.set(y, p ? ((v[y] - p) / p) * 100 : null);
    });
  }
  return out;
}

function visibleYears() {
  const [a, b] = state.range;
  return state.ys.filter((y) => y >= a && y <= b);
}

/* ------------------------------------------------------------ main chart */

function drawMain() {
  const host = $('#hostMain');
  host.textContent = '';
  const W = Math.max(320, host.clientWidth || 760);
  const H = 320;
  const M = { t: 18, r: 16, b: 26, l: 58 };
  const plotW = W - M.l - M.r;
  const plotH = H - M.t - M.b;

  const vals = metricValues();
  const ys = visibleYears();
  if (!ys.length) { host.appendChild(el('p', 'notice', 'No years in view.')); return; }

  const pts = ys.map((y) => [y, vals.get(y)]).filter(([, n]) => n != null && isFinite(n));
  const cmpVals = state.compareData.map((c) => ({
    name: c.name,
    get: (y) => (state.metric === 'annual' ? c.v[y] : state.metric === 'cumulative' ? c.cum[y] : c.yoy[y]),
  }));

  let lo = Math.min(...pts.map(([, n]) => n), ...cmpVals.flatMap((c) => pts.map(([y]) => c.get(y)).filter((n) => isFinite(n))));
  let hi = Math.max(...pts.map(([, n]) => n), ...cmpVals.flatMap((c) => pts.map(([y]) => c.get(y)).filter((n) => isFinite(n))));
  if (state.metric === 'yoy') { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  if (lo === hi) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.12;
  lo -= pad; hi += pad;
  if (state.log) { lo = Math.max(lo, Math.max(1, hi * 1e-4)); }
  if (state.metric === 'yoy' && !state.log) { lo = Math.max(lo, -100); }

  const [y0, y1] = state.range;
  const x = (y) => M.l + (y1 === y0 ? plotW / 2 : ((y - y0) / (y1 - y0)) * plotW);
  const yScale = (n) => {
    if (state.log) {
      const a = Math.log10(Math.max(lo, 1e-9));
      const b = Math.log10(Math.max(hi, 10));
      const t = (Math.log10(Math.max(n, 1e-9)) - a) / (b - a || 1);
      return M.t + plotH - t * plotH;
    }
    return M.t + plotH - ((n - lo) / (hi - lo)) * plotH;
  };

  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'chart' });

  // horizontal grid + value labels
  const ticks = state.log
    ? [lo, lo * 3, lo * 10, lo * 30, lo * 100, hi].filter((n) => n <= hi && n >= lo)
    : niceTicks(lo, hi, 5);
  ticks.forEach((t) => {
    const yy = yScale(t);
    svg.appendChild(svgEl('line', { x1: M.l, x2: W - M.r, y1: yy, y2: yy, class: 'grid' }));
    const tx = svgEl('text', { x: M.l - 9, y: yy + 3.5, class: 'tick', 'text-anchor': 'end' });
    tx.textContent = axisFmt(t) + (state.metric === 'yoy' ? '%' : '');
    svg.appendChild(tx);
  });
  if (state.metric === 'yoy') {
    const z = yScale(0);
    svg.appendChild(svgEl('line', { x1: M.l, x2: W - M.r, y1: z, y2: z, class: 'zero' }));
  }

  // area + line
  const d = pts.map(([y, n], i) => `${i ? 'L' : 'M'}${x(y).toFixed(1)},${yScale(n).toFixed(1)}`).join(' ');
  const baseY = yScale(state.metric === 'yoy' ? 0 : lo);
  if (pts.length > 1 && state.metric !== 'yoy') {
    const area = `${d} L${x(pts[pts.length - 1][0]).toFixed(1)},${baseY.toFixed(1)} L${x(pts[0][0]).toFixed(1)},${baseY.toFixed(1)} Z`;
    svg.appendChild(svgEl('path', { d: area, class: 'area' }));
    svg.appendChild(svgEl('path', { d, class: 'line' }));
  } else if (state.metric === 'yoy') {
    const bw = Math.max(1.5, (plotW / Math.max(1, y1 - y0)) * 0.62);
    pts.forEach(([y, n]) => {
      const zx = x(y), z0 = yScale(0), z1 = yScale(n);
      svg.appendChild(svgEl('rect', {
        x: zx - bw / 2, y: Math.min(z0, z1), width: bw, height: Math.max(0.8, Math.abs(z1 - z0)),
        class: n >= 0 ? 'bar up' : 'bar down',
      }));
    });
  } else {
    pts.forEach(([y, n]) => svg.appendChild(svgEl('circle', { cx: x(y), cy: yScale(n), r: 2.4, class: 'dot' })));
  }

  // compare overlays
  cmpVals.forEach((c, i) => {
    let started = false;
    let path = '';
    pts.forEach(([y]) => {
      const n = c.get(y);
      if (!isFinite(n)) { started = false; return; }
      path += `${started ? 'L' : 'M'}${x(y).toFixed(1)},${yScale(n).toFixed(1)} `;
      started = true;
    });
    if (path) svg.appendChild(svgEl('path', { d: path, class: `cmp cmp-${(i % 4) + 1}` }));
  });

  // peak marker
  // The newest year is partial; it can out-total a full year and must not be
  // called the peak (the KPI strip excludes it too).
  let peak = null;
  pts.forEach(([y, n]) => {
    if (y === state.boot.year && pts.length > 1) return;
    if (!peak || n > peak[1]) peak = [y, n];
  });
  if (peak && state.metric !== 'yoy' && pts.length > 3) {
    const px = x(peak[0]), py = yScale(peak[1]);
    svg.appendChild(svgEl('circle', { cx: px, cy: py, r: 3, class: 'peakdot' }));
    const t = svgEl('text', { x: clamp(px, M.l + 20, W - M.r - 20), y: py - 9, class: 'peaklab', 'text-anchor': 'middle' });
    t.textContent = `peak ${peak[0]} · ${fmt(peak[1])}`;
    svg.appendChild(t);
  }

  // selected year
  if (state.year >= y0 && state.year <= y1) {
    const sx = x(state.year);
    svg.appendChild(svgEl('line', { x1: sx, x2: sx, y1: M.t, y2: M.t + plotH, class: 'sel' }));
    const n = vals.get(state.year);
    if (n != null && isFinite(n)) svg.appendChild(svgEl('circle', { cx: sx, cy: yScale(n), r: 3.6, class: 'seldot' }));
  }

  // x ticks
  const hover = svgEl('line', { y1: M.t, y2: M.t + plotH, class: 'hover', opacity: 0 });
  svg.appendChild(hover);
  const xts = yearTicks(y0, y1);
  if (xts.length > 1 && x(xts[xts.length - 1]) - x(xts[xts.length - 2]) < 46) xts.splice(xts.length - 2, 1);
  xts.forEach((y) => {
    const last = y === y1;
    const tx = svgEl('text', {
      x: last ? W - M.r : x(y), y: H - 8, class: 'tick', 'text-anchor': last ? 'end' : 'middle',
    });
    tx.textContent = y === state.boot.year ? `${y} YTD` : String(y);
    svg.appendChild(tx);
  });

  // interaction layer
  const hit = svgEl('rect', {
    x: M.l, y: M.t, width: plotW, height: plotH, fill: 'transparent', class: 'hit',
  });
  svg.appendChild(hit);
  attachBrush(svg, hit, { M, plotW, plotH, x, y0, y1, vals, hover, W });

  host.appendChild(svg);
  renderLegendMain();
}

function attachBrush(svg, hit, g) {
  let down = null;
  const yearAt = (px) => {
    const t = (px - g.M.l) / g.plotW;
    return Math.round(g.y0 + clamp(t, 0, 1) * (g.y1 - g.y0));
  };

  const band = svgEl('rect', { y: g.M.t, height: g.plotH, class: 'brush', opacity: 0 });
  svg.insertBefore(band, hit);

  hit.addEventListener('pointerdown', (e) => {
    hit.setPointerCapture(e.pointerId);
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * svg.viewBox.baseVal.width;
    down = { px, moved: false };
    band.setAttribute('x', px);
    band.setAttribute('width', 0);
    band.setAttribute('opacity', 0.9);
  });

  hit.addEventListener('pointermove', (e) => {
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * svg.viewBox.baseVal.width;
    const yr = yearAt(px);
    g.hover.setAttribute('x1', g.x(yr));
    g.hover.setAttribute('x2', g.x(yr));
    g.hover.setAttribute('opacity', 0.5);
    if (down) {
      const a = Math.min(down.px, px), b = Math.max(down.px, px);
      if (Math.abs(px - down.px) > 3) down.moved = true;
      band.setAttribute('x', a);
      band.setAttribute('width', b - a);
    }
    showTip(e, yr);
  });

  const finish = (e) => {
    if (!down) return;
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * svg.viewBox.baseVal.width;
    const a = yearAt(Math.min(down.px, px)), b = yearAt(Math.max(down.px, px));
    band.setAttribute('opacity', 0);
    if (down.moved && b - a >= 1) {
      state.range = [Math.max(a, minYear()), Math.min(b, maxYear())];
      drawAll(false);
    } else {
      selectYear(yearAt(px));
    }
    down = null;
  };
  hit.addEventListener('pointerup', finish);
  hit.addEventListener('pointercancel', () => { down = null; band.setAttribute('opacity', 0); });
  hit.addEventListener('pointerleave', () => {
    g.hover.setAttribute('opacity', 0);
    hideTip();
  });
}

const minYear = () => (state.ys.length ? state.ys[0] : 1900);
const maxYear = () => (state.ys.length ? state.ys[state.ys.length - 1] : CUR);

function showTip(e, year) {
  const tip = $('#tip');
  const val = state.metric === 'annual' ? state.v[year] : state.metric === 'cumulative'
    ? state.ys.filter((y) => y <= year).reduce((a, y) => a + (state.v[y] || 0), 0)
    : null;
  let html = `<span class="sg-label">${year}${year === state.boot.year ? ' · YTD' : ''}</span>`;
  if (state.metric === 'yoy') {
    const prev = state.v[year - 1];
    html += `<strong class="sg-num">${prev ? pct(((state.v[year] - prev) / prev) * 100) : '—'}</strong>`;
  } else if (val != null) {
    html += `<strong class="sg-num">${indian(val)}</strong>`;
  }
  state.compareData.forEach((c) => {
    const n = c.v[year];
    if (n != null) html += `<span class="tiprow"><i class="sg-swatch"></i>${c.shortName}<span class="sg-num">${fmt(n)}</span></span>`;
  });
  tip.innerHTML = html;
  tip.classList.add('on');
  const pad = 14;
  const r = tip.getBoundingClientRect();
  tip.style.left = `${clamp(e.clientX + pad, 8, window.innerWidth - r.width - 8)}px`;
  tip.style.top = `${clamp(e.clientY - r.height - 12, 8, window.innerHeight - r.height - 8)}px`;
}

const hideTip = () => $('#tip').classList.remove('on');

/* ------------------------------------------------------------- composition */

function drawComp() {
  const host = $('#hostComp');
  host.textContent = '';
  const bd = state.bd[state.dim];
  if (!bd) {
    host.appendChild(el('p', 'notice', state.bdPending[state.dim] ? 'Loading the matrix…' : DEEP_NOTE));
    return;
  }
  const W = Math.max(320, host.clientWidth || 620);
  const H = 300;
  const M = { t: 14, r: 12, b: 24, l: 50 };
  const plotW = W - M.l - M.r;
  const plotH = H - M.t - M.b;

  const [a, b] = state.range;
  const yrs = bd.years.filter((y) => y >= a && y <= b);
  if (!yrs.length) { host.appendChild(el('p', 'notice', 'No years in view.')); return; }

  // rank by total inside the window
  const rows = bd.series.map((s) => {
    let t = 0;
    yrs.forEach((y) => { t += s.values[y] || 0; });
    return { ...s, win: t };
  }).filter((s) => s.win > 0).sort((p, q) => q.win - p.win);

  if (!rows.length) { host.appendChild(el('p', 'notice', 'Nothing recorded in this window.')); return; }

  const top = rows.slice(0, state.topN);
  const rest = rows.slice(state.topN);
  const stacks = top.map((s) => s);
  if (rest.length) {
    const merged = { key: `Other (${rest.length})`, other: true, values: {} };
    yrs.forEach((y) => { merged.values[y] = rest.reduce((acc, s) => acc + (s.values[y] || 0), 0); });
    stacks.push(merged);
  }

  const totals = yrs.map((y) => stacks.reduce((acc, s) => acc + (s.values[y] || 0), 0));
  const yMax = Math.max(...totals) * 1.02;
  const bw = plotW / yrs.length;
  const inner = Math.max(1, bw * 0.74);
  const yScale = (n) => M.t + plotH - (n / (yMax || 1)) * plotH;

  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'chart' });

  niceTicks(0, yMax, 4).forEach((t) => {
    const yy = yScale(t);
    svg.appendChild(svgEl('line', { x1: M.l, x2: W - M.r, y1: yy, y2: yy, class: 'grid' }));
    const tx = svgEl('text', { x: M.l - 9, y: yy + 3.5, class: 'tick', 'text-anchor': 'end' });
    tx.textContent = state.pct ? `${Math.round(t)}%` : axisFmt(t);
    svg.appendChild(tx);
  });

  // One brand hue on the leading series (the thing this dashboard is about),
  // greys behind it — colour where the series must be told apart, nowhere else.
  // The greys are spread across the whole ramp however many series there are,
  // so five series are four clear steps apart, not four of eight.
  const segClass = (i) => (i === 0 ? 'cseg brand'
    : `cseg c${Math.max(1, Math.min(8, Math.round(1 + ((i - 1) * 7) / Math.max(1, stacks.length - 2))))}`);
  const segOpacity = () => 0.9;

  stacks.forEach((s, si) => {
    if (state.hidden.has(s.key)) return;
    let acc = 0;
    yrs.forEach((y) => {
      const n = s.values[y] || 0;
      if (!n) return;
      const total = totals[y] || 1;
      const h = state.pct ? (n / total) * plotH : (n / (yMax || 1)) * plotH;
      const yy = state.pct ? M.t + plotH - acc - h : yScale(acc + n);
      const x0 = M.l + yrs.indexOf(y) * bw + (bw - inner) / 2;
      svg.appendChild(svgEl('rect', {
        x: x0.toFixed(1), y: yy.toFixed(1), width: inner.toFixed(1), height: Math.max(0.6, h).toFixed(1),
        class: segClass(si),
        'fill-opacity': segOpacity().toFixed(2),
        'data-key': s.key,
        'data-year': y,
      }));
      acc += h;
    });
  });

  // the partial year is marked on the axis and by a dashed rule at its edge
  const curIdx = yrs.indexOf(state.boot.year);
  if (curIdx >= 0) {
    svg.appendChild(svgEl('line', {
      x1: M.l + curIdx * bw, x2: M.l + curIdx * bw, y1: M.t, y2: M.t + plotH, class: 'sel',
    }));
  }

  const cts = yearTicks(a, b);
  if (cts.length > 1 && (yrs.indexOf(cts[cts.length - 1]) - yrs.indexOf(cts[cts.length - 2])) * bw < 46) {
    cts.splice(cts.length - 2, 1);
  }
  cts.forEach((y) => {
    const last = y === yrs[yrs.length - 1];
    const tx = svgEl('text', {
      x: last ? Math.min(M.l + (yrs.indexOf(y) + 0.5) * bw, W - M.r) : M.l + (yrs.indexOf(y) + 0.5) * bw,
      y: H - 8, class: 'tick', 'text-anchor': last ? 'end' : 'middle',
    });
    tx.textContent = y === state.boot.year ? `${y} YTD` : String(y);
    svg.appendChild(tx);
  });

  const hit = svgEl('rect', { x: M.l, y: M.t, width: plotW, height: plotH, fill: 'transparent' });
  svg.appendChild(hit);

  const segAt = (cx, cy) => {
    const idx = Math.floor((cx - M.l) / bw);
    const y = yrs[idx];
    if (y == null) return { y: null, key: null };
    const target = svg.querySelectorAll(`rect.cseg[data-year="${y}"]`);
    for (const r of target) {
      const yy = +r.getAttribute('y');
      const hh = +r.getAttribute('height');
      if (cy >= yy && cy <= yy + hh) return { y, key: r.getAttribute('data-key') };
    }
    return { y, key: null };
  };

  const toLocal = (e) => {
    const r = svg.getBoundingClientRect();
    return {
      cx: ((e.clientX - r.left) / r.width) * W,
      cy: ((e.clientY - r.top) / r.height) * H,
    };
  };

  hit.addEventListener('click', (e) => {
    const { cx, cy } = toLocal(e);
    const hitInfo = segAt(cx, cy);
    if (hitInfo.key && e.shiftKey) drill(state.dim, hitInfo.key);
    else if (hitInfo.y) selectYear(hitInfo.y);
  });

  hit.addEventListener('pointermove', (e) => {
    const { cx, cy } = toLocal(e);
    const { y, key } = segAt(cx, cy);
    const tip = $('#tip');
    if (!y) { hideTip(); return; }
    const s = stacks.find((x) => x.key === key);
    const v = s ? (s.values[y] || 0) : 0;
    const tot = totals[yrs.indexOf(y)] || 1;
    tip.innerHTML = `<span class="sg-label">${y}</span><strong class="sg-num">${s ? s.key : 'total'}</strong>`
      + `<span class="tiprow">${fmt(v)}${state.pct ? ` · ${((v / tot) * 100).toFixed(1)}%` : ''}</span>`;
    tip.classList.add('on');
    tip.style.left = `${clamp(e.clientX + 14, 8, window.innerWidth - 220)}px`;
    tip.style.top = `${clamp(e.clientY - 52, 8, window.innerHeight - 80)}px`;
  });
  hit.addEventListener('pointerleave', hideTip);

  host.appendChild(svg);
  renderLegendComp(stacks, yrs);
}

function renderLegendComp(stacks, yrs) {
  const host = $('#legendComp');
  host.textContent = '';
  stacks.forEach((s, i) => {
    const b = el('button', 'legenditem' + (state.hidden.has(s.key) ? ' off' : ''));
    b.type = 'button';
    const g = Math.max(1, Math.min(8, Math.round(1 + ((i - 1) * 7) / Math.max(1, stacks.length - 2))));
    b.innerHTML = `<i class="swatch ${i === 0 ? 'b1' : 'c' + g}"></i><span></span>`;
    b.querySelector('span').textContent = s.key;
    b.title = 'Shift-click to drill into this value';
    const svg = $('#hostComp svg');
    const isolate = (on) => {
      if (!svg) return;
      svg.querySelectorAll('rect.cseg').forEach((r) => {
        r.style.opacity = on ? (r.dataset.key === s.key ? '1' : '0.15') : '';
      });
    };
    b.addEventListener('pointerenter', () => isolate(true));
    b.addEventListener('pointerleave', () => isolate(false));
    b.addEventListener('click', (e) => {
      if (e.shiftKey) drill(state.dim, s.key);
      else {
        if (state.hidden.has(s.key)) state.hidden.delete(s.key); else state.hidden.add(s.key);
        drawComp(); syncHash();
      }
    });
    host.appendChild(b);
  });
}

/* --------------------------------------------------------------- heatmap */

function drawHeat() {
  const host = $('#hostHeat');
  host.textContent = '';
  const bd = state.bd[state.dim];
  if (!bd) { host.appendChild(el('p', 'notice', state.bdPending[state.dim] ? 'Loading…' : DEEP_NOTE)); return; }
  const W = Math.max(320, host.clientWidth || 900);
  const [a, b] = state.range;
  const yrs = bd.years.filter((y) => y >= a && y <= b);
  const rows = bd.series.slice().sort((p, q) => q.total - p.total).slice(0, 12);
  const rowH = 22;
  const M = { t: 8, r: 12, b: 24, l: 206 };
  const H = M.t + rows.length * rowH + M.b;
  const plotW = W - M.l - M.r;
  const cw = plotW / Math.max(1, yrs.length);

  let max = 0;
  bd.series.forEach((r) => yrs.forEach((y) => { max = Math.max(max, r.values[y] || 0); }));
  $('#heatPeak').textContent = max ? `peak cell ${indian(max)}` : '';

  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'chart' });

  rows.forEach((r, ri) => {
    const g = svgEl('g');
    const ttl = svgEl('title');
    ttl.textContent = `${r.key} — ${indian(r.total)} on the register, ${r.values[yrs[yrs.length - 1]] || 0} latest year`;
    g.appendChild(ttl);
    const ty = svgEl('text', { x: M.l - 10, y: M.t + ri * rowH + rowH / 2 + 3.5, class: 'tick', 'text-anchor': 'end' });
    ty.textContent = r.key.length > 26 ? r.key.slice(0, 25) + '…' : r.key;
    g.appendChild(ty);
    svg.appendChild(g);
    yrs.forEach((y) => {
      const v = r.values[y] || 0;
      if (!v) return;
      const t = Math.pow(v / max, 0.5);
      svg.appendChild(svgEl('rect', {
        x: (M.l + yrs.indexOf(y) * cw).toFixed(1), y: M.t + ri * rowH + 3,
        width: Math.max(1, cw - 1).toFixed(1), height: rowH - 7,
        class: 'cell', 'fill-opacity': (0.07 + 0.93 * t).toFixed(3),
        'data-row': ri, 'data-year': y,
      }));
    });
  });

  if (state.year >= a && state.year <= b) {
    const xi = M.l + yrs.indexOf(state.year) * cw;
    svg.appendChild(svgEl('line', {
      x1: xi, x2: xi, y1: M.t - 2, y2: M.t + rows.length * rowH, class: 'sel',
    }));
    svg.appendChild(svgEl('line', {
      x1: xi + cw, x2: xi + cw, y1: M.t - 2, y2: M.t + rows.length * rowH, class: 'sel',
    }));
  }

  yearTicks(a, b).forEach((y) => {
    const tx = svgEl('text', { x: M.l + (yrs.indexOf(y) + 0.5) * cw, y: H - 8, class: 'tick', 'text-anchor': 'middle' });
    tx.textContent = String(y);
    svg.appendChild(tx);
  });

  svg.addEventListener('click', (e) => {
    const cell = e.target.closest('rect.cell');
    if (!cell) return;
    const y = +cell.dataset.year;
    const r = rows[+cell.dataset.row];
    if (e.shiftKey && r) drill(state.dim, r.key);
    else selectYear(y);
  });
  svg.addEventListener('pointermove', (e) => {
    const cell = e.target.closest('rect.cell');
    if (!cell) { hideTip(); return; }
    const y = +cell.dataset.year;
    const r = rows[+cell.dataset.row];
    const tip = $('#tip');
    tip.innerHTML = `<span class="sg-label">${y} · ${r.key}</span><strong class="sg-num">${indian(r.values[y] || 0)}</strong>`;
    tip.classList.add('on');
    tip.style.left = `${clamp(e.clientX + 14, 8, window.innerWidth - 200)}px`;
    tip.style.top = `${clamp(e.clientY - 46, 8, window.innerHeight - 70)}px`;
  });
  svg.addEventListener('pointerleave', hideTip);

  host.appendChild(svg);
}

/* ----------------------------------------------------------- year detail */

const YEAR_DIMS = [
  ['vehicleClasses', 'Vehicle class'],
  ['vehicleFuels', 'Fuel'],
  ['vehicleSubCategories', 'Category'],
  ['vehicleEmissions', 'Emission norm'],
  ['vehicleStatus', 'Status'],
];

async function ensureYearDims() {
  for (const [dim] of YEAR_DIMS) {
    if (state.bd[dim] || state.bdPending[dim]) continue;
    state.bdPending[dim] = true;
    breakdownFor(state.scope, dim).then((bd) => {
      state.bdPending[dim] = false;
      if (bd) { state.bd[dim] = bd; if (state.dim === dim || dim === 'vehicleClasses') drawAll(false); else renderYear(); }
    });
  }
}

function renderYear() {
  const host = $('#yearDetail');
  host.textContent = '';
  const year = state.year;
  $('#yearSub').textContent = year === state.boot.year
    ? `${year} is year to date — ${new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`
    : `Registered at this office during ${year}`;

  let shown = 0;
  YEAR_DIMS.forEach(([dim, label]) => {
    const bd = state.bd[dim];
    const col = el('div', 'ycol');
    col.appendChild(el('span', 'sg-label', label));
    if (!bd) {
      col.appendChild(el('p', 'sg-muted tiny', state.bdPending[dim] ? 'loading…' : 'not in this build'));
    } else {
      const items = bd.series
        .map((s) => ({ key: s.key, v: s.values[year] || 0 }))
        .filter((x) => x.v > 0)
        .sort((p, q) => q.v - p.v)
        .slice(0, 5);
      const sum = bd.series.reduce((acc, s) => acc + (s.values[year] || 0), 0) || 1;
      if (!items.length) col.appendChild(el('p', 'sg-muted tiny', 'nothing recorded'));
      items.forEach((it) => {
        const row = el('div', 'yrow');
        const bar = el('div', 'ybar sg-mark');
        bar.style.setProperty('--mark-color', 'var(--chart-1)');
        bar.style.width = `${Math.max(3, (it.v / items[0].v) * 100)}%`;
        const head = el('div', 'yline');
        const nm = el('span', 'yname', it.key);
        nm.title = `${it.key} — ${indian(it.v)}`;
        head.appendChild(nm);
        head.appendChild(el('span', 'yval sg-num', fmt(it.v)));
        const share = el('span', 'yshare sg-muted sg-num', `${((it.v / sum) * 100).toFixed(1)}%`);
        row.appendChild(head);
        row.appendChild(share);
        row.appendChild(bar);
        col.appendChild(row);
      });
      shown++;
    }
    host.appendChild(col);
  });

  if (!shown) host.appendChild(el('p', 'notice', DEEP_NOTE));
}

/* ---------------------------------------------------------------- table */

function tableRows() {
  const rows = visibleYears().map((y) => {
    const v = state.v[y] || 0;
    const prev = state.v[y - 1];
    const cum = state.ys.filter((x) => x <= y).reduce((acc, x) => acc + (state.v[x] || 0), 0);
    return {
      year: y, value: v,
      // A year to date has no comparable year-on-year figure.
      yoy: prev && y !== state.boot.year ? ((v - prev) / prev) * 100 : null,
      cum, share: state.total ? (v / state.total) * 100 : 0,
    };
  });
  const q = state.query.trim();
  const filtered = q ? rows.filter((r) => String(r.year).includes(q)) : rows;
  const k = state.sortKey, dir = state.sortDir;
  filtered.sort((p, q2) => {
    const a = p[k], b = q2[k];
    if (a == null && b == null) return 0;
    if (a == null) return 1;
    if (b == null) return -1;
    return (a < b ? -1 : a > b ? 1 : 0) * dir;
  });
  return filtered;
}

function renderTable() {
  const body = $('#tableBody');
  body.textContent = '';
  const rows = tableRows();
  $('#tableSub').textContent = `${rows.length} years · ${fmt(state.total)} on the register`
    + ` · ${state.boot.year} is year to date, so it carries no YoY`;
  const frag = document.createDocumentFragment();
  rows.forEach((r) => {
    const tr = document.createElement('tr');
    tr.className = r.year === state.year ? 'on' : '';
    tr.innerHTML = `<td class="num">${r.year}${r.year === state.boot.year ? ' <span class="tag ytd">YTD</span>' : ''}</td>
      <td class="num">${indian(r.value)}</td>
      <td class="num ${r.yoy > 0 ? 'up' : r.yoy < 0 ? 'down' : ''}">${r.yoy == null ? '—' : pct(r.yoy)}</td>
      <td class="num">${indian(r.cum)}</td>
      <td class="num">${r.share.toFixed(2)}%</td>`;
    tr.addEventListener('click', () => selectYear(r.year));
    frag.appendChild(tr);
  });
  body.appendChild(frag);
}

/* -------------------------------------------------------------- insights */

function renderInsights() {
  const host = $('#insights');
  host.textContent = '';
  const ys = state.ys;
  if (!ys.length) return;
  const live = ys.filter((y) => y !== state.boot.year);
  const add = (html) => {
    const li = document.createElement('li');
    li.innerHTML = html;
    host.appendChild(li);
  };

  const peak = live.reduce((best, y) => (!best || state.v[y] > state.v[best] ? y : best), null);
  if (peak) {
    const share = state.total ? ((state.v[peak] / state.total) * 100).toFixed(0) : '—';
    add(`<strong>Peak year:</strong> ${peak} with <span class="sg-num">${indian(state.v[peak])}</span> registrations — ${share}% of everything on the register.`);
  }

  const isYTD = ys.includes(state.boot.year);
  if (isYTD) {
    const y = state.boot.year;
    const prev = state.v[y - 1];
    if (prev) {
      const share = (state.v[y] / prev) * 100;
      add(`<strong>${y} is partial:</strong> <span class="sg-num">${indian(state.v[y])}</span> by `
        + new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long' })
        + ` — ${share.toFixed(0)}% of the whole of ${y - 1}. Never read this as annual growth.`);
    }
  }

  let rise = null, fall = null;
  live.forEach((y, i) => {
    const p = live[i - 1];
    if (!p || !state.v[p] || state.v[y] < state.v[peak] * 0.01) return;
    const ch = ((state.v[y] - state.v[p]) / state.v[p]) * 100;
    if (!rise || ch > rise.ch) rise = { y, ch };
    if (!fall || ch < fall.ch) fall = { y, ch };
  });
  if (rise) add(`<strong>Sharpest rise:</strong> ${rise.y}, <span class="sg-num">${pct(rise.ch)}</span> on the year before.`);
  if (fall && fall.ch < 0) add(`<strong>Sharpest fall:</strong> ${fall.y}, <span class="sg-num">${pct(fall.ch)}</span> on the year before.`);

  const ten = live.filter((y) => y >= state.boot.year - 11);
  if (ten.length > 10) {
    const a = ten[0], b = ten[ten.length - 1];
    if (state.v[a] > 0) {
      const cagr = (Math.pow(state.v[b] / state.v[a], 1 / (b - a)) - 1) * 100;
      add(`<strong>Ten-year CAGR:</strong> <span class="sg-num">${pct(cagr, 1)}</span> a year, ${a} → ${b}.`);
    }
  }

  const five = live.slice(-5);
  if (five.length) {
    const avg = five.reduce((acc, y) => acc + state.v[y], 0) / five.length;
    add(`<strong>Last five full years:</strong> an average of <span class="sg-num">${indian(avg)}</span> a year.`);
  }

  const cls = state.bd[state.dim];
  if (cls) {
    const top = cls.series.slice().sort((p, q) => q.total - p.total)[0];
    const sum = cls.series.reduce((acc, s) => acc + s.total, 0) || 1;
    if (top) {
      add(`<strong>${top.key}</strong> is <span class="sg-num">${((top.total / sum) * 100).toFixed(0)}%</span> `
        + `of every ${state.boot.dims.find((d) => d.key === state.dim).label.toLowerCase()} ever recorded here.`);
    }
  }

  if (state.drill) {
    add(`<strong>Drilled:</strong> ${state.drill.value} only — ${fmt(state.total)} registrations. Press Esc to clear.`);
  }
}

/* ------------------------------------------------------------------ KPIs */

function renderKpis() {
  const host = $('#kpis');
  host.textContent = '';
  const ys = state.ys;
  const lastFull = ys.includes(state.boot.year) ? state.boot.year - 1 : ys[ys.length - 1];
  const yoy = state.v[lastFull] && state.v[lastFull - 1]
    ? ((state.v[lastFull] - state.v[lastFull - 1]) / state.v[lastFull - 1]) * 100 : null;
  const tenA = lastFull - 10;
  const cagr = state.v[tenA] > 0 ? (Math.pow(state.v[lastFull] / state.v[tenA], 1 / 10) - 1) * 100 : null;
  const peak = ys.filter((y) => y !== state.boot.year).reduce((b, y) => (!b || state.v[y] > state.v[b] ? y : b), null);
  const asOn = state.mode === 'live'
    ? new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : new Date(state.boot.generated).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  const ytd = state.v[state.boot.year];
  const prev = state.v[state.boot.year - 1];

  const cards = [
    { label: 'On the register', value: fmt(state.total), sub: `as on ${asOn}` },
    {
      label: `${state.boot.year} so far`, value: ytd ? fmt(ytd) : '—',
      sub: prev ? `${((ytd / prev) * 100).toFixed(0)}% of the whole of ${state.boot.year - 1}` : 'year to date',
      tag: 'YTD',
    },
    {
      label: `${lastFull} full year`, value: state.v[lastFull] ? fmt(state.v[lastFull]) : '—',
      sub: yoy == null ? '' : `${pct(yoy)} vs ${lastFull - 1}`,
      delta: yoy,
    },
    { label: '10-year CAGR', value: cagr == null ? '—' : pct(cagr, 1), sub: `${tenA} → ${lastFull}`, delta: cagr },
    {
      label: 'Peak year', value: peak ? String(peak) : '—',
      sub: peak ? `${fmt(state.v[peak])} registrations` : '',
    },
    {
      label: 'Years on record', value: String(ys.length),
      sub: `${ys[0]} – ${ys[ys.length - 1]}`,
    },
  ];

  cards.forEach((c) => {
    const card = el('div', 'kpi sg-card');
    const head = el('div', 'kpi-head');
    head.appendChild(el('span', 'sg-label', c.label));
    if (c.tag) head.appendChild(el('span', 'tag ytd', c.tag));
    card.appendChild(head);
    card.appendChild(el('strong', 'kpi-value sg-num', c.value));
    const sub = el('span', 'kpi-sub sg-muted');
    sub.textContent = c.sub || '';
    if (c.delta != null) sub.classList.add(c.delta >= 0 ? 'up' : 'down');
    card.appendChild(sub);
    host.appendChild(card);
  });
}

/* ---------------------------------------------------------------- legend */

function renderLegendMain() {
  const host = $('#legendMain');
  host.textContent = '';
  const self = el('span', 'legenditem static');
  self.innerHTML = `<i class="swatch c0"></i><span></span>`;
  self.querySelector('span').textContent = state.scope.name;
  self.querySelector('i').classList.add('mainline');
  host.appendChild(self);
  state.compareData.forEach((c, i) => {
    const b = el('button', 'legenditem');
    b.type = 'button';
    b.innerHTML = `<i class="swatch cmp-i cmp-${(i % 4) + 1}"></i><span></span><em>×</em>`;
    b.querySelector('span').textContent = c.shortName;
    b.title = 'Remove from the comparison';
    b.addEventListener('click', () => removeCompare(c.id));
    host.appendChild(b);
  });
}

/* -------------------------------------------------------------- controls */

function selectYear(y) {
  state.year = clamp(y, minYear(), maxYear());
  if ($('#selYear').value !== String(state.year)) $('#selYear').value = String(state.year);
  syncHash();
  drawMain();
  drawHeat();
  renderYear();
  renderTable();
}

async function setScope(id) {
  const scopes = await scopesFor(state.stateCode);
  const scope = scopes.find((s) => s.id === id) || scopes[0];
  if (!scope) return;
  state.scope = scope;
  const d = await seriesFor(scope);
  state.base = { v: d.years, ys: Object.keys(d.years).map(Number).sort((a, b) => a - b), total: d.total };
  state.drill = null;
  state.bd = {};
  state.bdPending = {};
  applyDrill();
  state.range = [minYear(), maxYear()];
  state.year = state.base.ys.includes(state.boot.year) ? state.boot.year : state.base.ys[state.base.ys.length - 1];
  state.compare = state.compare.filter((c) => c !== id);
  await loadCompare();
  syncControls();
  drawAll();
  loadBreakdown(state.dim).then(() => { drawComp(); drawHeat(); renderInsights(); });
  ensureYearDims();
  syncHash();
}

function applyDrill() {
  if (!state.drill) {
    state.v = state.base.v;
    state.ys = state.base.ys;
    state.total = state.base.total;
    return;
  }
  const bd = state.bd[state.drill.dim];
  const s = bd && bd.series.find((x) => x.key === state.drill.value);
  if (!s) { state.drill = null; applyDrill(); return; }
  state.v = s.values;
  state.ys = Object.keys(s.values).map(Number).sort((a, b) => a - b);
  state.total = s.total;
  state.range = [state.ys[0], state.ys[state.ys.length - 1]];
  if (state.year < state.range[0] || state.year > state.range[1]) {
    state.year = state.ys[state.ys.length - 1];
  }
}

async function drill(dim, value) {
  await loadBreakdown(dim);
  state.drill = { dim, value };
  applyDrill();
  syncControls();
  drawAll();
  syncHash();
}

function clearDrill() {
  if (!state.drill) return;
  state.drill = null;
  applyDrill();
  state.range = [minYear(), maxYear()];
  syncControls();
  drawAll();
  syncHash();
}

function loadBreakdown(dim) {
  if (state.bd[dim]) return Promise.resolve(state.bd[dim]);
  if (state.bdPending[dim]) return state.bdPending[dim];
  const p = breakdownFor(state.scope, dim).then((bd) => {
    state.bdPending[dim] = false;
    if (bd) state.bd[dim] = bd;
    return bd;
  });
  state.bdPending[dim] = p;
  return p;
}

async function loadCompare() {
  const out = [];
  for (const id of state.compare) {
    const scope = await findScope(id);
    if (!scope) continue;
    const d = await seriesFor(scope);
    const ys = Object.keys(d.years).map(Number).sort((a, b) => a - b);
    const cum = {}; let acc = 0;
    ys.forEach((y) => { acc += d.years[y] || 0; cum[y] = acc; });
    const yoy = {};
    ys.forEach((y, i) => { const p = ys[i - 1]; yoy[y] = p && d.years[p] ? ((d.years[y] - d.years[p]) / d.years[p]) * 100 : null; });
    out.push({
      id: scope.id, name: scope.name,
      shortName: scope.rto === '0' ? `All ${scope.state}` : scope.name.split(' - ')[0].slice(0, 22),
      v: d.years, cum, yoy,
    });
  }
  state.compareData = out;
}

async function findScope(id) {
  const [st] = id.split('|');
  if (state.boot.scopes) return state.boot.scopes.find((s) => s.id === id) || null;
  const list = await scopesFor(st);
  return list.find((s) => s.id === id) || null;
}

async function addCompare(id) {
  if (!id || state.compare.includes(id) || id === state.scope.id || state.compare.length >= 4) return;
  state.compare.push(id);
  await loadCompare();
  drawAll(false);
  syncHash();
}

async function removeCompare(id) {
  state.compare = state.compare.filter((c) => c !== id);
  await loadCompare();
  drawAll(false);
  syncHash();
}

/* ------------------------------------------------------------------ hash */

function syncHash() {
  const h = new URLSearchParams();
  h.set('s', state.scope ? state.scope.state : state.stateCode);
  h.set('r', state.scope ? state.scope.rto : '0');
  if (state.metric !== 'annual') h.set('m', state.metric);
  if (state.dim !== 'vehicleClasses') h.set('d', state.dim);
  if (state.topN !== 8) h.set('n', String(state.topN));
  if (state.pct) h.set('p', '1');
  if (state.fmt !== 'in') h.set('f', 'plain');
  if (state.log) h.set('l', '1');
  if (state.theme !== 'dark') h.set('t', 'light');
  if (state.range[0] !== minYear() || state.range[1] !== maxYear()) h.set('y', `${state.range[0]}-${state.range[1]}`);
  if (state.drill) h.set('x', `${state.drill.dim}:${state.drill.value}`);
  if (state.compare.length) h.set('c', state.compare.join(','));
  history.replaceState(null, '', '#' + h.toString());
}

function readHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  return {
    state: h.get('s'), rto: h.get('r'), metric: h.get('m'), dim: h.get('d'),
    topN: h.get('n'), pct: h.get('p'), fmt: h.get('f'), log: h.get('l'),
    theme: h.get('t'), range: h.get('y'), drill: h.get('x'), compare: h.get('c'),
  };
}

/* --------------------------------------------------------------- drawing */

function drawAll(withYear = true) {
  renderKpis();
  drawMain();
  drawComp();
  drawHeat();
  renderInsights();
  renderTable();
  if (withYear) renderYear();
  renderProv();
  updateTop();
}

function renderProv() {
  // The check is about the scope's own series, never the drilled one: a drill
  // has a different year set and its own total, so comparing the two lies.
  const integ = state.base.ys.reduce((acc, y) => acc + (state.base.v[y] || 0), 0);
  const ok = integ === state.base.total;
  $('#provLine').innerHTML = state.mode === 'live'
    ? 'Live from <span class="sg-mono">analytics.parivahan.gov.in</span>, cached 6 h by the local proxy.'
    : `Baked <strong>${new Date(state.boot.generated).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</strong> from the VAHAN register. The published page cannot call the API directly — the government sends <span class="sg-mono">Cross-Origin-Resource-Policy: same-origin</span>. Re-bake with <span class="sg-mono">scripts/bake_site.py</span>.`;
  $('#provIntegrity').innerHTML = state.base.ys.length
    ? `Σ yearly = <span class="sg-num">${indian(integ)}</span> ${ok ? '= cumulative total ✓' : `≠ total <span class="sg-num">${indian(state.base.total)}</span> ✗`}`
    : '';
  $('#footProv').textContent = state.mode === 'live'
    ? 'Source: Ministry of Road Transport & Highways — VAHAN (analytics.parivahan.gov.in). '
    : `Source: Ministry of Road Transport & Highways — VAHAN, snapshot of ${new Date(state.boot.generated).toLocaleDateString('en-IN')}. `;
}

function updateTop() {
  if (!state.scope) return;
  $('#topScope').textContent = state.scope.name;
  // The scope line describes the office, not the drill.
  $('#topSub').textContent = state.drill
    ? `${indian(state.base.total)} on the register · filtered to ${state.drill.value}`
    : `${indian(state.base.total)} on the register · ${state.base.ys.length} years`;
  $('#modeBadge').textContent = state.mode === 'live' ? 'live' : 'baked snapshot';
  $('#modeBadge').title = state.mode === 'live'
    ? 'Reading the Parivahan API through the local proxy'
    : 'Reading the baked snapshot shipped with this page — the API refuses cross-origin calls';
  $('#modeBadge').classList.toggle('brand', state.mode === 'live');
}

/* --------------------------------------------------------------- controls */

function buildSelections() {
  const sel = $('#selState');
  sel.textContent = '';
  state.boot.states.forEach((s) => {
    const o = document.createElement('option');
    o.value = s.code;
    o.textContent = s.name;
    sel.appendChild(o);
  });
  sel.value = state.stateCode;

  const dim = $('#selDim');
  dim.textContent = '';
  state.boot.dims.forEach((d) => {
    const o = document.createElement('option');
    o.value = d.key;
    o.textContent = d.label;
    dim.appendChild(o);
  });
  dim.value = state.dim;

  const yr = $('#selYear');
  yr.textContent = '';
  state.ys.forEach((y) => {
    const o = document.createElement('option');
    o.value = String(y);
    o.textContent = String(y);
    yr.appendChild(o);
  });
  yr.value = String(state.year);
}

async function fillOffices() {
  const list = await scopesFor(state.stateCode);
  const sel = $('#selOffice');
  sel.textContent = '';
  const deep = state.boot.deep || [];

  const groups = [
    ['State', list.filter((s) => s.kind === 'state')],
    ['Offices', list.filter((s) => s.kind !== 'state' && !/FITNESS|CENTER|PVT|LTD|MOTORS|ENTERPRISES|ASSOCIATES|COMPANY/i.test(s.name))],
    ['Fitness centres & dealers', list.filter((s) => s.kind !== 'state' && /FITNESS|CENTER|PVT|LTD|MOTORS|ENTERPRISES|ASSOCIATES|COMPANY/i.test(s.name))],
  ];
  groups.forEach(([label, items]) => {
    if (!items.length) return;
    const g = document.createElement('optgroup');
    g.label = label;
    items.forEach((s) => {
      const o = document.createElement('option');
      o.value = s.id;
      o.textContent = s.name + (deep.includes(s.id) ? ' ◆' : '');
      g.appendChild(o);
    });
    sel.appendChild(g);
  });
  sel.value = state.scope.id;

  const add = $('#selAdd');
  add.textContent = '';
  const all = state.boot.scopes || list;
  const ph = document.createElement('option');
  ph.value = '';
  ph.textContent = 'add an office to compare…';
  add.appendChild(ph);
  all.filter((s) => s.id !== state.scope.id).forEach((s) => {
    const o = document.createElement('option');
    o.value = s.id;
    o.textContent = s.state === state.stateCode ? s.name : `${s.name}`;
    add.appendChild(o);
  });
  add.value = '';
}

function syncControls() {
  $('#selOffice').value = state.scope.id;
  const ysel = $('#selYear');
  const years = state.ys;
  if (ysel.options.length !== years.length) {
    ysel.textContent = '';
    years.forEach((y) => {
      const o = document.createElement('option');
      o.value = String(y);
      o.textContent = String(y);
      ysel.appendChild(o);
    });
  }
  ysel.value = String(state.year);
  $('#topScope').textContent = state.scope.name;
  $$('#segMetric .sg-btn').forEach((b) => b.classList.toggle('sg-chosen', b.dataset.metric === state.metric));
  $$('#segRange .sg-btn').forEach((b) => {
    const target = b.dataset.range === 'all' ? [minYear(), maxYear()] : [+state.boot.year - +b.dataset.range, maxYear()];
    b.classList.toggle('sg-chosen', b.dataset.range !== 'all' && target[0] === state.range[0] && target[1] === state.range[1]);
  });
  $$('#segPct .sg-btn').forEach((b) => b.classList.toggle('sg-chosen', (b.dataset.pct === '1') === state.pct));
  $$('#segFmt .sg-btn').forEach((b) => b.classList.toggle('sg-chosen', b.dataset.fmt === state.fmt));
  $('#btnLog').classList.toggle('sg-chosen', state.log);
  $('#btnLog').setAttribute('aria-pressed', String(state.log));
  $('#selDim').value = state.dim;
  $('#selTop').value = String(state.topN);
  $('#cmpCount').textContent = `${state.compare.length} / 4`;
  $('#cmpChips').textContent = '';
  state.compareData.forEach((c) => {
    const chip = el('button', 'chip sg-control');
    chip.type = 'button';
    chip.innerHTML = '<span></span><em>×</em>';
    chip.querySelector('span').textContent = c.shortName;
    chip.title = 'Remove';
    chip.addEventListener('click', () => removeCompare(c.id));
    $('#cmpChips').appendChild(chip);
  });
  const mainSub = state.drill
    ? `Drilled to ${state.drill.value} — Esc clears it.`
    : 'Drag across the plot to zoom · click a year to inspect it.';
  $('#mainSub').textContent = mainSub;
  $('#mainFoot').textContent = state.metric === 'yoy'
    ? 'Year-on-year change, in per cent of the year before.'
    : state.metric === 'cumulative'
      ? 'Running total of every registration on record up to that year.'
      : 'Registration events recorded at this office in that year.';
  $('#officeHint').textContent = state.boot.deep
    ? `◆ = full class / fuel matrices in this build (${state.boot.deep.length} scopes). Other offices have yearly series only.`
    : 'Live mode: every dimension is pulled on demand.';
}

/* ----------------------------------------------------------------- setup */

function wire() {
  $('#selState').addEventListener('change', async (e) => {
    state.stateCode = e.target.value;
    state.compare = [];
    await loadCompare();
    const list = await scopesFor(state.stateCode);
    await setScope(list[0].id);
    await fillOffices();
  });

  $('#selOffice').addEventListener('change', async (e) => {
    await setScope(e.target.value);
  });

  $('#selAdd').addEventListener('change', async (e) => {
    await addCompare(e.target.value);
    e.target.value = '';
  });

  $('#selDim').addEventListener('change', async (e) => {
    state.dim = e.target.value;
    state.hidden.clear();
    await loadBreakdown(state.dim);
    drawComp(); drawHeat(); renderInsights(); syncHash(); syncControls();
  });

  $('#selTop').addEventListener('change', (e) => { state.topN = +e.target.value; drawComp(); syncHash(); });
  $('#selYear').addEventListener('change', (e) => selectYear(+e.target.value));
  $('#tableSearch').addEventListener('input', (e) => { state.query = e.target.value; renderTable(); });

  $$('#segMetric .sg-btn').forEach((b) => b.addEventListener('click', () => {
    state.metric = b.dataset.metric;
    state.log = state.log && state.metric !== 'yoy';
    syncControls(); drawAll(false); syncHash();
  }));

  $$('#segRange .sg-btn').forEach((b) => b.addEventListener('click', () => {
    const n = b.dataset.range;
    state.range = n === 'all' ? [minYear(), maxYear()] : [Math.max(minYear(), state.boot.year - +n), maxYear()];
    syncControls(); drawAll(false); syncHash();
  }));

  $$('#segPct .sg-btn').forEach((b) => b.addEventListener('click', () => {
    state.pct = b.dataset.pct === '1';
    syncControls(); drawComp(); syncHash();
  }));

  $$('#segFmt .sg-btn').forEach((b) => b.addEventListener('click', () => {
    state.fmt = b.dataset.fmt;
    syncControls(); drawAll(); syncHash();
  }));

  $('#btnLog').addEventListener('click', () => {
    state.log = !state.log;
    syncControls(); drawMain(); syncHash();
  });

  $('#btnTheme').addEventListener('click', toggleTheme);
  $('#btnGlass').addEventListener('click', toggleGlass);
  $('#chkOpaque').addEventListener('change', (e) => setGlass(e.target.checked));

  $('#btnCsvMain').addEventListener('click', exportCsv);
  $('#btnJson').addEventListener('click', exportJson);

  $$('th[data-sort]').forEach((th) => th.addEventListener('click', () => {
    const k = th.dataset.sort;
    state.sortDir = state.sortKey === k ? -state.sortDir : -1;
    state.sortKey = k;
    renderTable();
  }));

  window.addEventListener('hashchange', () => { if (location.hash.length > 1) restore(readHash()); });
  window.addEventListener('resize', debounce(() => drawAll(false), 120));
  document.addEventListener('keydown', (e) => {
    if (e.target && e.target.matches && e.target.matches('input, select, textarea')) return;
    if (e.key === 'Escape') clearDrill();
    if (e.key === 'ArrowLeft') { selectYear(state.year - 1); e.preventDefault(); }
    if (e.key === 'ArrowRight') { selectYear(state.year + 1); e.preventDefault(); }
    if (e.key === 't') toggleTheme();
    if (e.key === 'g') toggleGlass();
  });
}

function toggleTheme() {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.classList.toggle('dark', state.theme === 'dark');
  document.documentElement.classList.toggle('light', state.theme === 'light');
  localStorage.setItem('vahan-theme', state.theme);
  syncHash();
  drawAll(false);
}

function setGlass(on) {
  document.querySelector('.sg').dataset.glass = on ? 'opaque' : '';
  $('#chkOpaque').checked = on;
  localStorage.setItem('vahan-glass', on ? 'opaque' : '');
}

function toggleGlass() { setGlass(document.querySelector('.sg').dataset.glass !== 'opaque'); }

/* ---------------------------------------------------------------- export */

function download(name, text, type) {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function exportCsv() {
  const rows = visibleYears().slice().reverse();
  const lines = ['year,registrations,yoy_pct,cumulative'];
  rows.forEach((y) => {
    const v = state.v[y] || 0;
    const prev = state.v[y - 1];
    const cum = state.ys.filter((x) => x <= y).reduce((a, x) => a + (state.v[x] || 0), 0);
    const yoy = prev && y !== state.boot.year ? (((v - prev) / prev) * 100).toFixed(2) : '';
    lines.push([y, v, yoy, cum].join(','));
  });
  const name = `vahan_${state.scope.id.replace('|', '_')}${state.drill ? '_' + state.drill.value.replace(/\W+/g, '-') : ''}.csv`;
  download(name, lines.join('\n'), 'text/csv');
}

function exportJson() {
  const bundle = {
    source: 'VAHAN — analytics.parivahan.gov.in',
    generated: state.boot.generated || new Date().toISOString(),
    mode: state.mode,
    scope: { id: state.scope.id, name: state.scope.name, state: state.scope.state, rto: state.scope.rto },
    drill: state.drill,
    total: state.total,
    years: Object.fromEntries(visibleYears().map((y) => [y, state.v[y] || 0])),
    breakdowns: Object.fromEntries(Object.entries(state.bd).map(([k, bd]) => [k, {
      years: bd.years, series: bd.series.map((s) => ({ key: s.key, total: s.total })),
    }])),
  };
  download(`vahan_${state.scope.id.replace('|', '_')}.json`, JSON.stringify(bundle, null, 2), 'application/json');
}

/* ------------------------------------------------------------------ init */

async function restore(h) {
  try {
    if (h.theme === 'light') {
      state.theme = 'light';
      document.documentElement.classList.remove('dark');
      document.documentElement.classList.add('light');
    }
    if (h.metric) state.metric = h.metric;
    if (h.dim) state.dim = h.dim;
    if (h.topN) state.topN = +h.topN;
    state.pct = h.pct === '1';
    state.fmt = h.fmt === 'plain' ? 'plain' : 'in';
    state.log = h.log === '1';
    if (h.state) state.stateCode = h.state;

    const list = await scopesFor(state.stateCode);
    const want = h.rto != null ? `${state.stateCode}|${h.rto}` : (h.state ? `${h.state}|0` : null);
    const scope = list.find((s) => s.id === want) || list[0];
    await setScope(scope.id);
    await fillOffices();

    if (h.range) {
      const [a, b] = h.range.split('-').map(Number);
      if (isFinite(a) && isFinite(b)) state.range = [Math.max(a, minYear()), Math.min(b, maxYear())];
    }
    if (h.compare) {
      state.compare = h.compare.split(',').filter(Boolean).slice(0, 4);
      await loadCompare();
    }
    if (h.drill) {
      const [dim, ...rest] = h.drill.split(':');
      await loadBreakdown(dim);
      state.drill = { dim, value: rest.join(':') };
      applyDrill();
    }
    syncControls();
    drawAll();
  } catch (err) {
    console.error(err);
  }
}

async function init() {
  const saved = localStorage.getItem('vahan-theme');
  if (saved === 'light') {
    state.theme = 'light';
    document.documentElement.classList.remove('dark');
    document.documentElement.classList.add('light');
  }
  if (localStorage.getItem('vahan-glass') === 'opaque') setGlass(true);

  await detectMode();
  state.boot = await loadBoot();

  const h = readHash();
  if (h.state) {
    await restore(h);
    return;
  }

  const list = await scopesFor(state.stateCode);
  state.compare = ['RJ|59'];
  await setScope(list.find((s) => s.rto === '14')?.id || list[0].id);
  await fillOffices();
  buildSelections();
  syncControls();
  drawAll();
}

wire();
init().catch((err) => {
  console.error(err);
  document.body.insertAdjacentHTML('afterbegin',
    `<div class="fatal sg-popover">Could not load the data: ${err.message}</div>`);
});
