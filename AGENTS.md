# AGENTS.md — operating manual for this repository

This file is written for an AI agent (or a new human contributor) picking this repo up cold.
Read it before changing anything. It states what the code does, which rules are load-bearing,
and how to verify a change without guessing.

---

## 1. What this repo is

A **local-only** dashboard + CLI over the Indian government's VAHAN registration data, served
by the Parivahan Analytics JSON API.

- Backend: `dashboard/server.py` — Python 3.9+ **standard library only**. It serves static
  files and proxies upstream API calls with a disk cache.
- Frontend: `dashboard/static/{index.html,styles.css,app.js}` — **vanilla JS, no framework,
  no chart library, no CDN, no build step**. Charts are hand-written SVG.
- CLI: `scripts/jaipur_rto_vehicles.py` — same API, same stdlib, prints/CSVs the numbers.

There is no package manager, no lockfile, no transpiler, no test framework. If you find
yourself wanting to add one, stop: the absence of dependencies is a design requirement, not an
oversight. See §8.

---

## 2. File map

| File | Responsibility | Touch it when |
|---|---|---|
| `dashboard/server.py` | HTTP routes `/api/*`, upstream calls, disk cache, thread pool, dimension value parsing | adding a data endpoint, changing cache/TTL, fixing upstream params |
| `dashboard/static/index.html` | Static layout: header, KPI strip, cards, table skeleton | adding a card/chart host or a control |
| `dashboard/static/styles.css` | Theme tokens (dark/light), grid, card and chart-host sizing | styling changes only |
| `dashboard/static/app.js` | The entire client: `state`, loaders, SVG charts, interactions, exports | anything about behaviour, charts, interactions |
| `scripts/jaipur_rto_vehicles.py` | Headless CLI, CSV/JSON writer | CLI output changes |
| `docs/API.md` | Upstream contract, parameter table, quirks | when you learn something new about the API |
| `docs/ARCHITECTURE.md` | Data flow, cache design, chart engine internals | when you change structure |
| `docs/DATA-NOTES.md` | Semantics of the numbers | when you change what is displayed/computed |

Inside `app.js` the sections are marked with banner comments and appear in this order:
utils → derived selectors → KPIs → main chart → composition chart → heatmap → year detail →
table → insights → tooltip → render orchestration → range/selection → drilling → loaders →
compare → URL hash → init → exports. Follow that order when adding code.

---

## 3. Commands

```bash
# run the dashboard
cd dashboard && python server.py --open          # or: python server.py --port 9000

# data sanity check (no browser)
python scripts/jaipur_rto_vehicles.py --rto 14

# verify every endpoint the UI uses
curl -s "http://127.0.0.1:8765/api/bootstrap"                    | head -c 300
curl -s "http://127.0.0.1:8765/api/rtos?state=RJ"                | head -c 300
curl -s "http://127.0.0.1:8765/api/series?state=RJ&rto=14"       | head -c 300
curl -s "http://127.0.0.1:8765/api/breakdown?state=RJ&rto=14&dim=vehicleClasses" | head -c 300
curl -s "http://127.0.0.1:8765/api/snapshot?state=RJ&rto=14&year=2015"           | head -c 300
curl -s "http://127.0.0.1:8765/api/refresh"

# clear cache by hand
rm -rf dashboard/cache/*.json
```

### Smoke test (there is no test runner — this is the test)

1. Start the server, open the dashboard.
2. Console must be **error-free**.
3. KPI strip shows **6 cards**; the total matches `/api/series` `total`.
4. Table has ≥ 1 row; range label says `… · full history (N years)`.
5. Switch metric to *Cumulative*, dimension to *Fuel*, click a year, `Shift`-click a legend chip
   (drill chip appears), press `Esc` (chip clears), add a comparison office (legend appears).
6. Every one of those interactions renders without console errors.

A headless check (the upstream blocks headless, localhost does not) with puppeteer-core:

```js
await page.goto('http://127.0.0.1:8765/', {waitUntil:'networkidle2'});
await page.waitForSelector('#dataTable tbody tr');
const kpis = await page.$$eval('.kpi', n => n.length);        // must be 6
const rows = await page.$$eval('#dataTable tbody tr', n => n.length); // > 0
```

