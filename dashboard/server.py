#!/usr/bin/env python3
"""
VAHAN Registrations Explorer - local dashboard server.

Serves a single-page dashboard and proxies the Parivahan Analytics JSON API
(analytics.parivahan.gov.in) with disk caching, request pooling and retries.

    python server.py            -> http://127.0.0.1:8765
    python server.py --port 9000
"""
import argparse
import hashlib
import html as htmlmod
import json
import os
import re
import socketserver
import threading
import time
import traceback
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
STATIC = (ROOT.parent / "site").resolve()   # one front end for both modes
CACHE = ROOT / "cache"
CACHE.mkdir(exist_ok=True)

API = "https://analytics.parivahan.gov.in/analytics"
PAGE = f"{API}/publicdashboard/vahan"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")

TTL = 6 * 3600          # cache freshness
YEAR = time.strftime("%Y")
POOL = ThreadPoolExecutor(max_workers=8)
NET = threading.Semaphore(8)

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
    ("vehicleClasses", "Vehicle class", "vehicleClasses"),
    ("vehicleSubCategories", "Vehicle category", "vehicleSubCategories"),
    ("vehicleCategoryGroup", "Category group", "vehicleCategoryGroup"),
    ("vehicleFuels", "Fuel", "vehicleFuels"),
    ("vehicleEmissions", "Emission norm", "vehicleEmissions"),
    ("vehicleOwnerType", "Owner type", "vehicleOwnerType"),
    ("evType", "EV type", "evType"),
    ("vehicleStatus", "Vehicle status", "vehicleStatus"),
    ("vehicleType", "Transport / non-transport", "vehicleType"),
]

_lock = threading.Lock()


# ---------------------------------------------------------------- transport
def _get(url, timeout=60):
    req = urllib.request.Request(url, headers={
        "User-Agent": UA,
        "Accept": "application/json, text/plain, */*",
        "Referer": PAGE,
    })
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", "replace")


def _cache_path(key):
    h = hashlib.sha1(key.encode()).hexdigest()[:20]
    return CACHE / f"{h}.json"


def cached(key, producer, ttl=TTL, force=False):
    """Disk cache with stale-on-error fallback."""
    p = _cache_path(key)
    if not force and p.exists():
        try:
            blob = json.loads(p.read_text(encoding="utf-8"))
            if time.time() - blob["ts"] < ttl:
                return blob["data"]
        except Exception:
            pass
    try:
        data = producer()
    except Exception:
        if p.exists():                      # stale beats nothing
            return json.loads(p.read_text(encoding="utf-8"))["data"]
        raise
    with _lock:
        p.write_text(json.dumps({"ts": time.time(), "data": data}), encoding="utf-8")
    return data


def api_json(path, params, tries=3):
    q = urllib.parse.urlencode({k: v for k, v in params.items() if v is not None})
    url = f"{API}/{path}?{q}"

    def run():
        last = None
        for attempt in range(tries):
            try:
                with NET:
                    body = _get(url)
                return json.loads(body)
            except Exception as e:            # noqa: BLE001
                last = e
                time.sleep(0.6 * (attempt + 1))
        raise RuntimeError(f"{path}: {last}")

    return cached(url, run)


def api_num(v):
    return int(str(v).replace(",", "").strip() or 0)


# ---------------------------------------------------------------- dimensions
def dimension_values():
    """Option lists are server-rendered on the dashboard page - parse once a day."""
    def build():
        html = _get(PAGE, timeout=90)
        out = {}
        for key, _label, param in DIMS:
            m = re.search(r'<select[^>]*name="%s"[^>]*>(.*?)</select>' % re.escape(param),
                          html, re.S)
            vals = []
            if m:
                for v, t in re.findall(r'<option[^>]*value="([^"]*)"[^>]*>(.*?)</option>',
                                       m.group(1), re.S):
                    v = v.strip()
                    if v:
                        vals.append(v)
            out[param] = vals
        states, names = [], {}
        m = re.search(r'<select[^>]*name="stateCode"[^>]*>(.*?)</select>', html, re.S)
        if m:
            for v, t in re.findall(r'<option[^>]*value="([^"]*)"[^>]*>(.*?)</option>',
                                   m.group(1), re.S):
                v, t = v.strip(), htmlmod.unescape(re.sub(r"<[^>]+>", "", t)).strip()
                if v:
                    states.append(v)
                    names[v] = t
        return {"values": out, "states": states, "state_names": names}

    return cached("dimension-values-v1", build, ttl=24 * 3600)


