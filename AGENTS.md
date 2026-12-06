# AGENTS.md — operating manual for this repository

Written for an AI agent (or a new human contributor) picking this up cold. Read it before
changing anything. It states what the code does, which rules are load-bearing, and how to verify
a change without guessing.

---

## 1. What this repo is

A **static-first** explorer for the Indian government's VAHAN vehicle-registration data, served
by the Parivahan Analytics JSON API, plus a local live-mode proxy.

- `site/` — the whole web app. Vanilla JS, hand-written SVG, no framework, no chart library, no
  CDN, no build step, no package manager. Published to GitHub Pages as-is.
- `site/data/` — the baked snapshot the published page reads. Generated, never hand-edited.
- `dashboard/server.py` — Python 3.9+ **standard library only**. Serves `site/` and proxies the
  upstream API with a disk cache. This is the only code that talks to the government.
- `scripts/bake_site.py` — same transport, writes `site/data/`.
- `scripts/jaipur_rto_vehicles.py` — headless CLI.

There is no lockfile, no transpiler, no test framework. If you find yourself wanting one, stop:
the absence of dependencies is a design requirement, not an oversight (§7).

---

## 2. Why there are two data modes

`analytics.parivahan.gov.in` answers with `Cross-Origin-Resource-Policy: same-origin` and no
`Access-Control-Allow-Origin`. A browser on `github.io` therefore cannot call it, and no amount of
client code changes that. So:

- **baked** — `site/data/*.json`, produced by `scripts/bake_site.py` on a normal connection.
- **live** — `dashboard/server.py`, same origin as the page, so no CORS involved.

`app.js` decides once, in `detectMode()`, by calling `GET api/ping`. Everything after that goes
through four adapter functions (`loadBoot`, `scopesFor`, `seriesFor`, `breakdownFor`) that hide
the difference. **Never call `fetch('api/…')` or `fetch('data/…')` outside those four** — that is
how the two modes stay in sync.

---

## 3. File map

| File | Responsibility | Touch it when |
|---|---|---|
| `site/index.html` | Layout, card shells, controls | adding a card, chart host or control |
| `site/solid-glass.css` | The Solid Glass material, vendored verbatim from upstream (MIT) | **never** — re-copy from `~/.hermes/skills/creative/solid-glass-ui/assets/` instead |
| `site/site.css` | Layout, chart marks, table, the `--c1…--c8` grey ramp | styling and spacing only |
| `site/app.js` | `state`, data adapters, SVG charts, interactions, exports, hash | anything behavioural |
| `site/data/manifest.json` | Scopes, dimension lists, bake timestamp, `deep` list | generated — re-bake, don't edit |
| `site/data/breakdown/<SCOPE>__<dim>.json` | Year × value matrix for one scope and dimension | generated |
| `dashboard/server.py` | `/api/*`, upstream params, disk cache, thread pool, static serving | upstream changes, new endpoint, cache rules |
| `scripts/bake_site.py` | Snapshot writer; `DEEP` decides which scopes get matrices | changing what the published page can show |
| `scripts/jaipur_rto_vehicles.py` | CLI, CSV/JSON writer | CLI output changes |
| `docs/API.md` | Upstream contract and quirks | when you learn something new about the API |
| `docs/ARCHITECTURE.md` | Data flow, chart engine, state model | when you change structure |
| `docs/DATA-NOTES.md` | Semantics of the numbers | when you change what is displayed or computed |
| `docs/DEPLOY.md` | How the page gets published and refreshed | changing the workflow |
| `.github/workflows/pages.yml` | Publishes `site/` on push to `main` | changing the deploy |

Inside `app.js` the sections run in this order: numbers → data adapters → utils → series →
main chart → composition → heatmap → year detail → table → insights → KPIs → legend → controls →
hash → drawing → setup → export → init. Follow it when adding code.

---

## 4. Invariants you must not break

1. **Σ(yearly series) = cumulative total**, per scope. The sidebar prints this equality. If a
   change makes it read `≠`, the parameter set is wrong — stop and compare against
   `docs/API.md` §3.2–3.3.
2. **The current year is YTD.** It must never receive a YoY value, never win "peak year", and
   must always be marked (KPI tag, `YYYY YTD` axis label, dashed rule). This is enforced in
   `tableRows()`, `drawMain()` and `renderKpis()`.
