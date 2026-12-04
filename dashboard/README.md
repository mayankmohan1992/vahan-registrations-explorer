# VAHAN Registrations Explorer

A local, dependency-free dashboard for vehicle-registration data in India — every year
on record, sliceable by geography, vehicle class, category, fuel, emission norm, owner
type and more. Built for Jaipur / Rajasthan, works for any state or RTO.

> Repo-level docs: [../README.md](../README.md) · [../AGENTS.md](../AGENTS.md) ·
> [../docs/API.md](../docs/API.md) · [../docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md) ·
> [../docs/DATA-NOTES.md](../docs/DATA-NOTES.md)


```
cd dashboard
python server.py --open        # or double-click start.bat
```

Then open <http://127.0.0.1:8765>.

## What it shows

| Card | Meaning |
|---|---|
| **Annual registrations** | Vehicles registered at the selected office, per calendar year, back to the first year on record (1936 for Jaipur). Area / line / bar with brush-zoom. |
| **Cumulative** | Running total of all registrations on record up to each year. |
| **YoY %** | Year-on-year growth, positive and negative years coloured. |
| **Composition over time** | Stacked bars of any dimension (class, category, fuel, emission norm, owner type, EV type, status, transport/non-transport) across every year. Count or % share. |
| **Year detail** | For the selected year: top classes, fuels and categories with values for that year only. |
| **Year × class heatmap** | Where growth actually came from, year by year. |
| **Full table** | Every year with registrations, YoY, cumulative and share; sortable, filterable, CSV export. |

## Things you can do

- **Pick a scope**: state → RTO / DTO (all 143 Rajasthan offices, grouped; fitness centres separated).
- **Zoom**: drag across the trend chart, or use 10 / 25 / 50-year / full-history presets. Double-click-free — click *Reset zoom*.
- **Inspect a year**: click any year in any chart; the year-detail card, table row and marker follow.
- **Drill**: `Shift`-click a legend chip, a stacked segment, or a heatmap cell to filter the whole dashboard to that class/fuel/category. `Esc` clears it.
- **Compare**: *Compare* → select another office → *Add current office* (up to 5 series). Even series get dashed lines so colour isn't the only cue.
- **Switch number format**: Indian (L / Cr) or plain comma-grouped.
- **Export**: CSV of the visible series, or a JSON bundle of everything currently loaded.
- **Share a view**: the URL hash carries scope, metric, dimension, range and drill — copy the address bar.
- **Refresh**: the ↻ button clears the local cache and re-pulls from the API.

## Where the numbers come from

Parivahan Analytics (MoRTH): `https://analytics.parivahan.gov.in/analytics/publicdashboard/vahan`.

The server proxies four endpoints and caches them on disk (6 h TTL, stale-on-error):

| Purpose | Endpoint |
|---|---|
| RTO codes | `/analytics/json_rtos?stateCode=RJ` |
| Cumulative total | `/analytics/publicdashboard/vahan/registration/dashboardcount` |
| Yearly series | `/analytics/publicdashboard/vahandashboard/durationWiseRegistrationTable` |
| Dimension split | `/analytics/publicdashboard/vahandashboard/classdistribution` (+ fuel/category/emission/status) |

A breakdown (e.g. *vehicle class over time*) is built by requesting one filtered yearly
series per value of that dimension — 37 classes = 37 upstream calls, run 8-wide, cached.
The first load of a dimension takes a few seconds; after that it is instant.

### Reading the numbers correctly

- **"Registered" = recorded in VAHAN**, i.e. the cumulative register of all registrations
  on record since 1936 — not the number of vehicles currently plying. Scrapped or
  de-registered vehicles are not necessarily removed.
- **The newest year is year-to-date** and is marked `YTD` wherever it appears. Never compare
  it directly with full years; the KPI says how far into the previous year it already is.
- Counts are **by office of registration**, so Jaipur district is split across RJ-14
  (Jaipur First), RJ-59 (Jaipur Second), RJ-141 (Jagatpura ARTO), RJ-142 (Vidhyadhar Nagar)
  and RJ-52 (Shahpura DTO). Choose *All offices in this state* for the state total.
- Some offices hold almost no data (RJ-142 had 71 vehicles) — that is the source, not a bug.

### Integrity check

`sum(yearly series) == dashboardcount total` for every office queried, and
`sum(class distribution) == the same total`. If those stop matching, a parameter is wrong;
the dashboard is showing you bad data.

## Files

```
dashboard/
  server.py            # stdlib HTTP server + API proxy + disk cache
  static/index.html    # layout
  static/styles.css    # theme (dark/light)
  static/app.js        # charts, filters, drill-down, exports (no libraries)
  cache/               # JSON cache, safe to delete
```

Requires Python 3.9+ (no pip installs) and any modern browser. The server only listens on
127.0.0.1. The upstream site blocks datacenter IPs and headless browsers, so run it from a
normal machine/connection.
