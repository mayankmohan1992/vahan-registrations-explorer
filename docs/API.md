# API contract

Everything the app knows about the upstream service, verified against live responses on
2026-12-04. If upstream changes, this file is the first thing to update.

---

## 1. Hosts

| Host | Status |
|---|---|
| `https://analytics.parivahan.gov.in/analytics` | **current** — the JSON API used here |
| `https://vahan.parivahan.gov.in/vahan4dashboard` | legacy JSF app; carries a notice that it will be discontinued; avoid |

`server.py` only ever calls the first host.

## 2. Authentication, CORS, rate limits

- **No auth.** Plain `GET`, no cookies, no API key, no session.
- **No CORS headers** (`Cross-Origin-Resource-Policy: same-origin`). A browser page served from
  anywhere else cannot call these endpoints directly — that is why this repo runs a local proxy.
- **Rate limit:** responses carry

  ```
  X-RateLimit-Limit: 1500
  X-RateLimit-Remaining: 1499
  X-RateLimit-Reset: 60
  ```

  i.e. ~1500 requests per minute. A breakdown costs one request per value of the dimension
  (up to 76 for vehicle classes), which is why the server pools 8 at a time and caches.
- **Blocking:** datacenter/cloud IPs and headless browsers get `Access Forbidden`. A normal
  residential connection works; if you must drive the legacy JSF UI, use a headed browser.

## 3. Endpoints

Base: `https://analytics.parivahan.gov.in/analytics`

### 3.1 RTO directory

```
GET /json_rtos?stateCode=RJ
```

```json
[{"id":1398,"rtoCode":267,"rtoName":"A&L Company - RJ267","stateCode":"RJ"},
 {"id":879,"rtoCode":38,"rtoName":"ABU ROAD DTO - RJ38","stateCode":"RJ"}]
```

- Covers real RTO/DTO offices **and** fitness centres / dealers; filter on the name if you only
  want offices.
- `rtoCode` is an integer, unique across India. `0` (not in this list) means "all offices".

### 3.2 Cumulative total (the KPI number)

```
GET /publicdashboard/vahan/registration/dashboardcount
    ?stateCode=RJ&rtoCode=14&toYear=2026&fromYear=2026
    &timePeriod=2&fitnessCheck=0&vehicleType=
    &archiveTypeAC=ACTIVE_COMPLIANT&archiveTypeANC=ACTIVE_NON_COMPLIANT
    &archiveTypePA=&archiveTypeTA=&archiveTypeNA=
    &viewModes=registration
```

```json
{"totalTransactions":"17,28,157"}
```

- The number is a **comma-grouped string**, not an int.
- With `timePeriod=2` the year parameters are ignored for the value but **must still be
  present** (tested with 2020, 2024, 2026 — identical output).
- `viewModes=registration` selects the registration view.

### 3.3 Yearly series (the main chart)

```
GET /publicdashboard/vahandashboard/durationWiseRegistrationTable
    ?stateCode=RJ&rtoCode=14&toYear=2026&fromYear=2026&calendarType=1&timePeriod=2
    &vehicleClasses=&vehicleMakers=&vehicleSubCategories=&vehicleEmissions=&vehicleFuels=
    &vehicleCategoryGroup=&evType=&vehicleStatus=&vehicleOwnerType=
    &fitnessCheck=0&vehicleType=
    &archiveTypeAC=ACTIVE_COMPLIANT&archiveTypeANC=ACTIVE_NON_COMPLIANT
    &archiveTypePA=&archiveTypeTA=&archiveTypeNA=
```

```json
[{"year":2026,"yearAsString":null,"registeredVehicleCount":207712,"monthlyCountList":null},
 {"year":2025,"yearAsString":null,"registeredVehicleCount":203422,"monthlyCountList":null}]
```

- **`timePeriod=2` returns the full yearly series** (descending), not just `toYear`.
  `timePeriod=0` or `1` returns a single row.
- Every dimension parameter is a **filter**: set `vehicleClasses=Motor Car` and the series is
  cars only. That is how `/api/breakdown` builds a matrix — one call per value.
- Values are **exactly the option text** from the page (`M-Cycle/Scooter`,
  `BHARAT STAGE III/IV`, …). Do not slugify or case-fold them.
- `calendarType=0|1` is accepted but changes nothing in the output.
- `monthlyCountList` has always been `null`; there is no month-level registration endpoint.

### 3.4 Breakdown snapshots (single period, all values at once)

These return the whole distribution for the selected period in one call — used by the
"year detail" card.

| Dimension | Endpoint |
|---|---|
| Vehicle class | `/publicdashboard/vahandashboard/classdistribution` |
| Fuel | `/publicdashboard/vahandashboard/fueltypedonutchart` |
| Category | `/publicdashboard/vahandashboard/categoriesdonutchart` |
| Emission norm | `/publicdashboard/vahandashboard/emissionTreeMap` |
| Status | `/publicdashboard/vahandashboard/statusdistribution` |

Same parameter set as 3.3 but with `timePeriod=0&toYear=<Y>&fromYear=<Y>`.

```json
{"backgroundColor":["#FFE9D0", "…"], "data":[1073828,573556,…],
 "labels":["M-Cycle/Scooter","Motor Car",…]}
```

