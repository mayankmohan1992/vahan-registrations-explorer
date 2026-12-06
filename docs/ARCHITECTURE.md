# Architecture

One front end, two data sources, no framework and no database.

```
                    ┌───────────────── bake time (residential IP) ─────────────────┐
                    │  scripts/bake_site.py                                       │
                    │      └── analytics.parivahan.gov.in  ──► site/data/*.json   │
                    └─────────────────────────────────────────────────────────────┘
                                              │ committed to git
                                              ▼
┌──────────────────────────────── browser ─────────────────────────────────────┐
│  site/index.html ── solid-glass.css + site.css ── app.js                     │
│                                                                              │
│  state ──► adapters ──► state ──► draw*() ──► SVG                            │
│    ▲                    │  │                                                 │
│    └── pointer/keyboard ┘  └── detectMode(): api/ping                        │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                │ baked: fetch('data/…')      live: fetch('api/…')
                                ▼                                     ▼
                    site/data/manifest.json            dashboard/server.py
                    site/data/breakdown/*.json         (ThreadingHTTPServer, 127.0.0.1)
                                                              │ 6 h disk cache
                                                              ▼
                                                    analytics.parivahan.gov.in
```

---

## 1. Why a bake step exists

The upstream service sends:

```
Cross-Origin-Resource-Policy: same-origin
X-Frame-Options: DENY
```

and no `Access-Control-Allow-Origin`. A page served from `github.io` cannot read those responses,
and a proxy in the browser is not possible. GitHub Pages is also static — there is no server to
proxy through. The only way to publish the data without a backend is to **fetch it at build time
and commit the result**, which is what `scripts/bake_site.py` does.

Trade-off, stated plainly: the published page is a snapshot. Its age is printed in the sidebar
and in the footer, and it never silently pretends to be live.

---

## 2. The snapshot format

```
site/data/manifest.json
{
  "generated": "2026-12-06T05:06:23Z",
  "year": 2026,
  "source": "…",
  "dims":    [ { "key": "vehicleClasses", "label": "Vehicle class", "values": [...] }, … ],   // 9
  "states":  [ { "code": "RJ", "name": "Rajasthan" }, … ],                                   // 36
  "scopes":  [ { "id": "RJ|14", "state": "RJ", "rto": "14", "name": "JAIPUR (FIRST) RTO - RJ14",
                 "kind": "office", "years": { "1936": 3, … }, "total": 1727033 }, … ],        // 179
  "deep":    [ "RJ|0", "RJ|14", "RJ|59", "RJ|141", "RJ|52", "RJ|142" ]
}

site/data/breakdown/RJ_14__vehicleClasses.json
{
  "dim": "vehicleClasses",
  "years": [1936, …, 2026],
  "series": [ { "key": "M-Cycle/Scooter", "values": { "1936": 1, … }, "total": 1073057 }, … ]
}
```

- `years` keys are **strings** (JSON), values are ints. Zero-count years are dropped, which is why
  a scope's `years` map is sparse.
- One file per (scope, dimension) so the browser fetches only the matrix it draws. Total snapshot
  is ~400 KB for 179 scopes and 54 matrices.
- `deep` is the contract: a scope is either fully sliceable or it is not, and the UI says so
  (◆ in the office picker) instead of failing quietly.

---

## 3. The bake (`scripts/bake_site.py`)

1. Scrape the dashboard page once for the option lists (`<select name="…">`) — 9 dimensions,
   36 states. These are the authoritative values; they are sent upstream verbatim.
2. Pull a yearly series + cumulative total for **every state (rto=0) and every Rajasthan office**
   (143, including fitness centres and dealers — they are grouped separately in the UI). Two
   requests each, eight in flight.
3. Pull a full year × value matrix for each dimension of each scope in `DEEP`, one request per
   value of that dimension (up to 76), reusing the same pool.
4. Retry whatever came back 429 up to three times, 20 s apart, so an office cannot silently
   disappear from the picker.
5. Assert `Σ(years) == total` per scope and print it; then write `manifest.json` atomically.

Re-running is cheap: matrices already on disk are skipped unless `--force`.

Rate limit is ~1500 requests/minute per IP. A cold bake of the current scope set is ~1.1k
requests and finishes in about 30 s, occasionally touching the limit at the end.

---

## 4. The client (`site/app.js`)

### Adapters — the only place the two modes differ

| Function | baked | live |
|---|---|---|
| `detectMode()` | `api/ping` 404s → `static` | `api/ping` → `{ok:true}` → `live` |
| `loadBoot()` | `data/manifest.json` | `api/bootstrap` |
| `scopesFor(state)` | filter `manifest.scopes` | `api/rtos?state=` |
| `seriesFor(scope)` | from the manifest entry | `api/series?state=&rto=`, memoised |
| `breakdownFor(scope, dim)` | `data/breakdown/<scope>__<dim>.json` if scope is in `deep` | `api/breakdown?…` (always available) |

