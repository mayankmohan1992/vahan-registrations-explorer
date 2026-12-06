# Live mode (local proxy)

The published page runs on a baked snapshot. This directory is the other half: a stdlib HTTP
server that proxies `analytics.parivahan.gov.in` live, with a disk cache.

```bash
python server.py --open              # → http://127.0.0.1:8765
python server.py --port 9000         # elsewhere
```

Windows: double-click `start.bat`.

It serves two things from the same origin — which is why it needs no CORS:

- `../site/` — the same front end that GitHub Pages serves
- `/api/*` — the proxy

The page detects it with `GET /api/ping` and switches from baked data to live automatically.
The badge in the header reads **live** instead of **baked snapshot**.

## Endpoints

| Route | Returns |
|---|---|
| `GET /api/ping` | `{ok, mode, year}` — the mode switch |
| `GET /api/bootstrap` | states, dimension definitions + values, current year |
| `GET /api/rtos?state=RJ` | offices for a state (prepends `{code:"0"}` = all) |
| `GET /api/series?state=RJ&rto=14[&dim=…&value=…]` | `{years:{year:count}, total}` |
| `GET /api/breakdown?state=RJ&rto=14&dim=vehicleClasses` | `{dim, years, series[]}` |
| `GET /api/snapshot?state=RJ&rto=14&year=2015` | per-year distributions (kept for scripts; the UI derives its year card from breakdowns instead) |
| `GET /api/compare?scopes=RJ\|14,RJ\|59` | array of per-scope series |
| `GET /api/refresh` | clears the disk cache |

## Notes

- Binds to `127.0.0.1` only. Upstream blocks datacenter IPs and headless browsers, so run it from
  a normal connection.
- `cache/` is disposable and gitignored; 6 h TTL, stale-on-error.
- Every matrix costs one upstream request per value of the dimension (up to 76) at 8-wide. First
  load of a new dimension on a new scope takes a few seconds; afterwards it is instant.
- The whole upstream contract, including its quirks, is in [`../docs/API.md`](../docs/API.md).