---

## 4. Invariants — do not break these

1. **`sum(yearly series) == dashboardcount total`** for the same office, and
   `sum(class distribution) == the same total`. This is the data-integrity guard. Keep it
   passing; if you change a parameter set, re-check it, and keep the result visible in
   `scripts/jaipur_rto_vehicles.py` output (`matches` / `MISMATCH`).
2. **`toYear` and `fromYear` must always be sent and non-empty** (current year is fine). Blank
   values return HTTP 400 with an HTML Tomcat page, not JSON.
3. **`timePeriod=2`** means "as on date / cumulative series". `0` or `1` return a single period.
   Getting this wrong silently changes every number.
4. **Never derive an `rtoCode` from a plate string.** Codes are numeric and state-scoped
   (Jaipur First = `14`). Resolve them from `/analytics/json_rtos`.
5. **`rtoCode=0` means "all offices in the state"**, not "unknown".
6. **The newest year is partial.** Never compare it to a full year in UI copy or insights.
   It is labelled `YTD` in the table, dashed in the charts, and excluded from peak/CAGR.
7. **Counts are integers end to end.** Format only at render time (`fmtCompact` / `fmtInt`).
8. **No dependencies, no CDN, no build step.** No npm, no pip installs, no React, no Chart.js.
9. **The cache is disposable.** Deleting `dashboard/cache/` must never change results — only
   the time to first paint.
10. **The server binds to `127.0.0.1`.** Do not expose it publicly; it is an unauthenticated
    proxy.
11. **Offices are not districts.** Do not sum offices unless you mean it; RJ-14 + RJ-59 + RJ-141
    + RJ-142 + RJ-52 is "Jaipur district", RJ-14 alone is "Jaipur First RTO".

---

## 5. How the data pipeline works

```
browser                       server.py                        upstream
  │  GET /api/bootstrap  ───►  scrape option lists from the       analytics.parivahan…
  │                            dashboard HTML (24 h cache)
  │  GET /api/rtos       ───►  /analytics/json_rtos              (24 h via cache key)
  │  GET /api/series     ───►  durationWiseRegistrationTable  ┐
  │                            + dashboardcount               ┘→ {years:{}, total}
  │  GET /api/breakdown  ───►  ONE filtered yearly call per     (N = values of dim,
  │                            value of the dimension            8-wide pool, cached)
  │  GET /api/snapshot   ───►  classdistribution, fueltypedonutchart,
  │                            categoriesdonutchart, emissionTreeMap,
  │                            statusdistribution  (per year)
```

Client load order in `init()`: `bootstrap` → `loadRtos()` → `loadSeries()` → `loadBreakdown()`
(not awaited) → `loadYearDetail(year)`.

`state` is a single flat object (see top of `app.js`). Every mutation ends in either
`drawAll()`, or a targeted redraw plus `syncHash()`. There is no reactivity, no virtual DOM —
each draw function clears its host and rebuilds the SVG.

---

## 6. Recipes

### Add a dimension (e.g. "Vehicle sub-category")
1. `server.py` → append `("vehicleSubCategories", "Vehicle category", "vehicleSubCategories")`
   to `DIMS` (it already is).
2. Nothing else: `dimension_values()` reads the option list out of the upstream page HTML by
   the `name="<param>"` attribute, `/api/breakdown` fans out by that param, and the UI dropdown
   is populated from `/api/bootstrap`.
3. Verify: `curl /api/bootstrap | grep -o vehicleSubCategories` and load the dimension in the UI.
4. If the option list comes back empty, the upstream `<select name="…">` changed — check
   `docs/API.md` §3 and fix the regex in `dimension_values()`.

### Add a chart card
1. `index.html`: add `<section class="card spanN"><div class="card-head">…</div>
   <div class="chart-host" id="myChart"></div></section>`.
2. `app.js`: write `drawMyChart()` following the shape of `drawHeatmap()` —
   read `state`, compute `W = host.clientWidth || 800`, create `svgEl("svg", {viewBox})`,
   translate a `<g>` by the margins, append.
3. Call it from `drawAll()` and from any narrower update path that should refresh it.
4. Add it to the resize handler by doing nothing — `drawAll()` is already debounced on resize.

