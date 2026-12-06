#!/usr/bin/env python3
"""
Bake a static snapshot of the VAHAN data for the GitHub Pages build.

GitHub Pages is static and analytics.parivahan.gov.in sends
`Cross-Origin-Resource-Policy: same-origin` with no CORS header, so a browser
on github.io cannot call the upstream API. This script does the calling
instead, from a normal residential connection, and writes:

    site/data/manifest.json                          scopes, dimension lists, provenance
    site/data/breakdown/<scope>__<dim>.json          year x value matrices

Every office in the state gets its yearly series (~1 KB each). The full
year x dimension matrices are baked only for the deep scopes (Jaipur district
offices + the state total), because each matrix costs one upstream request per
value of the dimension.

    python scripts/bake_site.py                 # everything, skipping what exists
    python scripts/bake_site.py --force         # re-pull everything
    python scripts/bake_site.py --series-only   # skip the matrices

Stdlib only, same transport as dashboard/server.py.
"""
import argparse
import html as htmlmod
import json
import re
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "site" / "data"
BDIR = OUT / "breakdown"

API = "https://analytics.parivahan.gov.in/analytics"
PAGE = f"{API}/publicdashboard/vahan"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
YEAR = time.strftime("%Y")
POOL = ThreadPoolExecutor(max_workers=8)
NET = threading.Semaphore(8)
PRINT_LOCK = threading.Lock()

BASE_PARAMS = {
    "timePeriod": "2",
    "fitnessCheck": "0",
    "vehicleType": "",
    "archiveTypeAC": "ACTIVE_COMPLIANT",
    "archiveTypeANC": "ACTIVE_NON_COMPLIANT",
    "archiveTypePA": "",
    "archiveTypeTA": "",
    "archiveTypeNA": "",
}

DIMS = [
    ("vehicleClasses", "Vehicle class"),
    ("vehicleSubCategories", "Vehicle category"),
    ("vehicleCategoryGroup", "Category group"),
    ("vehicleFuels", "Fuel"),
    ("vehicleEmissions", "Emission norm"),
    ("vehicleOwnerType", "Owner type"),
    ("evType", "EV type"),
    ("vehicleStatus", "Vehicle status"),
    ("vehicleType", "Transport / non-transport"),
]

# Full matrices for these (Jaipur district + the state as a whole).
DEEP = ["RJ|0", "RJ|14", "RJ|59", "RJ|141", "RJ|52", "RJ|142"]




def log(*a):
    with PRINT_LOCK:
        print(*a, flush=True)


def _get(url, timeout=90):
    req = urllib.request.Request(url, headers={
        "User-Agent": UA,
        "Accept": "application/json, text/plain, */*",
        "Referer": PAGE,
    })
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", "replace")


def api_json(path, params, tries=4):
    q = urllib.parse.urlencode({k: v for k, v in params.items() if v is not None})
    url = f"{API}/{path}?{q}"
    last = None
    for attempt in range(tries):
        try:
            with NET:
                return json.loads(_get(url))
        except urllib.error.HTTPError as e:
            last = e
            # 429 = the 1500/min budget. Back off properly instead of hammering.
            time.sleep(5.0 + 4.0 * attempt if e.code == 429 else 0.8 * (attempt + 1))
        except Exception as e:                    # noqa: BLE001
            last = e
            time.sleep(0.8 * (attempt + 1))
    raise RuntimeError(f"{path}: {last}")


def api_num(v):
    return int(str(v).replace(",", "").strip() or 0)


# ------------------------------------------------------------------ upstream
def dimension_values():
    html = _get(PAGE)
    out, states, names = {}, [], {}
    for key, _label in DIMS:
        m = re.search(r'<select[^>]*name="%s"[^>]*>(.*?)</select>' % re.escape(key), html, re.S)
        vals = []
        if m:
            vals = [v.strip() for v, _t in
                    re.findall(r'<option[^>]*value="([^"]*)"[^>]*>(.*?)</option>', m.group(1), re.S)
                    if v.strip()]
        out[key] = vals
    m = re.search(r'<select[^>]*name="stateCode"[^>]*>(.*?)</select>', html, re.S)
    if m:
        for v, t in re.findall(r'<option[^>]*value="([^"]*)"[^>]*>(.*?)</option>', m.group(1), re.S):
            v, t = v.strip(), htmlmod.unescape(re.sub(r"<[^>]+>", "", t)).strip()
            if v:
                states.append(v)
                names[v] = t
    return {"values": out, "states": states, "state_names": names}


def series_for(state, rto, dim=None, value=None):
    p = dict(BASE_PARAMS)
    p.update({"stateCode": state, "rtoCode": rto, "toYear": YEAR, "fromYear": YEAR,
              "calendarType": "1", "vehicleClasses": "", "vehicleMakers": "",
              "vehicleSubCategories": "", "vehicleEmissions": "", "vehicleFuels": "",
              "vehicleCategoryGroup": "", "evType": "", "vehicleStatus": "",
              "vehicleOwnerType": ""})
    if dim:
        p[dim] = value or ""
    rows = api_json("publicdashboard/vahandashboard/durationWiseRegistrationTable", p)
    return {str(int(r["year"])): int(r["registeredVehicleCount"] or 0)
            for r in rows or [] if int(r.get("registeredVehicleCount") or 0)}


