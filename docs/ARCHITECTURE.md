# Architecture

Two processes' worth of code, one process in practice: `server.py` proxies and caches,
the browser renders. No database, no framework, no build.

```
┌──────────────────────────── browser ────────────────────────────┐
│ index.html  ── styles.css ── app.js                              │
│                                                                  │
│  state  ──► loaders ──► state ──► draw*() ──► SVG                │
│    ▲                                  │                          │
│    └────────── pointer events ◄───────┘                          │
└──────────────────────────────┬───────────────────────────────────┘
                               │ fetch /api/*
┌──────────────────────────────▼───────────────────────────────────┐
│ server.py  (ThreadingHTTPServer, 127.0.0.1)                       │
│                                                                  │
│  /api/*  ──► cached(key, producer) ──► api_json(path, params)     │
│                    │                        │  Semaphore(8)       │
│                    ▼                        ▼                    │
│              cache/*.json            analytics.parivahan.gov.in  │
│              (6 h TTL, stale on error)                           │
└──────────────────────────────────────────────────────────────────┘
```

---

## 1. Server (`dashboard/server.py`)

### Modules and responsibilities

| Symbol | Role |
|---|---|
| `BASE_PARAMS` | the canonical parameter block from the upstream page (timePeriod, archive flags, empty filters). **Every** request is built as `dict(BASE_PARAMS) | overrides`. |
| `DIMS` | the dimension registry: `(state key, UI label, upstream query param)`. Single source of truth for the client's dropdown and the server's fan-out. |
| `cached(key, producer)` | disk cache. Returns fresh JSON if < 6 h old; otherwise calls the producer and writes. If the producer fails and a stale file exists, returns stale. |
| `api_json(path, params)` | builds the URL, retries 3× with backoff, caches by URL. |
| `dimension_values()` | scrapes option lists out of the dashboard HTML (`<select name="…">`), 24 h cache. Also returns state codes and names. |
| `series_for(state, rto, dim, value)` | one yearly series, optionally filtered to a dimension value. Returns `{year: count}` (zero-count years dropped). |
| `total_for(state, rto)` | cumulative total, parses the comma-grouped string. |
| `breakdown(state, rto, dim)` | fan-out: `ThreadPoolExecutor(8)` over every value of the dimension, then assembles `{dim, years, series[]}`. Cached per (scope, dimension). |
| `snapshot(state, rto, year)` | five per-year distribution calls, cached per (scope, year). |

### HTTP layer

- `ThreadingHTTPServer` with daemon threads; one handler class, a dispatch chain in `do_GET`.
- Static files come from `static/` with explicit content types.
- All errors are JSON: `{"error": "..."}` with a 500; unknown paths 404.
- No CORS middleware is needed — the page is same-origin with the API.
- `--open` launches the default browser one second after bind.

### Caching rules

- Key = the full upstream URL (plus scope for derived payloads), SHA-1 truncated, stored as
  `cache/<hash>.json` = `{"ts": epoch, "data": …}`.
- TTL 6 h. `/api/refresh` deletes the directory contents; the UI reloads afterwards.
- Stale-on-error: a dead upstream degrades to last-known data rather than an empty chart.
- Deleting the cache is always safe (invariant 9 in AGENTS.md).

### Why fan-out instead of one query

Upstream has no "year × dimension" endpoint: `durationWiseRegistrationTable` is a time series
with filters, `classdistribution` is a distribution for one period. A matrix therefore costs
*one request per value*. 76 classes ≈ 76 requests ≈ 3 s cold at 8-wide, then cached forever
within the TTL. This is the main performance characteristic of the app.

---

## 2. Client (`dashboard/static/app.js`)

### State

One flat object. Everything renders from it; nothing else holds truth.

```js
state = {
  fmt,                    // "in" (L/Cr) | "plain"
  meta, rtos,             // /api/bootstrap, /api/rtos
  scope: {state, rto},    // current selection
  series,                 // {years:{y:n}, total}      ← unfiltered scope series
  drill, filtered,        // {dim, value} + {years,total} when drilled
  metric, log,            // "annual" | "cumulative" | "yoy",  boolean
  range: [from, to],      // zoom window, persists across redraws
  selectedYear,
  breakdown,              // {dim, years, series[]}
  dim, topN, compMode,    // composition controls
  hidden,                 // Set of hidden legend keys
  compare, compareOn,     // overlay series
  sortKey, sortDir, tableQuery,
}
```

Derived selectors (`srcYears`, `currentYears`, `currentCounts`, `inRange`) always read
`filtered` when a drill is active, otherwise `series`. **Never** read `state.series.years`
directly in a draw function.