# ---------------------------------------------------------------- data pulls
def series_for(state, rto, dim=None, value=None):
    p = dict(BASE_PARAMS)
    p.update({"stateCode": state, "rtoCode": rto, "toYear": YEAR, "fromYear": YEAR,
              "calendarType": "1", "vehicleClasses": "", "vehicleMakers": "",
              "vehicleSubCategories": "", "vehicleEmissions": "", "vehicleFuels": "",
              "vehicleCategoryGroup": "", "evType": "", "vehicleStatus": "",
              "vehicleOwnerType": ""})
    if dim:
        p[dim] = value
    rows = api_json("publicdashboard/vahandashboard/durationWiseRegistrationTable", p)
    out = {}
    for r in rows or []:
        n = int(r.get("registeredVehicleCount") or 0)
        if n:
            out[int(r["year"])] = n
    return out


def total_for(state, rto):
    p = dict(BASE_PARAMS)
    p.update({"stateCode": state, "rtoCode": rto, "toYear": YEAR, "fromYear": YEAR,
              "viewModes": "registration"})
    d = api_json("publicdashboard/vahan/registration/dashboardcount", p)
    return api_num(d.get("totalTransactions"))


def snapshot_dim(state, rto, year, endpoint):
    p = dict(BASE_PARAMS)
    p.update({"stateCode": state, "rtoCode": rto, "toYear": str(year),
              "fromYear": str(year), "timePeriod": "0", "vehicleClasses": "",
              "vehicleMakers": "", "vehicleSubCategories": "", "vehicleEmissions": "",
              "vehicleFuels": "", "vehicleCategoryGroup": "", "evType": "",
              "vehicleStatus": "", "vehicleOwnerType": ""})
    d = api_json(f"publicdashboard/vahandashboard/{endpoint}", p)
    if "datasets" in d:                       # statusdistribution shape
        data = (d["datasets"][0].get("data") or [])
    else:
        data = d.get("data") or []
    return [{"key": k, "value": int(v)} for k, v in zip(d.get("labels") or [], data)
            if isinstance(v, (int, float))]


SNAPSHOT_ENDPOINTS = {
    "vehicleClass": "classdistribution",
    "fuel": "fueltypedonutchart",
    "category": "categoriesdonutchart",
    "emission": "emissionTreeMap",
    "status": "statusdistribution",
}


# ---------------------------------------------------------------- handlers
def bootstrap():
    meta = dimension_values()
    dims = [{"key": key, "label": label, "param": param,
             "values": meta["values"].get(param, [])} for key, label, param in DIMS]
    return {"states": [{"code": c, "name": meta["state_names"].get(c, c)} for c in meta["states"]],
            "dims": dims, "year": int(YEAR)}


def rtos(state):
    rows = cached(f"rtos-{state}", lambda: api_json("json_rtos", {"stateCode": state}))
    out = [{"code": str(r.get("rtoCode")), "name": htmlmod.unescape(r.get("rtoName", ""))}
           for r in rows or []]
    out.sort(key=lambda r: (0, int(r["code"])) if r["code"].isdigit() else (1, 0))
    return [{"code": "0", "name": "» All offices in this state"}] + out


def series(state, rto, dim=None, value=None):
    key = f"series-{state}-{rto}-{dim}-{value}"
    if dim and value:
        data = cached(key, lambda: {"years": series_for(state, rto, dim, value).copy(),
                                    "total": sum(series_for(state, rto, dim, value).values())})
        return data
    return cached(f"series-{state}-{rto}",
                  lambda: {"years": series_for(state, rto), "total": total_for(state, rto)})