3. **Additive dimensions only** for the integrity check and for "% share" honesty:
   `vehicleClasses`, `vehicleSubCategories`, `vehicleFuels`, `vehicleEmissions`,
   `vehicleOwnerType`, `vehicleStatus`, `vehicleType`. `vehicleCategoryGroup` (overlapping
   groups) and `evType` (EVs only) do **not** sum to the total — that is upstream, not a bug.
4. **Dimension values are exact option text** (`M-Cycle/Scooter`, `BHARAT STAGE III/IV`). Never
   slugify, case-fold or trim them; they are query parameters upstream.
5. **Blind-fold the four adapters, not the call sites.** Any new data need goes through them.
6. **Deleting `dashboard/cache/` is always safe.** Deleting `site/data/` costs a re-bake.
7. **The static page must work from `file://`-like serving** — no absolute paths, no `api/` call
   that is not optional. Test it with `python3 -m http.server` in `site/`.

---

## 5. Commands

```bash
# baked mode (exactly what Pages serves)
cd site && python3 -m http.server 8811

# live mode
cd dashboard && python3 server.py --open

# re-bake the published snapshot (idempotent: skips matrices already on disk)
python3 scripts/bake_site.py              # add --force to re-pull everything
python3 scripts/bake_site.py --series-only

# CLI sanity check — must print "(matches)"
python3 scripts/jaipur_rto_vehicles.py --rto 14

# verify every endpoint live mode uses
curl -s "http://127.0.0.1:8765/api/ping"
curl -s "http://127.0.0.1:8765/api/bootstrap"                | head -c 300
curl -s "http://127.0.0.1:8765/api/series?state=RJ&rto=14"   | head -c 300
curl -s "http://127.0.0.1:8765/api/breakdown?state=RJ&rto=14&dim=vehicleClasses" | head -c 300
```

---

## 6. Symptom → cause → fix

| Symptom | Likely cause | Fix |
|---|---|---|
| Page loads, every card says "not in this build" | `site/data` missing or scope not in `manifest.deep` | re-bake, or add the scope to `DEEP` in `scripts/bake_site.py` |
| Badge says "baked snapshot" on a local run | `api/ping` did not answer — wrong port, or `server.py` not running | start `dashboard/server.py`; the page and API must share an origin |
| Sidebar reads `Σ yearly ≠ total` | a parameter in `BASE_PARAMS` or `series_for()` is wrong | compare with `docs/API.md` §3.3, revert the change |
| Charts flat/empty at the right edge | current year has no data yet, or the range is clamped | check `state.range` vs `minYear()/maxYear()` |
| A 429 bursts during a bake | the 1500 req/min budget | expected: the script backs off and retries the missing scopes in pass 2 |
| Heatmap rows unlabelled | `bd.series` empty for that dimension and scope | confirm the file exists in `site/data/breakdown/` |
| Tooltip stuck on screen | pointer left the SVG without `pointerleave` | check the `hideTip()` calls in the draw function you touched |
| Layout breaks under 1000 px | a new grid without a `@media` rule | add it to the responsive block at the end of `site.css` |

---

## 7. Rules of the material (Solid Glass)

The design is not free-form. Vendored from `deeplethe/solid-glass` (MIT); four rules:

1. **The finish is at the edge** — rim, hairline, shadow. Never a gradient or gloss on a face.
2. **Heavy, not airy** — neutral grey; the dark blur has no `saturate()`.
3. **Depth is thickness** — panel < card < popover. Thicker means *less* see-through.
4. **One state** — hovered, chosen and held-open all wear the same small clear pane.

Plus: hue is meaning (brand, success, destructive, YTD) and nothing else; motion means running.
Charts are greys (`--c1…--c8`), with one brand hue on the leading stack. Class names come from
the material (`sg-card`, `sg-panel`, `sg-control`, `sg-input`, `sg-well`, `sg-chosen`, `sg-mark`);
layout classes are ours (`card`, `kpi`, `charthost`, `legenditem`).

Verify visually, never by reading CSS: screenshot dark **and** light, and look for a second ring
at any pane edge, text under 4.5:1, or a pane that has no visible edge.

---

## 8. Publishing

Push to `main`; `.github/workflows/pages.yml` publishes `site/` to GitHub Pages. Nothing is built
in CI — the snapshot in `site/data/` is committed, so a re-bake is a local step followed by a
commit. Full procedure and the reason for it: `docs/DEPLOY.md`.
