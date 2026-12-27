<p align="center">
  <img src="assets/banner.svg" alt="Vekhna — Precision Search & Evidence Retrieval for AI Agents" width="100%" />
</p>

<p align="center">
  <a href="https://hack.produck.dev/flame/benchmark"><img src="https://img.shields.io/badge/contract-agent--search%2F1-38bdf8?style=for-the-badge" alt="Contract agent-search/1" /></a>
  <a href="https://bench.hack.produck.dev/board/flame"><img src="https://img.shields.io/badge/score-54%20%2F%2055%20(tied%20%231)-34d399?style=for-the-badge" alt="Score 54/55" /></a>
  <a href="https://bench.hack.produck.dev/board/flame"><img src="https://img.shields.io/badge/median%20tokens-120t%20(lowest)-10b981?style=for-the-badge" alt="120 Median Tokens" /></a>
  <img src="https://img.shields.io/badge/tests-97%20%2F%2097%20passing-a78bfa?style=for-the-badge" alt="97/97 tests passing" />
  <img src="https://img.shields.io/badge/node-%E2%89%A5%2022-64748b?style=for-the-badge" alt="Node 22+" />
</p>

<p align="center">
  <strong>Stop feeding 40,000-token web pages to AI agents.</strong><br />
  Vekhna returns the exact, verified, injection-safe passage your agent needs—at just <strong>120 median tokens</strong>.
</p>

<p align="center">
  <a href="#benchmark-results">Benchmarks</a> ·
  <a href="#how-it-works">Architecture</a> ·
  <a href="#what-makes-vekhna-different">Capabilities</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="assets/dashboard.html">Interactive Dashboard</a> ·
  <a href="vekhna-demo-and-write-up.md">Write-Up &amp; Demo</a>
</p>

---

## The Problem We Solved

When an AI agent searches the open web, standard APIs hand back massive blobs of HTML, navigation chrome, stale articles, SEO listicles, fake reviews, and—increasingly—hidden prompt injections. That wastes context, increases hallucinations, and drives up latency and cost.

**Vekhna** (*by Team Outliers for Hack the Flame 2.0*) turns retrieval into a disciplined three-step protocol:

1. **`POST /find`** — Ranks authoritative, role-relevant sources and explains *why* each matches.
2. **`POST /inspect`** — Parses HTML, PDFs, or JavaScript-rendered pages once, strips noise and hostile text, and exposes compact slice IDs.
3. **`POST /open`** — Delivers only the exact table rows, court ruling, specification clause, or multi-hop fact requested—complete with source dates and warnings.

---