def breakdown(state, rto, dim):
    meta = dimension_values()
    values = meta["values"].get(dim, [])
    if not values:
        raise RuntimeError(f"unknown dimension {dim}")

    def build():
        years = {}
        rows = {}

        def one(v):
            try:
                return v, series_for(state, rto, dim, v)
            except Exception:
                return v, None

        for v, s in POOL.map(one, values):
            if not s:
                continue
            rows[v] = s
            for y in s:
                years[y] = True
        return {"dim": dim, "years": sorted(years),
                "series": [{"key": v, "values": rows[v], "total": sum(rows[v].values())}
                           for v in values if v in rows]}

    return cached(f"breakdown-{state}-{rto}-{dim}", build)


def snapshot(state, rto, year):
    def build():
        out = {}
        for k, ep in SNAPSHOT_ENDPOINTS.items():
            try:
                out[k] = snapshot_dim(state, rto, year, ep)
            except Exception as e:
                out[k] = []
        return {"year": year, "dims": out}

    return cached(f"snapshot-{state}-{rto}-{year}", build)


# ---------------------------------------------------------------- http
class Handler(BaseHTTPRequestHandler):
    server_version = "VahanDash/1.0"

    def log_message(self, fmt, *args):        # quieter console
        if "/api/" in (args[0] if args else ""):
            pass

    def _json(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    CTYPES = {
        ".html": "text/html; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".js": "application/javascript; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".svg": "image/svg+xml",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".woff2": "font/woff2",
        ".ico": "image/x-icon",
    }

    def _file(self, path, ctype=None):
        try:
            body = path.read_bytes()
        except (FileNotFoundError, IsADirectoryError):
            self._json({"error": "not found"}, 404)
            return
        self.send_response(200)
        self.send_header("Content-Type", ctype or self.CTYPES.get(path.suffix, "application/octet-stream"))
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(body)

    def _static(self, path):
        """Anything under site/ — the same files GitHub Pages serves."""
        rel = "index.html" if path in ("/", "") else path.lstrip("/")
        target = (STATIC / rel).resolve()
        if not str(target).startswith(str(STATIC)):
            return self._json({"error": "not found"}, 404)
        if target.is_dir():
            target = target / "index.html"
        self._file(target)

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        q = {k: v[0] for k, v in urllib.parse.parse_qs(parsed.query).items()}

        try:
            if path == "/api/ping":
                return self._json({"ok": True, "mode": "live", "year": int(YEAR)})

            if path == "/api/bootstrap":
                return self._json(bootstrap())
            if path == "/api/rtos":
                return self._json(rtos(q.get("state", "RJ")))
            if path == "/api/series":
                return self._json(series(q.get("state", "RJ"), q.get("rto", "0"),
                                         q.get("dim") or None, q.get("value") or None))
            if path == "/api/breakdown":
                return self._json(breakdown(q.get("state", "RJ"), q.get("rto", "0"),
                                            q.get("dim", "vehicleClasses")))
            if path == "/api/snapshot":
                return self._json(snapshot(q.get("state", "RJ"), q.get("rto", "0"),
                                           int(q.get("year", YEAR))))
            if path == "/api/compare":
                scopes = [s for s in q.get("scopes", "").split(",") if s]
                out = []
                for sc in scopes[:6]:
                    st, _, rt = sc.partition("|")
                    try:
                        d = series(st, rt or "0")
                        out.append({"scope": sc, "state": st, "rto": rt or "0",
                                    "years": d["years"], "total": d["total"]})
                    except Exception as e:
                        out.append({"scope": sc, "error": str(e)})
                return self._json(out)

            if path == "/api/refresh":
                n = 0
                for f in CACHE.glob("*.json"):
                    try:
                        f.unlink()
                        n += 1
                    except OSError:
                        pass
                return self._json({"ok": True, "cleared": n})

            return self._static(path)
        except BrokenPipeError:
            pass
        except Exception as e:                 # noqa: BLE001
            traceback.print_exc()
            self._json({"error": str(e)}, 500)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--open", action="store_true", help="open the dashboard in the default browser")
    args = ap.parse_args()

    srv = ThreadingHTTPServer((args.host, args.port), Handler)
    srv.daemon_threads = True
    url = f"http://{args.host}:{args.port}"
    print(f"VAHAN dashboard -> {url}")
    if args.open:
        import threading as _t
        import webbrowser
        _t.Timer(1.0, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
