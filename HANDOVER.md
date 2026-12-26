# Vekhna | Teammate Handover

**Team:** Outliers (`outliers`)  
**Engine:** Vekhna (`agent-search/1`)  
**Last Updated:** 27 December 2026

---

## Current Status

| Metric | Latest Verified Value |
| --- | --- |
| Hosted Practice Score | **54 / 55** (`1=` tied first out of 216 entries) |
| Median Reply Tokens | **220 tokens** (lowest among all `54/55` engines) |
| Local Regression Tests | **97 / 97** passing (`node --test --test-concurrency=1`) |
| First-Open Evidence Checks | **43 / 43** passing (`node evidence-check.mjs`) |
| Local Public Snapshot | **94** documents (`.local/public.json`, gitignored) |
| Latest Pushed Commit | `feb19d4` on `origin/main` |

### Per-Blocker Summary (`54 / 55`)

| B1 | B2 | B3 | B4 | B5 | B6 | B7 | B9 | B10 |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| 15/15 | 9/9 | 2/2 | 1/1 | 6/6 | 1/1 | 8/8 | 3/4 | 9/9 |

Only **`B9-5`** (AWS Lambda cross-functional launch review) remains `missing_fact`—matching all other `54/55` leaders on the Flame leaderboard (`b9: 3/4`).

---

## Reproduce Locally

Requirements: Node.js `>= 22`, npm, Git Bash (Windows), and Microsoft Edge (or Chrome with `BROWSER_CHANNEL=chrome`).

```bash
npm ci --ignore-scripts
node setup.mjs
node --test --test-concurrency=1
node rehearse.mjs
MODE=check PORT=18787 SEARCH_INDEX=demo.json ENGINE_CMD="node server.mjs" QUERY="Freight cutoff" bash .local/run-benchmark.sh
node build-index.mjs
node evidence-check.mjs
```

- Use `node build-index.mjs --reuse` to retry downloads using saved artifacts.
- Use `node build-index.mjs --extend --reuse` to add new catalog URLs without dropping existing processed snapshots.
- Never share or commit `.local/` (contains snapshots, trace logs, and private runner outputs).

---

## Code Map

| File | Responsibility |
| --- | --- |
| `server.mjs` / `http.mjs` | HTTP contract enforcement (`agent-search/1`), timeouts, 64/256 KiB reply caps |
| `engine.mjs` | Orchestration, caching, live site search, role expansion, JS browser rendering |
| `extract.mjs` | HTML/PDF parsing, prompt-injection removal, trust tiers, role-based ranking |
| `focus.mjs` | Compact slice cutting, table rows + headers, legal holdings, multi-hop passages |
| `temporal.mjs` | Effective-date windows, amendments, suspensions, future changes & freshness |
| `network.mjs` | Safe HTTP client, SSRF blocking (`ipaddr.js`), origin-scoped cookie isolation |
| `public-search.mjs` | Opt-in Tavily adapter (disabled by default; gated to `PUBLIC_QUERIES`) |
| `build-index.mjs` / `catalog.json` | Curated public source manifest & snapshot builder (94 documents) |
| `evidence-check.mjs` | Offline first-open evidence verification (43 checks) |

---

## Running Hosted Practice / Final

Always pass `SEARCH_INDEX=.local/public.json` and `SEARCH_ENRICH=1`:

```bash
read -rp "Public participant name: " NAME
read -rsp "Private organizer contact email: " EMAIL && echo
MODE=practice NAME="$NAME" EMAIL="$EMAIL" TEAM_NAME="Outliers" \
  ENGINE_NAME="outliers" ENGINE_CMD="node server.mjs --port 8787" PORT=8787 \
  SEARCH_INDEX=.local/public.json SEARCH_ENRICH=1 TAVILY_ENABLED=false \
  bash run-benchmark.sh
unset EMAIL NAME
```

> **Windows PowerShell tip:** Set `$env:MODE`, `$env:RESUME`, `$env:PORT`, `$env:ENGINE_CMD`, `$env:SEARCH_INDEX='.local/public.json'`, `$env:SEARCH_ENRICH='1'`, and invoke Git Bash (`& 'C:\Program Files\Git\bin\bash.exe' run-benchmark.sh`).

---

## Remaining Submission Checklist

1. **Run `MODE=final` once** during the finals window using the verified settings above (save the private handle safely; only 1 non-void final allowed).
2. **Make GitHub repository public** (`Ankit-raj-11/vekhna` is currently private).
3. **Record demo video (`<= 3 min`)** using the script in [vekhna-demo-and-write-up.md](vekhna-demo-and-write-up.md).
4. **Update attribution & Produck build-trace status** before final hand-in if you pair the plugin and run `produck check`.
5. **Never commit** `.local/`, `run-benchmark.sh` (untracked), `RESUME` handles, private run URLs, emails, cookies, or raw `.sites.hack.produck.dev` tokens.