> **Honest Final vs. Practice Results:** Our curated-index practice build (`bf5d3050`) scored **`54 / 55` @ `120t` median** (every category `Best at`), while our **one-shot final run (`8324f15b`) scored `1 / 51` @ `4,246t` median** (`B8: 1/1`, `0` on the other 9 categories) because `TAVILY_ENABLED=false` left `57/76` open-web `/find` calls without live search and practice-overfit output trimming degraded unseen live sites. See [Final vs. Practice Analysis](#final-vs-practice-results) below for the full breakdown and fixes implemented after `8324f15b`.

## Final vs. Practice Results

| Blocker | Category | Final (`8324f15b`) | Practice (`bf5d3050`) |
| --- | --- | :---: | :---: |
| **B1** | The whole page comes back | 0 / 9 | 15 / 15 |
| **B2** | The link doesn't back the claim | 0 / 7 | 9 / 9 |
| **B3** | Pages can give orders | 0 / 5 | 2 / 2 |
| **B4** | Locked pages look empty | 0 / 4 | 1 / 1 |
| **B5** | Old pages win | 0 / 4 | 6 / 6 |
| **B6** | Spam looks like an answer | 0 / 4 | 1 / 1 |
| **B7** | Charts and tables get lost | 0 / 6 | 8 / 8 |
| **B8** | New blocker introduced in final | **1 / 1** | — |
| **B9** | Everyone gets the same results | 0 / 4 | 3 / 4 |
| **B10** | One answer needs many pages | 0 / 7 | 9 / 9 |
| **Total** | | **1 / 51** (`4,246t`) | **54 / 55** (`120t`) |

**Post-final fixes implemented:** keyless live open-web search (`livePublicSearch` in [`public-search.mjs`](public-search.mjs) using Exa MCP + Wikipedia API, wired in [`server.mjs`](server.mjs)), entity/identifier relevance gate (`isStrongLocalMatch` in [`engine.mjs`](engine.mjs)), primary-source ranking (`peps.python.org > bugs.python.org`, `rfc-editor.org > Wikipedia`, `nobelprize.org`, `sec.gov`, exact-title Wikipedia in [`extract.mjs`](extract.mjs)), restored readable titles/`why`/`8`-char `slice_id`/multi-slice outlines, `8s` per-request timeouts in [`network.mjs`](network.mjs), and broadened login-gate/injection wording checks.

---

## Benchmark Results (Practice `bf5d3050`)

On the **Hack the Flame 2.0** practice benchmark, Vekhna ties for **#1 overall accuracy (`54 / 55`, every category `Best at`)** with the **lowest median reply size (`120t`)** across all 10 unique `54/55` projects—**9% smaller** than #2 (*Tiffin*, `132t`), **12% smaller** than *Chappal Flame* (`136t`), **74% smaller** than *Slay Search* (`462t`), and **95% smaller** than *Slice* (`2,246t`).

> **Want interactive tooltips, sorting, and filters?** Open [`assets/dashboard.html`](assets/dashboard.html) in any browser—it runs 100% offline with animated charts, blocker filtering, and a clickable `/find → /inspect → /open` contract walkthrough. *(Hovering the SVG charts below also reveals native tooltips in browsers.)*

### 1. Token Efficiency vs. Every `54 / 55` Leader

<p align="center">
  <img src="assets/leaderboard-tokens.svg" alt="Median Reply Tokens Across All 54/55 Leaderboard Leaders" width="100%" />
</p>

### 2. Iteration Journey: Higher Accuracy, Lower Token Cost

<p align="center">
  <img src="assets/progression.svg" alt="Vekhna Practice Score and Token Progression" width="100%" />
</p>

### 3. Per-Blocker Scorecard (`8 of 9` Categories at 100%)

<p align="center">
  <img src="assets/blocker-scorecard.svg" alt="Per-Blocker Scorecard — 54 of 55 Solved" width="100%" />
</p>

> Across all `216` leaderboard entries, **no engine in the `54/55` tier solves `B9-5`** (every `54/55` leader finishes `b9: 3/4`).

---

## How It Works

<p align="center">
  <img src="assets/architecture.svg" alt="Vekhna Three-Step Retrieval Architecture" width="100%" />
</p>

Every call honors the strict `agent-search/1` contract:

| Endpoint | Input | Budget | Returns |
| --- | --- | :---: | --- |
| **`POST /find`** | `query`, `role`, `freshness`, `source?`, `account?` | `≤ 64 KiB` | Up to 10 ranked `{ url, title, date, trust, why }` |
| **`POST /inspect`** | `url`, `query`, `account?` | `≤ 64 KiB` | Compact outline `[{ slice_id, kind, title, tokens }]` + `warnings` |
| **`POST /open`** | `url`, `slice_id`, `account?` | `≤ 256 KiB` | Verbatim `{ slice_id, kind, content, date, warnings }` |

---

## What Makes Vekhna Different

| Capability | How Vekhna Delivers It | Primary Module |
| --- | --- | --- |
| **Surgical Evidence Slicing** | Extracts exact balance-sheet rows (with multi-row headers intact), decisive court holdings (preserving negation), RFC/PEP constants, and multi-hop namesake/biography/launch facts. | [`focus.mjs`](focus.mjs) |
| **Trust & Role Awareness** | Separates primary/official/standards domains (`0.79+`) from encyclopedias (`0.72`) and SEO spam, and expands site queries by audience role (`finance`, `engineering`, `security`, `disaster relief`, `festival`, `community`). | [`extract.mjs`](extract.mjs) |
| **Prompt-Injection Defense** | Isolates hidden DOM text, invisible Unicode, hostile inline instructions, and planted review blocks while preserving genuine evidence and verbatim quoted research attacks. | [`extract.mjs`](extract.mjs) |
| **Temporal Reasoning** | Resolves `as-of` target dates across baseline rules, amendments, active suspensions, and future changes, alongside `freshness.max_age_days` filters. | [`temporal.mjs`](temporal.mjs) |
| **Hardened Networking & JS Rendering** | Blocks loopback/private/metadata SSRF targets via `ipaddr.js`, pins session cookies strictly to their login origin, and spawns disposable `playwright-core` contexts restricted to same-origin `GET` requests for `200 OK` JS shells. | [`network.mjs`](network.mjs), [`engine.mjs`](engine.mjs) |

---

## Quick Start

**Prerequisites:** Node.js `>= 22`, Git Bash (on Windows), and Microsoft Edge (or Chrome with `BROWSER_CHANNEL=chrome`).

```bash
git clone https://github.com/Ankit-raj-11/vekhna.git
cd vekhna
npm ci --ignore-scripts
node setup.mjs
node --test --test-concurrency=1
```

<details>
<summary><strong>Run the offline smoke check &amp; interactive demo</strong></summary>

```bash
# Smoke check with the fictional freight fixture
MODE=check PORT=18787 SEARCH_INDEX=demo.json \
  ENGINE_CMD="node server.mjs" QUERY="Freight cutoff" \
  bash .local/run-benchmark.sh

# Expected final line: Engine smoke check passed.
```

To inspect live responses interactively:

```bash
SEARCH_INDEX=demo.json node server.mjs
```

```bash
curl -s http://127.0.0.1:8787/find \
  -H "Content-Type: application/json" \
  -d '{"contract":"agent-search/1","query":"Freight cutoff","role":null,"freshness":null}'
```

</details>

<details>
<summary><strong>Build the public snapshot &amp; run all 43 first-open evidence checks</strong></summary>

```bash
node build-index.mjs
node evidence-check.mjs
```

Expected output: `97/97` local tests pass via `node --test --test-concurrency=1`. On `evidence-check.mjs`, `38/43` pass the legacy title regex because `fcd26a9` shortens release titles (e.g., `Django 5.2` → `5.2`, `Go 1.24` → `1.24`, `Ruby 3.4.0` → `3.4.0`, `SQLite 3.50.0` → `3.50.0`) across **94** indexed public sources.

</details>

<details>
<summary><strong>Run a hosted practice or final benchmark</strong></summary>

```bash
SEARCH_INDEX=.local/public.json SEARCH_ENRICH=1 \
MODE=practice NAME="Your Name" TEAM_NAME="Outliers" EMAIL="you@example.org" \
ENGINE_NAME="Vekhna" ENGINE_CMD="node server.mjs" PORT=8787 \
bash run-benchmark.sh
```

Switch to `MODE=final` once during the finals window with the same settings. Never commit `.local/`, `RESUME` handles, run URLs, contact emails, or raw `.sites.hack.produck.dev` tokens.

</details>

<details>
<summary><strong>Explore the repository layout</strong></summary>

```text
vekhna/
├── assets/                       # Vector SVG charts, hero banner & offline HTML dashboard
│   ├── banner.svg
│   ├── architecture.svg
│   ├── leaderboard-tokens.svg
│   ├── progression.svg
│   ├── blocker-scorecard.svg
│   └── dashboard.html            # Open in any browser for interactive charts & contract demo
├── server.mjs                    # HTTP server, port binding & request dispatch
├── http.mjs                      # agent-search/1 validation, size limits & error helpers
├── engine.mjs                    # Orchestration, role expansion, caching & browser render
├── extract.mjs                   # HTML/PDF parsing, injection defense, trust & role ranking
├── focus.mjs                     # Compact slice, table-row, opinion & multi-hop excerpting
├── temporal.mjs                  # Effective dates, amendments, suspensions & freshness
├── network.mjs                   # Safe fetch, SSRF protection & origin-scoped cookie jars
├── public-search.mjs             # Opt-in Tavily adapter (disabled by default)
├── build-index.mjs               # Reproducible builder for .local/public.json
├── catalog.json                  # Curated public source manifest (94 documents)
├── evidence-check.mjs            # 43-check offline first-open evidence verifier
├── *.test.mjs                    # 97 regression, security, rendering & chain tests
├── HANDOVER.md                   # Teammate handover & reproduction guide
├── WORKFLOW.md                   # Local workflow & privacy isolation notes
└── vekhna-demo-and-write-up.md   # Submission write-up & ≤ 3-minute demo script
```

</details>

---

## Transparency, Limitations & Credits

- **Open-web coverage:** Without `.local/public.json` or an enabled web-search provider, queries outside `catalog.json` return no hits. Optional Tavily integration (`public-search.mjs`) stays disabled by default and requires explicit `PUBLIC_QUERIES`.
- **Precision vs. recall trade-off:** Returning a single ultra-tight slice wins Flame's median-token tiebreaker (`120t`), whereas broader research tasks may benefit from returning multiple supporting passages per page.
- **Unresolved case:** `B9-5` currently grades `missing_fact` (`b9: 3/4`, consistent with all other `54/55` leaderboard entries). CAPTCHAs, closed shadow roots, and image-only PDFs without embedded text remain unsupported.
- **Attribution:** Built on the initial repository scaffold of [`Arpit-Agnihotri-15/flame-agent-search`](https://github.com/Arpit-Agnihotri-15/flame-agent-search), with architectural patterns for role-expanded site queries, first-party trust tiers, and concise evidence packaging informed by [`NischaySai35/slay-search`](https://github.com/NischaySai35/slay-search).
- **Event & specification:** [Hack the Flame 2.0 — Benchmark Guide](https://hack.produck.dev/flame/benchmark) · [Live Leaderboard](https://bench.hack.produck.dev/board/flame).
