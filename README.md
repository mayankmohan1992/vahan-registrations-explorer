# VAHAN Registrations Explorer

**Live: <https://mayankmohan1992.github.io/vahan-registrations-explorer/>** — no install, no login.

Every vehicle registration on record at Jaipur's RTOs, and at all 143 offices in Rajasthan,
sliceable by vehicle class, fuel, emission norm, owner type and more. Built from the
government's own VAHAN register through the Parivahan Analytics JSON API.

![Dashboard, dark](docs/screenshot-dark.png)

---

## What it does

| View | What it answers |
|---|---|
| **KPI strip** | Total on the register, current year to date, last full year with YoY, 10-year CAGR, peak year, years of history |
| **Registrations per year** | Full history (1936 → today for RJ-14), area / line / YoY, log scale, drag-to-zoom, click a year |
| **Composition over time** | Stacked bars for any of 9 dimensions, counts or % share, top-N + "Other" |
| **Year detail** | For one year: top classes, fuels, categories, emission norms and status with shares |
| **Year × class heatmap** | Which classes drove which years |
| **Every year on record** | Sortable, searchable table with YoY, cumulative and share; CSV export |
| **Compare** | Up to four offices overlaid on one chart, solid/dashed alternation so colour is not the only cue |
| **Insights** | Auto-written summary: peak, sharpest rise and fall, decade CAGR, dominant class, partial-year warning |

Scope any state, then any office. `Shift`-click a stacked segment, a legend chip or a heatmap
cell to drill the whole dashboard into that value; `Esc` clears. Hovering a legend entry isolates
its segments. The whole view — scope, metric, dimension, zoom, drill, comparison, theme — lives in
the URL, so any view can be shared.

---

## Two ways to run it

The Parivahan API sends `Cross-Origin-Resource-Policy: same-origin` and no CORS header, so a
browser on `github.io` **cannot** call it. That single fact shapes the design: one front end, two
data sources, identical behaviour.

| Mode | What serves the numbers | When |
|---|---|---|
| **baked** | `site/data/*.json`, a snapshot pulled by `scripts/bake_site.py` | the published page — works offline, no server |
| **live** | `dashboard/server.py`, a stdlib proxy with a 6 h disk cache | a local run on a normal connection |

The front end asks `GET api/ping` once. If the local server answers, it reads live; otherwise it
reads the baked snapshot. Nothing else differs.

```bash
# baked mode, exactly as GitHub Pages serves it
cd site && python3 -m http.server 8811

# live mode
cd dashboard && python3 server.py --open        # → http://127.0.0.1:8765

# refresh the published snapshot (~179 scopes + 54 matrices, ≈30 s)
python3 scripts/bake_site.py
```

Command line, when you just want the numbers:

```bash
python scripts/jaipur_rto_vehicles.py                    # every Jaipur office
python scripts/jaipur_rto_vehicles.py --rto 14           # RJ-14 only
python scripts/jaipur_rto_vehicles.py --rto 0 --csv out  # whole state + CSV/JSON
```

Requirements: Python 3.9+, any modern browser. No packages, no build step, no CDN, no fonts to
download.

---

## Repository layout

```
.
├── site/                     ← the web app — this is what gets published
│   ├── index.html            layout
│   ├── solid-glass.css       the Solid Glass material (MIT, deeplethe/solid-glass)
│   ├── site.css              layout and chart marks only
│   ├── app.js                state, data adapters, SVG charts, exports
│   └── data/                 the baked snapshot: manifest + one file per matrix
├── scripts/
│   ├── bake_site.py          pulls the snapshot the static page runs on
│   └── jaipur_rto_vehicles.py  standalone CLI (stdlib only)
├── dashboard/
│   ├── server.py             live proxy: serves site/ and /api/*
│   ├── start.bat             double-click launcher (Windows)
│   └── README.md             live-mode guide
├── docs/
│   ├── API.md                exact upstream contract + quirks
│   ├── ARCHITECTURE.md       data flow, chart engine, state model
│   ├── DATA-NOTES.md         what the numbers mean, and how not to misread them
│   └── DEPLOY.md             how the page is published and refreshed
├── .github/workflows/pages.yml   publishes site/ to GitHub Pages on push
└── AGENTS.md                 operating manual for an AI agent or new contributor
```

---

## How it works, in one paragraph

`scripts/bake_site.py` pulls every scope's yearly series and the Jaipur matrices into
`site/data/` — one file per (scope, dimension) so the page loads only what it shows.
`app.js` holds one flat `state` object, renders hand-written SVG from it, and re-renders on
change; a data adapter hides whether the numbers came from `data/*.json` or from `server.py`.
That server proxies the upstream endpoints with a six-hour disk cache and an eight-wide thread
pool, and is the only part that talks to the government at all. Details:
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Reading the numbers correctly

- **"Registered" = recorded in VAHAN.** It is the cumulative register of every registration at
  that office since it opened — not the count of vehicles currently plying. De-registered and
  scrapped vehicles are not necessarily removed.
- **The newest year is year to date** and is labelled `YTD` everywhere: on the KPI, the axis, the
  table, and by a dashed rule. It is never comparable to a full year, so it never gets a YoY
  figure and never wins "peak year".
- **Counts are by office of registration.** Jaipur district spans RJ-14, RJ-59, RJ-141, RJ-142 and
  RJ-52 — pick *All offices in this state* for the state total.
- **Integrity guard:** for every scope, Σ(yearly series) = the API's cumulative total. The sidebar
  shows that equality live (`Σ yearly = 1,727,033 = cumulative total ✓`). If it ever reads `≠`,
  a parameter is wrong and the charts are lying.

Full explanation, anomalies and worked examples: **[docs/DATA-NOTES.md](docs/DATA-NOTES.md)**.

---

## The design

Solid Glass — a dark-first material from [deeplethe/solid-glass](https://github.com/deeplethe/solid-glass)
(MIT): neutral smoked panes that read solid from a distance and only as glass at the edge, a line
of light along the top, a hairline round, a shadow gathered underneath. No gradient across a face,
no refraction, no colour of its own. Charts are greys, with one brand hue on the leading series
where the series must be told apart. Light theme included; a "reduce transparency" switch drops
the blur for older GPUs.

---

## Requirements and limits

- The published page is a **snapshot**; the sidebar says when it was taken. Re-bake and push to
  update it — see [docs/DEPLOY.md](docs/DEPLOY.md).
- The snapshot carries **yearly series for 36 states and all 143 Rajasthan offices**, and the full
  year × dimension matrices for **Jaipur's five offices and the Rajasthan total** (marked ◆ in the
  office picker). A matrix costs one upstream request per value — up to 76 per dimension — so
  extending it to every office is a deliberate choice, not a default: see `DEEP` in
  `scripts/bake_site.py`.
- Upstream blocks datacenter IPs and headless browsers, and has changed host once already
  (VAHAN 4 → Analytics). The contract is pinned in `server.py` and written down in
  [docs/API.md](docs/API.md).
- Data is the government's; this repository only provides tooling.

---

## For AI agents

Start with [AGENTS.md](AGENTS.md): repo map, the invariants you must not break, exact commands,
and a symptom → cause → fix table.

## Upstream

Ministry of Road Transport & Highways, Government of India —
<https://analytics.parivahan.gov.in/analytics/publicdashboard/vahan>