### Render pipeline

```
drawAll()
  ├─ drawMain()        trend chart + interactions + compare overlay + main legend
  ├─ drawComposition() stacked bars + legend
  ├─ drawHeatmap()     year × class grid
  ├─ renderKPIs()      6 cards
  ├─ renderInsights()  auto-written bullets
  ├─ renderTable()     sortable table
  └─ renderRangeLabel()
```

Every draw function starts by clearing its host and rebuilding the SVG. That is deliberate:
the data is small (≤ ~90 years, ≤ ~20 series) and full redraws remove an entire class of
diffing bugs. Pointer state is rebuilt per draw, so interactions must be re-attached inside
the draw function — which they are.

Narrow update paths (e.g. `selectYear`, legend toggle) call only the functions that need to
change, then `syncHash()`.

### Chart engine

Hand-rolled primitives, no library:

- `svgEl(tag, attrs)` — namespaced element factory; `el()` is the HTML equivalent.
- Scales are closures: `x(year)` maps a year to a pixel inside the plot; `yScale(value)` maps
  a value, honouring `state.log`. Domains are computed per draw from the visible range.
- Nice ticks: `niceStep(span)` picks 1/2/2.5/5 × 10ⁿ; `yearTicks(y0, y1)` picks a year step so
  there are ≤ 9 labels, and the last year is always labelled explicitly.
- Areas are `<path>` with a `<linearGradient>` fill; lines are stroked paths; year-on-year is a
  bar series with a zero baseline.
- **Interaction**: a single transparent `<rect>` ("hit") covers the plot and captures pointer
  events with `setPointerCapture`. One handler decides drag-vs-click by movement distance
  (> 14 px = brush zoom, otherwise select the nearest year). This avoids the classic bug where
  a drag also fires a click.
- Tooltips are a single fixed-position DOM node (`#tooltip`), positioned on every move and
  hidden on `pointerleave`.

### Composition chart specifics

- Series are ranked by total; the first `topN` are drawn individually and the rest are merged
  into `Other (n)`.
- Bars are stacked per year in series order, bottom-up. `% share` normalises each year to 100.
- Click resolution is coordinate-based: the handler takes the year band from x, then walks the
  stacked heights to find which segment sits under y. `Shift`-click on a segment or a legend
  chip drills; plain click selects the year.
- The current (partial) year gets a dashed outline; the x-axis labels it `YYYY YTD`.

### URL hash

`#s=RJ&r=14&m=annual&d=vehicleClasses&n=8&y=1936-2026&x=vehicleFuels:PETROL`
— scope, metric, dimension, top-N, zoom range and drill. Written with
`history.replaceState` on every state change; read once in `init()` before first render.

---

## 3. Data flow of one page load

1. `GET /api/bootstrap` → states + dimension values (server may scrape the page on first run).
2. `GET /api/rtos?state=RJ` → office list, grouped in the UI into offices vs other.
3. `GET /api/series?state=RJ&rto=14` → `{years, total}`; range defaults to full extent,
   selected year defaults to last full year.
4. `drawAll()` renders everything that depends on the series.
5. `GET /api/breakdown?dim=vehicleClasses` (not awaited) → stacked chart + heatmap appear when
   ready; meanwhile the card shows a spinner.
6. `GET /api/snapshot?year=<selected>` → year-detail card.

Changing scope repeats 3–6 and resets the zoom range. Drilling repeats 3 only (through
`/api/series?dim=…&value=…`).

---

## 4. Performance

| Operation | Cost |
|---|---|
| Cold page load (cached server) | ~300 ms, 3 requests |
| Cold breakdown, 37 populated classes | ~2–4 s, 76 upstream calls, 8-wide |
| Warm breakdown | ~5 ms from disk |
| Redraw on resize / metric switch | < 30 ms for 90 years × 20 series |
| Heatmap | 9 rows × N years rects, still immediate at 90 years |

The heaviest client-side case is the composition chart with `topN=20` and full history
(~1 800 rects) — still well under a frame budget on a modern laptop.

---

## 5. Extension seams

- **New dimension**: append to `DIMS` in `server.py`; the option list, the API fan-out and the
  UI dropdown all follow automatically.
- **New endpoint**: add a `def` + a route in `do_GET`, then a loader in `app.js`.
- **New card**: add a `.card` + `.chart-host` in `index.html`, write `drawX()`, call it from
  `drawAll()`.
- **New metric** (e.g. rolling 12-month): extend the `#metricSeg` buttons and the switch in
  `drawMain()`; keep `state.metric` as the single selector.