`statusdistribution` differs: `{"datasets":[{"data":[…]}, …], "labels":[…]}`.

### 3.5 Page HTML (option lists)

```
GET /publicdashboard/vahan
```

Server-rendered `<select>` elements are the authoritative list of valid values:

| `name` attribute | Meaning | Count (RJ page) |
|---|---|---|
| `stateCode` | states/UTs | 37 incl. blank |
| `vehicleClasses` | vehicle classes | 76 |
| `vehicleSubCategories` | categories | 17 |
| `vehicleCategoryGroup` | groups (2W/3W/4W…) | 11 |
| `vehicleFuels` | fuels | 34 |
| `vehicleEmissions` | emission norms | 26 |
| `vehicleOwnerType` | owner types | 27 |
| `evType` | EV types | 4 |
| `vehicleStatus` | statuses | 11 |
| `vehicleType` | Transport / Non-Transport | 2 |
| `rtoCode` | populated client-side from `/json_rtos` | — |

`dimension_values()` in `server.py` parses these once a day. Option text can contain HTML
entities (`&amp;`) — unescape it.

## 4. Local endpoints (this repo)

| Route | Returns |
|---|---|
| `GET /api/ping` | `{ok, mode, year}` — how the front end knows it is on the live server |
| `GET /api/bootstrap` | states, dimension definitions + values, current year |
| `GET /api/rtos?state=RJ` | offices for a state (prepends `{code:"0"}` = all) |
| `GET /api/series?state=RJ&rto=14[&dim=vehicleClasses&value=Motor%20Car]` | `{years:{year:count}, total}` |
| `GET /api/breakdown?state=RJ&rto=14&dim=vehicleClasses` | `{dim, years:[…], series:[{key,values,total}]}` |
| `GET /api/snapshot?state=RJ&rto=14&year=2015` | `{year, dims:{vehicleClass:[…], fuel:[…], …}}` |
| `GET /api/compare?scopes=RJ\|14,RJ\|59` | array of per-scope series |
| `GET /api/refresh` | clears the disk cache |

Cache keys are the full upstream URL (plus the logical scope), TTL 6 h, stale-on-error.
`dashboard/cache/` is disposable.

## 5. Quirks worth remembering

1. **Blank `toYear`/`fromYear` → HTTP 400** with a Tomcat HTML error page, not a JSON error.
2. **`rtoCode` is scoped to `stateCode`.** `rtoCode=14` with `stateCode=DL` is not Jaipur.
3. **`rtoCode=0`** = all offices in the state; the code does not exist in `/json_rtos`.
4. **Fitness centres are RTOs too.** Rajasthan's list is ~143 entries, of which ~50 are
   fitness/testing centres and dealers. Filter names containing `FITNESS`, `CENTER`,
   `PVT`, `LTD`, `MOTORS`, `ENTERPRISES`, `ASSOCIATES`.
5. Historical depth varies: RJ-14 starts **1936**, Rajasthan as a whole **1889**, Delhi
   **1928**. Do not assume a fixed window.
6. `RJ142 (Vidhyadhar Nagar)` shows **71** vehicles — real data, effectively an empty office.
7. Numbers are live. The same query a day later can differ; a cache TTL of 6 h is intentional.
8. Sums are consistent: `Σ yearly == dashboardcount`, and `Σ class distribution == dashboardcount`.
   Use this as a canary.

## 6. If the API stops working

1. `curl -s -o /dev/null -w "%{http_code}"` each endpoint — 403 means IP blocking, 400 means
   parameters, 404 means the path moved.
2. Fetch `/analytics/publicdashboard/vahan` and diff the `<script src>` list — a new bundle
   means new endpoint names; grep it for `publicdashboard/`.
3. The old JSF dashboard (`vahan4dashboard`) still carries the same numbers if needed, but it
   needs a headed browser and `javax.faces.ViewState` dance — use it only as a last resort.

---

## 7. Publishing a static build (GitHub Pages)

The API refuses cross-origin browser calls — `Cross-Origin-Resource-Policy: same-origin`, no
`Access-Control-Allow-Origin`, and `X-Frame-Options: DENY` — so a page on `github.io` cannot read
it, and a static host has no server to proxy through. The published site therefore runs on a
snapshot that `scripts/bake_site.py` writes to `site/data/`:

| Snapshot file | Source | Requests |
|---|---|---|
| `manifest.json` — 179 scopes, yearly series + totals | `/json_rtos` + `durationWiseRegistrationTable` + `dashboardcount` | 2 per scope |
| `manifest.json` — dimension lists | the `<select>` elements of `/publicdashboard/vahan` | 1 |
| `breakdown/<scope>__<dim>.json` — 54 matrices | `durationWiseRegistrationTable` filtered per value | 1 per value |

Budget: ~1500 requests/minute per IP. A cold bake of the current scope set is ~1.1k requests,
about 30 s at 8-wide; the script backs off on 429 and retries missing scopes in a second pass so
an office cannot silently vanish from the picker.

Integrity rule, re-checked by the bake: **Σ(years) must equal `totalTransactions`** for every
scope. `vehicleCategoryGroup` and `evType` are the two dimensions that legitimately do not sum to
the total (overlapping groups; EVs only) — never use them for a share-of-total claim.