def total_for(state, rto):
    p = dict(BASE_PARAMS)
    p.update({"stateCode": state, "rtoCode": rto, "toYear": YEAR, "fromYear": YEAR,
              "viewModes": "registration"})
    return api_num(api_json("publicdashboard/vahan/registration/dashboardcount", p)
                   .get("totalTransactions"))


def rtos(state):
    rows = api_json("json_rtos", {"stateCode": state}) or []
    out = [{"code": str(r.get("rtoCode")), "name": htmlmod.unescape(r.get("rtoName", ""))}
           for r in rows]
    out.sort(key=lambda r: (0, int(r["code"])) if r["code"].isdigit() else (1, 0))
    return out


# ------------------------------------------------------------------ writing
def write_json(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(obj, separators=(",", ":")), encoding="utf-8")
    tmp.replace(path)


def slug(scope_id):
    return scope_id.replace("|", "_")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true", help="re-pull even if the file exists")
    ap.add_argument("--series-only", action="store_true", help="skip the matrices")
    args = ap.parse_args()

    OUT.mkdir(parents=True, exist_ok=True)
    t0 = time.time()

    log("· reading option lists from the dashboard page")
    meta = dimension_values()
    dims = [{"key": k, "label": lbl, "values": meta["values"].get(k, [])} for k, lbl in DIMS]
    log(f"  {len(meta['states'])} states, " + ", ".join(f"{d['key']}={len(d['values'])}" for d in dims))

    log("· reading the Rajasthan office directory")
    offices = rtos("RJ")
    log(f"  {len(offices)} offices (incl. fitness centres and dealers)")

    # Every state at state level (36 scopes) so the picker is never empty and
    # cross-state comparison works; then every Rajasthan office.
    wanted, seen = [], set()
    for code in meta["states"]:
        wanted.append((code, "0", f"» All offices in {meta['state_names'].get(code, code)}", "state"))
        seen.add(f"{code}|0")
    for o in offices:
        sid = f"RJ|{o['code']}"
        if sid not in seen:
            wanted.append(("RJ", o["code"], o["name"], "office"))
            seen.add(sid)

    scopes = []
    log(f"· pulling {len(wanted)} series (1 request each, plus a total)")
    done = [0]

    def one(item):
        state, rto, name, kind = item
        try:
            years = series_for(state, rto)
            total = total_for(state, rto)
        except Exception:                                  # noqa: BLE001
            log(f"  !! {state}|{rto} failed")
            traceback.print_exc()
            return None
        done[0] += 1
        if done[0] % 25 == 0:
            log(f"  … {done[0]}/{len(wanted)}")
        return {"id": f"{state}|{rto}", "state": state, "rto": rto, "name": name,
                "kind": kind, "years": years, "total": total}

    for s in POOL.map(one, wanted):
        if s:
            scopes.append(s)

    # 429s drop scopes on the floor; retry whatever is missing before writing
    # the manifest, otherwise an office silently disappears from the picker.
    for attempt in range(3):
        got = {s["id"] for s in scopes}
        missing = [w for w in wanted if f"{w[0]}|{w[1]}" not in got]
        if not missing:
            break
        log(f"· {len(missing)} scopes missing ({', '.join(w[0]+'|'+w[1] for w in missing[:5])}"
            f"{' …' if len(missing) > 5 else ''}) — retry {attempt + 1}/3 in 20s")
        time.sleep(20)
        for s in POOL.map(one, missing):
            if s:
                scopes.append(s)

    # Integrity: sum of the yearly series must equal the cumulative total.
    bad = [s["id"] for s in scopes if sum(s["years"].values()) != s["total"]]
    log(f"  integrity: {len(scopes) - len(bad)}/{len(scopes)} scopes match, bad={bad[:6]}")

    # State names for the picker.
    states = [{"code": c, "name": meta["state_names"].get(c, c)} for c in meta["states"]]

    deep = []
    if not args.series_only:
        for scope in scopes:
            if scope["id"] not in DEEP:
                continue
            deep.append(scope["id"])
            for dim, _label in DIMS:
                path = BDIR / f"{slug(scope['id'])}__{dim}.json"
                if path.exists() and not args.force:
                    continue
                values = meta["values"].get(dim, [])

                def pull(v):
                    try:
                        return v, series_for(scope["state"], scope["rto"], dim, v)
                    except Exception:                      # noqa: BLE001
                        return v, None
                rows, years = {}, set()
                for v, s in POOL.map(pull, values):
                    if s:
                        rows[v] = s
                        years.update(s)
                obj = {"dim": dim, "years": sorted(int(y) for y in years),
                       "series": [{"key": v, "values": rows[v], "total": sum(rows[v].values())}
                                  for v in values if v in rows]}
                write_json(path, obj)
                log(f"  · {scope['id']} {dim}: {len(obj['series'])}/{len(values)} values, "
                    f"Σ={sum(x['total'] for x in obj['series']):,}")

    manifest = {
        "generated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "year": int(YEAR),
        "source": "Ministry of Road Transport & Highways — VAHAN, via analytics.parivahan.gov.in",
        "dims": dims,
        "states": states,
        "scopes": sorted(scopes, key=lambda s: (s["state"], int(s["rto"]) if s["rto"].isdigit() else 0)),
        "deep": deep,
    }
    write_json(OUT / "manifest.json", manifest)

    size = sum(f.stat().st_size for f in OUT.rglob("*.json"))
    log(f"\ndone in {time.time() - t0:.0f}s · {len(scopes)} scopes · "
        f"{len(list(OUT.rglob('*.json')))} files · {size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
