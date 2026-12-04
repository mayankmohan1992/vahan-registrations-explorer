#!/usr/bin/env python3
"""
Jaipur RTO registered-vehicle counts, straight from the official Parivahan
Analytics JSON API (no PDFs, no scraping of rendered charts).

Source: https://analytics.parivahan.gov.in/analytics/publicdashboard/vahan
  GET /analytics/json_rtos?stateCode=RJ                       -> RTO code table
  GET /analytics/publicdashboard/vahan/registration/dashboardcount   -> cumulative total
  GET /analytics/publicdashboard/vahandashboard/durationWiseRegistrationTable -> per-year
  GET /analytics/publicdashboard/vahandashboard/classdistribution   -> per vehicle class

Usage:
  python jaipur_rto_vehicles.py                 # all Jaipur offices + yearly + class breakdown
  python jaipur_rto_vehicles.py --rto 14        # single office (RJ-14 Jaipur First)
  python jaipur_rto_vehicles.py --csv out/      # also write CSVs
"""
import argparse
import csv
import json
import os
import sys
import time
import urllib.parse
import urllib.request

BASE = "https://analytics.parivahan.gov.in/analytics"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")

# timePeriod: 0 = calendar year, 1 = financial year, 2 = "as on date" (cumulative)
DEFAULT_PARAMS = {
    "timePeriod": "2",
    "fitnessCheck": "0",
    "vehicleType": "",
    "archiveTypeAC": "ACTIVE_COMPLIANT",
    "archiveTypeANC": "ACTIVE_NON_COMPLIANT",
    "archiveTypePA": "",
    "archiveTypeTA": "",
    "archiveTypeNA": "",
    "vehicleClasses": "",
    "vehicleMakers": "",
    "vehicleSubCategories": "",
    "vehicleEmissions": "",
    "vehicleFuels": "",
    "vehicleCategoryGroup": "",
    "evType": "",
    "vehicleStatus": "",
    "vehicleOwnerType": "",
}


class ApiError(RuntimeError):
    pass


def get_json(path, params, tries=3, pause=2.0):
    url = f"{BASE}/{path}?{urllib.parse.urlencode(params)}"
    last = None
    for attempt in range(1, tries + 1):
        try:
            req = urllib.request.Request(url, headers={
                "User-Agent": UA,
                "Accept": "application/json, text/plain, */*",
                "Referer": f"{BASE}/publicdashboard/vahan",
            })
            with urllib.request.urlopen(req, timeout=90) as r:
                body = r.read().decode("utf-8", "replace")
            if not body.strip():
                raise ApiError("empty body")
            return json.loads(body)
        except Exception as e:  # noqa: BLE001 - retry any transport/parse failure
            last = e
            if attempt < tries:
                time.sleep(pause * attempt)
    raise ApiError(f"{path} failed after {tries} tries: {last}")


def num(v):
    """'17,28,157' -> 1728157 ; already-int passthrough."""
    if isinstance(v, int):
        return v
    return int(str(v).replace(",", "").strip())


def rtos_for_state(state):
    rows = get_json("json_rtos", {"stateCode": state})
    return [{"rto_code": str(r.get("rtoCode")), "name": r.get("rtoName", "")} for r in rows]


def jaipur_offices(state="RJ"):
    """RTOs whose name mentions JAIPUR (fitness centres excluded)."""
    out = []
    for r in rtos_for_state(state):
        name = r["name"].upper()
        if "JAIPUR" in name and "FITNESS" not in name:
            out.append(r)
    return sorted(out, key=lambda r: int(r["rto_code"]))


YEAR = time.strftime("%Y")  # toYear/fromYear must be non-empty (API 400s on blank), ignored when timePeriod=2


def cumulative(state, rto_code):
    p = dict(DEFAULT_PARAMS)
    p.update({"stateCode": state, "rtoCode": rto_code,
              "toYear": YEAR, "fromYear": YEAR, "viewModes": "registration"})
    d = get_json("publicdashboard/vahan/registration/dashboardcount", p)
    return num(d["totalTransactions"])