### State

One flat object; everything renders from it and nothing else holds truth.

```js
state = {
  mode, boot, stateCode, scope,
  base: { v, ys, total },   // the scope's own series
  v, ys, total,             // same, or the drilled series when state.drill is set
  drill, metric, log, range, year,
  dim, topN, pct, hidden, fmt,
  compare, compareData,     // up to 4 overlays
  bd, bdPending,            // dimension -> breakdown, lazily loaded
  sortKey, sortDir, query, theme,
}
```

Derived helpers (`metricValues`, `visibleYears`) always read `v/ys`, never `base`, so a drill
filters every panel at once.

### Render pipeline

```
drawAll()  ─┬─ renderKpis()      6 cards
            ├─ drawMain()        area / line / YoY bars, brush-zoom, compare overlays, peak
            ├─ drawComp()        stacked bars, top-N + Other, brand-leading ramp
            ├─ drawHeat()        year × value grid, 12 rows
            ├─ renderInsights()  bullets computed from the visible series only
            ├─ renderTable()     sortable, filterable, CSV
            ├─ renderYear()      5 dimension columns for the selected year
            └─ renderProv()      bake time + the Σ == total check
```

Every draw starts by clearing its host and rebuilding the SVG. The data is small (≤ 90 years,
≤ 20 series) and full redraws delete a whole class of diffing bugs. Pointer state is therefore
rebuilt inside each draw.

Narrow updates (`selectYear`, legend toggles, drill) call only the functions that changed.

### Chart engine

- `svgEl(tag, attrs)` — namespaced element factory.
- Scales are closures: `x(year)`, `yScale(value)` honouring `state.log`. Domains come from the
  visible range each draw.
- Ticks: `niceTicks()` picks 1/2/2.5/5 × 10ⁿ; `yearTicks()` caps at ~10 labels and drops a label
  that would collide with the right-anchored `YYYY YTD`.
- **Interaction**: one transparent `<rect>` covers the plot, captures the pointer, and decides
  drag-vs-click by distance (> 3 px inside the handler = brush zoom, otherwise select the nearest
  year). One handler, so a drag can never also fire a click.
- Composition segments carry `data-key` / `data-year`; hit resolution reads x for the band, then
  walks the stacked rects under y. Hovering a legend entry dims every other segment — the
  practical fix for a nine-series grey stack.
- Marks follow the material: a segment is a pane on its edge — 90% fill, a 1 px separator in the
  page colour.

### URL hash

`#s=RJ&r=14&m=annual&d=vehicleClasses&n=8&y=1936-2026&x=vehicleFuels:PETROL&c=RJ|59,RJ|141&t=light`

Written with `history.replaceState` on every state change, read once in `init()` before the first
render. A shared link reproduces the exact view, including drill and theme.

---

## 5. The live server (`dashboard/server.py`)

- `ThreadingHTTPServer` on `127.0.0.1`; serves `../site` and `/api/*` from the same origin, which
  is why the browser needs no CORS.
- `BASE_PARAMS` is the canonical parameter block from the upstream page; every request is
  `dict(BASE_PARAMS) | overrides`.
- `cached(key, producer)` — disk cache in `dashboard/cache/`, 6 h TTL, **stale-on-error**.
- `api_json()` — 3 tries with backoff, 8 concurrent via `Semaphore(8)`.
- Fan-out: upstream has no "year × dimension" endpoint, so a matrix costs one request per value.
  `breakdown()` maps a `ThreadPoolExecutor(8)` over them and assembles the same shape the bake
  writes, which is why the front end cannot tell the two modes apart.
- `/api/ping` exists only so the front end can tell it is on the live server.

---

## 6. Performance

| Operation | baked | live |
|---|---|---|
| First paint | one 86 KB manifest + one 8 KB matrix | 3 API calls |
| Cold breakdown (37 classes) | already on disk | ~2–4 s, 76 upstream calls at 8-wide |
| Warm breakdown | disk | ~5 ms from the server cache |
| Redraw on resize / metric switch | < 30 ms | < 30 ms |
| Full re-bake | ~30 s, ~1.1k requests | — |

---

## 7. Extension seams

- **New dimension** — append to `DIMS` in `server.py` *and* `DIMS` in `bake_site.py`; the option
  list, the fan-out and the dropdown all follow. Then re-bake.
- **More scopes with matrices** — add ids to `DEEP`; each costs ~208 requests and ~10 KB.
- **New endpoint** — a `def` plus a route in `do_GET`, then an adapter in `app.js`.
- **New card** — a `.card` + `.charthost` in `index.html`, a `drawX()`, one line in `drawAll()`.
- **New metric** — extend `#segMetric` and the switch in `drawMain()`; keep `state.metric` as the
  single selector.
