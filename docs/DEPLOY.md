# Deploying and refreshing the published page

Live at <https://mayankmohan1992.github.io/vahan-registrations-explorer/>.

---

## How publishing works

```
push to main
    └── .github/workflows/pages.yml
            └── uploads site/ as a Pages artifact
                    └── https://mayankmohan1992.github.io/vahan-registrations-explorer/
```

Nothing is built in CI. `site/` is already a finished static app and `site/data/` is committed, so
the artifact is the directory as it sits in git. That is deliberate: the numbers must be
reproducible from a commit, and a CI job that pulls from the government API would (a) need a
residential IP, (b) produce a page nobody could diff, and (c) fail silently when upstream 403s a
datacenter range.

---

## Refresh the data

The published page is a snapshot and says so. To move it forward:

```bash
cd ~/Projects/vahan-registrations-explorer

python3 scripts/bake_site.py          # ~30 s; skips matrices already on disk
python3 scripts/bake_site.py --force  # re-pull everything, including matrices

git add site/data
git commit -m "data: refresh snapshot $(date -u +%Y-%m-%d)"
git push                              # Pages redeploys in ~40 s
```

Verify before committing — the bake prints one line per matrix and the scopes' integrity
(`integrity: 179/179 scopes match`). If that count drops, a scope was dropped by a 429 that
survived three retries; re-run the bake (it is idempotent) before committing.

---

## Change the front end

```bash
cd site && python3 -m http.server 8811     # open http://127.0.0.1:8811
```

That is the same environment Pages gives you — no API, no proxy, `api/ping` 404s, the page must
fall back to `data/`. If your change only works with `dashboard/server.py` running, it will break
the published page.

Then commit `site/` and push.

---

## First-time setup (already done)

Settings → Pages → Source: **GitHub Actions**. The workflow handles the rest.

---

## Rollback

Data and code are both in git, so a bad snapshot is a revert:

```bash
git revert <sha> && git push
```

Pages redeploys from the reverted tree in under a minute. There is no server, no cache and no
state to clean up.

---

## Things that will break it

| Change | Effect |
|---|---|
| Making the page call `api/…` unconditionally | blank cards on Pages — `api/ping` does not exist there |
| Committing `site/` without `site/data/` | every card reads "not in this build" |
| Adding a scope to the picker without baking it into `deep` | the office has a trend but no composition, with the ◆ marker absent |
| Absolute paths (`/data/…`) | breaks under the `/vahan-registrations-explorer/` sub-path |
| A dependency or a build step | violates the repo's one hard constraint; Pages would need Node |