def yearly(state, rto_code, calendar_type="1"):
    p = dict(DEFAULT_PARAMS)
    p.update({"stateCode": state, "rtoCode": rto_code,
              "toYear": YEAR, "fromYear": YEAR, "calendarType": calendar_type})
    rows = get_json("publicdashboard/vahandashboard/durationWiseRegistrationTable", p)
    return [{"year": int(r["year"]), "count": int(r["registeredVehicleCount"] or 0)}
            for r in rows if (r.get("registeredVehicleCount") or 0) > 0]


def by_class(state, rto_code):
    p = dict(DEFAULT_PARAMS)
    p.update({"stateCode": state, "rtoCode": rto_code, "toYear": YEAR, "fromYear": YEAR})
    d = get_json("publicdashboard/vahandashboard/classdistribution", p)
    pairs = list(zip(d.get("labels") or [], d.get("data") or []))
    return sorted(({"vehicle_class": k, "count": int(v)} for k, v in pairs if isinstance(v, int)),
                  key=lambda x: -x["count"])


def fmt(n):
    return f"{n:,}"


def main():
    ap = argparse.ArgumentParser(description="Jaipur RTO registered vehicles via Parivahan API")
    ap.add_argument("--state", default="RJ")
    ap.add_argument("--rto", help="single RTO code, e.g. 14 (Jaipur First RJ-14); 0 = whole state")
    ap.add_argument("--csv", help="directory to write CSVs into")
    ap.add_argument("--json", action="store_true", help="print the collected JSON to stdout")
    args = ap.parse_args()

    try:
        if args.rto == "0":
            offices = [{"rto_code": "0", "name": f"All RTOs in {args.state}"}]
        elif args.rto:
            offices = [r for r in rtos_for_state(args.state) if r["rto_code"] == str(args.rto)]
        else:
            offices = jaipur_offices(args.state)
    except ApiError as e:
        sys.exit(f"RTO lookup failed: {e}")
    if not offices:
        sys.exit(f"no RTO matched (state={args.state}, rto={args.rto})")

    result = {"source": "analytics.parivahan.gov.in (VAHAN)", "state": args.state,
              "fetched_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "offices": []}

    for off in offices:
        code = off["rto_code"]
        print(f"\n=== {off['name']}  (rtoCode={code})")
        try:
            total = cumulative(args.state, code)
            yrs = yearly(args.state, code, "1")
            cls = by_class(args.state, code)
        except ApiError as e:
            print(f"  ! {e}")
            continue
        s = sum(y["count"] for y in yrs)
        print(f"  cumulative registered vehicles : {fmt(total)}")
        print(f"  sum of yearly registrations    : {fmt(s)}  "
              f"({'matches' if s == total else 'MISMATCH'})")
        print(f"  last 5 years                   : "
              + ", ".join(f"{y['year']}:{fmt(y['count'])}" for y in yrs[:5]))
        print(f"  top classes                    : "
              + ", ".join(f"{c['vehicle_class']} {fmt(c['count'])}" for c in cls[:3]))
        result["offices"].append({"rto_code": code, "name": off["name"],
                                  "cumulative": total, "yearly_sum": s,
                                  "yearly": yrs, "by_class": cls})

    if len(result["offices"]) > 1:
        tot = sum(o["cumulative"] for o in result["offices"])
        print(f"\nJaipur (all offices above) total: {fmt(tot)}")
        result["jaipur_total"] = tot

    if args.csv:
        os.makedirs(args.csv, exist_ok=True)
        with open(os.path.join(args.csv, "jaipur_rto_yearly.csv"), "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["rto_code", "rto_name", "year", "registrations"])
            for o in result["offices"]:
                for y in o["yearly"]:
                    w.writerow([o["rto_code"], o["name"], y["year"], y["count"]])
        with open(os.path.join(args.csv, "jaipur_rto_by_class.csv"), "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["rto_code", "rto_name", "vehicle_class", "registered"])
            for o in result["offices"]:
                for c in o["by_class"]:
                    w.writerow([o["rto_code"], o["name"], c["vehicle_class"], c["count"]])
        with open(os.path.join(args.csv, "jaipur_rto_summary.json"), "w", encoding="utf-8") as f:
            json.dump(result, f, indent=1)
        print(f"\nCSV/JSON written to {os.path.abspath(args.csv)}")

    if args.json:
        print(json.dumps(result, indent=1))

    return result


if __name__ == "__main__":
    main()