### Add an API endpoint
1. `server.py`: write a `def my_data(args)` that calls `cached(key, producer)` and
   `api_json(path, params)`; add `if path == "/api/my-data": return self._json(...)` in `do_GET`.
2. Always build params from `BASE_PARAMS` and override — never construct a partial set by hand.
3. Document it in `docs/API.md` §4 and mention it in `docs/ARCHITECTURE.md`.

### Change what a KPI means
`renderKPIs()` in `app.js` is the only place. Keep the partial-year rule (§4.6).

### Change number formatting
`fmtCompact()` / `fmtInt()` only. `state.fmt` is `"in"` (L/Cr) or `"plain"`.

---

## 7. Debugging playbook

| Symptom | Likely cause | Fix |
|---|---|---|
| `/api/*` returns 400 HTML | missing `toYear`/`fromYear`, or wrong `timePeriod` | send the current year twice; keep `timePeriod=2` |
| Chart renders but empty | `state.range` excludes all years, or the scope has no data | check `/api/series` payload; reset range |
| Breakdown spins forever | upstream slow/failing for many dimension values | watch the server console; check one filtered call by hand |
| Dimension dropdown empty | `dimension_values()` regex no longer matches upstream HTML | fetch the page, inspect `<select name="…">`, update `DIMS`/regex |
| Numbers differ from yesterday | data is live; cache TTL is 6 h | press ↻ (clears cache) or wait |
| `Access Forbidden` from upstream | datacenter IP or headless browser | run from a residential connection; use headed Chrome if scraping |
| Chart cropped / tiny | host has no height, or `clientWidth` 0 at first paint | charts use `|| 800` fallbacks; ensure the card is visible |
| Tooltip stuck on screen | a redraw removed the hovered element | `hideTip()` is called on `pointerleave`; call it after programmatic redraws |
| Year labels missing at the right edge | tick step landed before the last year | `drawMain()` explicitly labels the final year — keep that block |
| Port 8765 busy | a previous server still running | `python server.py --port 9000` or kill the old process |

Windows note: this machine's shell is git-bash/MSYS. Native tools (node, git, python) do not
translate `/c/...` paths — pass `C:/...` style paths to them. `start.bat` must keep CRLF line
endings.

---

## 8. Why no dependencies

The app must run on a locked-down government-adjacent laptop with Python and a browser and
nothing else, and must keep working when the network is flaky (cache + stale-on-error). Every
dependency is a future breakage. If a feature genuinely needs one, propose it in an issue
rather than adding it silently.

---

## 9. Definition of done for a change

- [ ] The smoke test in §3 passes, console clean.
- [ ] Data integrity guard still holds (`sum(yearly) == total`).
- [ ] No UI copy compares YTD with a full year.
- [ ] Affected docs updated: `README.md` (user-facing), `docs/API.md` (contract),
      `docs/ARCHITECTURE.md` (structure), `docs/DATA-NOTES.md` (semantics).
- [ ] No new dependency, no CDN link, no build artefact committed.
- [ ] `dashboard/cache/` is not committed.

---

## 10. Reference values

Useful for a quick eyeball after a refactor (live data, so they drift — treat as orders of
magnitude, not assertions). Values observed **2026-12-04**:

| Scope | Cumulative | Note |
|---|---|---|
| India (all states, all offices) | 22.46 Cr | matches MoRTH's published ~23 Cr |
| Rajasthan, all offices | 1,22,22,797 | series starts 1889 |
| Jaipur First RTO (RJ-14) | 17,28,157 | series starts 1936 |
| Jaipur Second RTO (RJ-59) | 3,17,656 | opened 2023, fast growth |
| Jagatpura ARTO (RJ-141) | 1,95,364 | goods carriers dominate |
| Vidhyadhar Nagar DTO (RJ-142) | 71 | effectively empty — known anomaly |
| Delhi, all offices | 72,47,000 | series starts 1928 |

RJ-14: 2026 YTD 2,07,712 · 2025 2,03,422 · 2024 2,06,537 · 2023 1,87,754.
Two-wheelers ≈ 62% of RJ-14's register, motor cars ≈ 33%.
