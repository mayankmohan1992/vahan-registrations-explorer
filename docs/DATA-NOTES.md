# Data notes — what the numbers actually mean

Read this before quoting a figure to anyone. The dashboard is only as honest as its definitions.

---

## 1. What a "registration" is

VAHAN records **registration events at an office of registration**. Each row the dashboard
shows is the count of vehicles registered at that office in that year.

Two consequences:

- **It is a flow, not a stock.** The yearly series is events per year. The cumulative series is
  the running sum of events — the register — which is *not* the number of vehicles currently on
  the road. Vehicles that were scrapped, exported or de-registered are not necessarily removed.
- **Office, not district.** A vehicle is counted where it was registered, which for a company
  fleet may not be where it operates.

So the honest phrasing is **"17.28 lakh vehicles are on the register at Jaipur First RTO"**, not
"Jaipur has 17.28 lakh vehicles".

---

## 2. Annual vs cumulative

```
annual[y]      = vehicles registered at the office during year y
cumulative[y]  = Σ annual[≤ y]
total          = cumulative[latest]  ==  Σ annual[*]      ← always equal
```

The equality is enforced by construction (`cumulativeSeries()` in `app.js`) and cross-checked
against a second endpoint (`dashboardcount`). If they ever diverge, the parameter set is wrong.

---

## 3. The current year is partial — the most common mistake

The newest year runs only to today. It is therefore **not** comparable with a full year.

Worked example, RJ-14, 4 Dec 2026:

| | Value |
|---|---|
| 2026 to date (≈ 11 months) | 2,07,712 |
| 2025 full year | 2,03,422 |
| 2024 full year | 2,06,537 |

- Correct reading: "2026 has already matched all of 2025 in eleven months — roughly +10–11% on a
  like-for-like basis."
- Wrong reading: "2026 grew 2% over 2025." That compares eleven months with twelve.

The UI enforces this everywhere: the KPI says *"YTD, already 102% of full 2025"*, the table tags
the row `YTD`, the charts dash the current year, and the peak/CAGR calculations exclude it.

---

## 4. Which geography do you mean?

Offices are not districts. Jaipur district, as of 2026-12-04:

| Office | Code | Cumulative | Character |
|---|---|---|---|
| Jaipur (First) RTO | RJ-14 | 17,28,157 | the historic Jaipur RTO; cars + two-wheelers |
| Jaipur (Second) RTO | RJ-59 | 3,17,656 | opened 2023; fastest-growing |
| Jagatpura ARTO | RJ-141 | 1,95,364 | goods carriers and e-rickshaws dominate |
| Shahpura DTO | RJ-52 | 80,272 | rural Jaipur district |
| Vidhyadhar Nagar DTO | RJ-142 | 71 | effectively empty (see §7) |
| **All of the above** | | **23,21,520** | |
| City offices only (14+59+141+142) | | 22,41,248 | |

Rajasthan as a whole: **1,22,22,797** — RJ-14 is ~14% of the state register.

Rule of thumb: when someone says "Jaipur RTO", they mean **RJ-14**. When they say "Jaipur", ask.

---

## 5. The dimensions

| Dimension | What it is | Gotchas |
|---|---|---|
| Vehicle class (76) | body/use type: `M-Cycle/Scooter`, `Motor Car`, `Goods Carrier`, `e-Rickshaw(P)`… | fine-grained; the top 3 are ~97% of a city office |
| Vehicle category (17) | coarser: `TWO WHEELER(NT)`, `LIGHT MOTOR VEHICLE`… | `(NT)` = non-transport, `(T)` = transport |
| Category group (11) | 2W / 3W / 4W groupings | groups are not additive with classes |
| Fuel (34) | `PETROL`, `PETROL(E20)`, `DIESEL`, `PURE EV`, `ELECTRIC(BOV)`, `CNG ONLY`… | fuel strings changed over time; `PETROL(E20)` appears only recently, so early years look "pure petrol" |
| Emission norm (26) | `BHARAT STAGE I…VI`, `NOT AVAILABLE` | `NOT AVAILABLE` is a real bucket, not missing data |
| Owner type (27) | `PRIVATE`, `CENTRAL GOVERNMENT`… | occasionally blank for old records |
| EV type (4) | `PURE EV`, `PLUG IN HYBRID EV`, `STRONG HYBRID EV`, `ELECTRIC BOV` | `ELECTRIC(BOV)` is a *fuel* value, `PURE EV` an EV-type value — different axes |
| Status (11) | `ACTIVE`, `NOC ISSUED`, `RC CANCEL`… | distributions here describe the current register, not the year's events |
| Transport / non-transport | commercial vs private | cleanest split for "commercial vehicles" questions |

Sum of any one dimension equals the office total for that period — that is the integrity check.

---

## 6. History and its shape

- Coverage differs by office: RJ-14 from **1936**, Rajasthan from **1889**, Delhi from **1928**,
  RJ-59 only from **2023**. Never assume a common start year.
- Pre-1990 counts are tiny (single digits to a few thousand). Percentage growth computed there
  is noise; the dashboard ignores years below 1% of the peak when finding "sharpest rise/fall".
- **2020** is the COVID collapse (−27.5% for RJ-14), **2021–22** the rebound (+121% in 2022).
  Any trend line crossing 2020 must be read with that in mind.
- Offices created recently inherit no history: RJ-59 started in 2023 and already shows >60k/year,
  which is partly reallocation from RJ-14 rather than pure growth.

---

## 7. Known anomalies

- **RJ-142 (Vidhyadhar Nagar)** exists in the RTO directory with 71 vehicles, all 2012–2016.
  Treat it as an empty office, not a data error.
- **Fitness centres and dealers** appear as "RTOs" in the directory (e.g. `Jaipur Vehicle
  Fitness and Maintenance Center - RJ234`). They are excluded from the office dropdown's main
  group; do not add them to a district total.
- **Very old model rows** can carry `NOT AVAILABLE` in the emission norm; that is upstream, not
  something to clean.
- **Counts can move backwards** for a past year if records are corrected upstream. Two pulls a
  week apart are not guaranteed to be identical.

---

## 8. Answering typical questions

| Question | Use |
|---|---|
| "How many vehicles are registered in Jaipur RTO?" | cumulative, RJ-14 → *17.28 L* (say "on the register") |
| "How many were added last year?" | annual, last full year (2025) → *2.03 L* |
| "How fast is it growing?" | 10-year CAGR (12.6%) or 5-year average (~1.65 L/yr) |
| "What share is two-wheelers?" | composition, vehicle class, all years → *62%* |
| "Is EV adoption rising?" | composition, fuel, `% share`, look at `PURE EV` + `ELECTRIC(BOV)` |
| "How does Jaipur compare with Jodhpur?" | compare mode, RJ-14 vs RJ-19 |
| "How has the state grown?" | select *All offices in this state* |

Always state the scope, the office code and whether the year is YTD.

---

## 9. Verification

```bash
python scripts/jaipur_rto_vehicles.py --rto 14
#   cumulative registered vehicles : 17,28,157
#   sum of yearly registrations    : 17,28,157  (matches)
```

If `matches` becomes `MISMATCH`, stop and fix the parameters before trusting any chart:
see `docs/API.md` §5.
