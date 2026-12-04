# VAHAN Registrations Explorer

An offline-capable dashboard and CLI for **vehicle registrations in India**, built on the
Parivahan Analytics JSON API — every year on record (back to 1936 for Jaipur, 1889 for
Rajasthan as a whole), sliceable by office, vehicle class, category, fuel, emission norm,
owner type and more.

No PDFs, no scraping, no cloud, no dependencies. Python standard library + vanilla
JavaScript and hand-rolled SVG charts.

![Dashboard, dark theme](docs/screenshot-dark.png)

---

## Quick start

```bash
cd dashboard
python server.py --open        # Windows: double-click start.bat instead
```

Opens <http://127.0.0.1:8765>. Requires Python 3.9+ and any modern browser. Nothing to install.

Command line, when you just want the numbers:

```bash
python scripts/jaipur_rto_vehicles.py                    # every Jaipur office
python scripts/jaipur_rto_vehicles.py --rto 14           # RJ-14 only
python scripts/jaipur_rto_vehicles.py --rto 0 --csv out  # whole state + CSV/JSON
```

---

## What the dashboard does

| View | What it answers |
|---|---|
| **KPI strip** | Total registered, current year to date, last full year with YoY, 10-year CAGR, peak year, years of history |
| **Annual registrations** | Registrations per year across the full history; area, line or YoY bars; linear or log; brush-zoom |
| **Composition over time** | Stacked bars of any dimension (9 of them) per year, in counts or % share, top-N + "Other" |
| **Year detail** | For one year: top vehicle classes, fuels and categories with values and shares |
| **Year × class heatmap** | Which classes drove which years, as a dense colour grid |
| **Full table** | Every year with registrations, YoY, cumulative total and share; sortable, searchable, CSV export |
| **Compare** | Up to five offices overlaid on one chart |
| **Insights** | Auto-written summary: peak, sharpest rise/fall, decade CAGR, dominant class, partial-year warning |

### Things you can do

- **Scope** any state → RTO/DTO (all 143 Rajasthan offices, grouped; fitness centres kept separate).
- **Zoom** by dragging across the trend chart, or with 10/25/50-year/full-history presets.
- **Inspect a year** by clicking it in any chart — the detail card, table and markers follow.
- **Drill** with `Shift`-click on a legend chip, a stacked segment or a heatmap cell to filter
  the whole dashboard to that class/fuel/category. `Esc` clears.
- **Compare** offices; alternating solid/dashed lines so colour isn't the only cue.
- **Switch number format** between Indian (L / Cr) and plain comma grouping.
- **Export** CSV of the visible series or a JSON bundle of everything loaded.
- **Share** a view — scope, metric, dimension, zoom and drill live in the URL hash.
- **Refresh** clears the local cache and re-pulls from upstream.

![Dashboard, light theme](docs/screenshot-light.png)

---

## Repository layout

```
.
├── README.md                  ← you are here
├── AGENTS.md                  ← operating manual for AI agents / new contributors
├── dashboard/
│   ├── server.py              ← stdlib HTTP server: static files + API proxy + disk cache
│   ├── start.bat              ← double-click launcher (Windows)
│   ├── README.md              ← dashboard-specific guide
│   └── static/
│       ├── index.html         ← layout and controls
│       ├── styles.css         ← dark/light theme
│       └── app.js             ← state, data loading, SVG charts, drill-down, exports
├── scripts/
│   └── jaipur_rto_vehicles.py ← standalone CLI (stdlib only), CSV/JSON output
└── docs/
    ├── API.md                 ← exact upstream endpoint contract + quirks
    ├── ARCHITECTURE.md        ← data flow, caching, chart engine, state model
    └── DATA-NOTES.md          ← what the numbers mean, and how not to misread them
```

---

## How it works, in one paragraph

`server.py` proxies four GET endpoints on `analytics.parivahan.gov.in`, caches every response
on disk for six hours (stale-on-error), and fans out breakdown requests across a small thread
pool. The browser never talks to the upstream API — it only talks to `127.0.0.1`. `app.js`
holds one flat `state` object, renders hand-written SVG, and re-renders on change. Details:
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Reading the numbers correctly

- **"Registered" = recorded in VAHAN.** It is the cumulative register of every registration on
  record since the office opened — not the count of vehicles currently plying. De-registered
  and scrapped vehicles are not necessarily removed.
- **The newest year is year-to-date** and is labelled `YTD` everywhere. It is never comparable
  to a full year.
- **Counts are by office of registration.** Jaipur district is split across RJ-14, RJ-59,
  RJ-141, RJ-142 and RJ-52 — pick *All offices in this state* for the state total.
- **Integrity guard:** the sum of the yearly series equals the API's cumulative total for the
  same office, and the class distribution sums to it too. If that stops being true, a parameter
  is wrong and the dashboard is showing bad data.

Full explanation and known anomalies: [docs/DATA-NOTES.md](docs/DATA-NOTES.md).

---

## Requirements and limits

- Python 3.9+, no third-party packages; any modern browser.
- The server binds to `127.0.0.1` only. Upstream blocks datacenter IPs and headless browsers,
  so run this from a normal machine on a normal connection.
- Upstream is undocumented and has changed host once already (VAHAN 4 → Analytics). The
  endpoint contract is pinned in `server.py` and written down in [docs/API.md](docs/API.md).
- First load of a new breakdown dimension takes a few seconds (one upstream call per value,
  cached afterwards).
- Data is the government's; this repository only provides tooling.

---

## For AI agents

Start with [AGENTS.md](AGENTS.md). It contains the repo map, the invariants you must not break,
the exact commands, and a symptom → cause → fix debugging table.

## Upstream

Ministry of Road Transport & Highways, Government of India —
<https://analytics.parivahan.gov.in/analytics/publicdashboard/vahan>
