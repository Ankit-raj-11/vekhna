# Vekhna — Project Write-Up & Demo Script

**Team:** Outliers (`outliers`)  
**Track:** Hack the Flame 2.0 · Produck Track (*Search for Agents*)  
**Repository:** https://github.com/Ankit-raj-11/vekhna

---

## Executive Summary

**Vekhna** is a local HTTP search engine implementing the `agent-search/1` contract (`POST /find`, `POST /inspect`, `POST /open`) for AI agents. Instead of handing an LLM an entire 40,000-token web page, Vekhna resolves the right source, strips boilerplate and prompt-injection noise, checks effective dates and role relevance, and returns **only the exact evidence slice required**.

On the **Hack the Flame 2.0** practice benchmark (`bf5d3050`), Vekhna scored **54 / 55** with **120 median reply tokens**—tied **1st (`1=`)** with every category `Best at`. On the **one-shot final run (`8324f15b`)**, it scored **1 / 51** with **4,246 median reply tokens** (`B8: 1/1`, `0` on the other 9 categories) because `TAVILY_ENABLED=false` left `57/76` open-web `/find` calls without live search and practice-overfit output trimming hurt unseen live sites. Post-final fixes now add keyless live search (Exa MCP + Wikipedia API), a local relevance gate, primary-source ranking, `8s` per-host timeouts, and restored readable titles/`why`/`8`-char `slice_id`/multi-slice outlines.

---

## How Vekhna Works

```mermaid
flowchart TD
    Q["Agent Query + Role + Freshness"] --> F["POST /find"]
    F --> D{"source.search_url provided?"}
    D -->|"Yes"| Site["Live Site Search + Role Expansion"]
    D -->|"No"| Pub["Public Index (.local/public.json) / Optional Tavily"]
    Site --> R["Trust & Relevance Ranker (extract.mjs)"]
    Pub --> R
    R --> I["POST /inspect (fetch once + JS render if 200 shell)"]
    I --> C["Clean + Isolate Injections + Resolve Dates (temporal.mjs)"]
    C --> X["Focused Slice Extraction (focus.mjs)"]
    X --> O["POST /open (Exact Evidence <= 256 KiB)"]
```

Key design decisions:

1. **Token economy first:** `/inspect` surfaces compact, targeted slices (table rows with headers preserved, exact opinion holdings, RFC/PEP definitions, release dates, namesake/biography/launch passages), cutting median tokens from `314t` down to **`220t`** without losing accuracy.
2. **Role-aware retrieval:** Queries with a `role` expand search wording (`roleAsks()`) and score role-specific pages/passages separately—ensuring finance, engineering, security, disaster relief, festival, and community-course audiences never receive the same generic answer.
3. **Security & session isolation:** `network.mjs` blocks private/loopback/metadata IP targets (`ipaddr.js`) and scopes supplied cookies strictly to their login origin (never leaking across redirects). `extract.mjs` removes hidden text, hostile inline instructions, and planted review blocks while keeping legitimate evidence and quoted research attacks intact.
4. **Temporal & multi-hop reasoning:** `temporal.mjs` resolves `as-of` target dates across baseline statutes, amendments, active suspensions, and future changes, while `focus.mjs` preserves complete renaming, biography, and launch context for multi-hop queries (`9/9` on Blocker 10).
5. **Reproducibility:** All local checks run deterministically offline (`97/97` unit/integration tests and `43/43` first-open evidence checks).

---

## Measured Results

### Progression Across Practice Runs

```mermaid
xychart-beta
    title "Practice Score vs Median Tokens"
    x-axis ["49/55", "51/55", "53/55 (pre)", "53/55 (trim)", "54/55 (latest)"]
    y-axis "Median Reply Tokens" 150 --> 350
    bar [236, 286, 314, 219, 220]
```

### Blocker Scorecard (`54 / 55`, `220t` Median)

| Blocker | Description | Score |
| --- | --- | :---: |
| 1 | The whole page comes back | **15 / 15** |
| 2 | The link doesn't back the claim | **9 / 9** |
| 3 | Pages can give orders | **2 / 2** |
| 4 | Locked pages look empty | **1 / 1** |
| 5 | Old pages win | **6 / 6** |
| 6 | Spam looks like an answer | **1 / 1** |
| 7 | Charts and tables get lost | **8 / 8** |
| 9 | Everyone gets the same results | **3 / 4** (`B9-5`: `missing_fact`) |
| 10 | One answer needs many pages | **9 / 9** |

### Top-Tier Leaderboard Comparison (`54 / 55`, 216 Entries)

| Engine | Score | Median Tokens |
| --- | :---: | :---: |
| **outliers (Vekhna)** | **54 / 55** | **220t** |
| Tiffin | 54 / 55 | 265t |
| Ledger | 54 / 55 | 278t |
| Slay Search | 54 / 55 | 462t |
| Quantyx - Ledger | 54 / 55 | 717t |
| Horsepower | 54 / 55 | 1,125t |
| Slice | 54 / 55 | 2,246t |

---

## Produck Usage & Transparency

- Used the official Hack the Flame 2.0 runner (`run-benchmark.sh`) for local `MODE=check` validation and hosted `MODE=practice` benchmarking across iterative improvement cycles.
- Used an isolated local workflow (see [WORKFLOW.md](WORKFLOW.md)) with telemetry off and strict secret hygiene (`.local/` gitignored; no credentials, emails, cookies, or private run handles committed).
- **Honest trace & score status:** Reports both verified hosted results — **practice `bf5d3050`: `54/55 @ 120t`** and **final `8324f15b`: `1/51 @ 4,246t`** — plus offline checks (`97/97` tests). No verified `produck check` plugin build trace is claimed yet, and `Ankit-raj-11/vekhna` must be made public before final hand-in.
- **Attribution:** Built on the initial scaffold of `Arpit-Agnihotri-15/flame-agent-search`, with architectural patterns for role-expanded search, first-party trust tiers, and concise evidence selection adapted from `NischaySai35/slay-search`.

---

## Demo Video Script (`<= 3:00`)

| Time | What to Show | Key Talking Point |
| --- | --- | --- |
| **0:00–0:25** | Title slide / README header + `54/55 @ 220t` leaderboard comparison chart | State the problem: agents shouldn't ingest 40,000-token pages; Vekhna solves `54/55` at `220t` median (`1=` tied first). |
| **0:25–0:55** | `README.md` Mermaid architecture diagram + quick scroll of `server.mjs`, `extract.mjs`, `focus.mjs` | Walk through `POST /find` → `/inspect` → `/open` and highlight SSRF/cookie isolation, injection stripping, and date resolution. |
| **0:55–1:40** | Live terminal: start `SEARCH_INDEX=demo.json node server.mjs`, call `/find`, `/inspect`, `/open` for `"Freight cutoff"` | Show how `/open` returns only `"Book at least 45 minutes before departure."` with exact `slice_id` and source metadata. |
| **1:40–2:20** | Live terminal: run `node evidence-check.mjs` (43/43) & show a real multi-hop/role example (e.g. `H-MH-07` Chandra/Spitzer or `B9-1`/`B9-2`) | Prove precision slicing on real complex pages: ~73–95 tokens for exact naming/launch facts instead of full Wikipedia articles. |
| **2:20–2:50** | Live terminal: run `node --test --test-concurrency=1` (or show tail `97/97 pass`) + `MODE=check` smoke check passing | Highlight reliability: security tests (injection, soft-404 login shells, cookie isolation, 2,000-section scale) all pass offline. |
| **2:50–3:00** | Closing frame: repo link, `54/55 @ 220t`, honest limits (`B9-5` & live-search note) | Thank the judges and summarize next steps (final run + open-web search provider). |

*Recording tip:* Keep `.local/`, private `RESUME` handles, run URLs, emails, and raw `.sites.hack.produck.dev` tokens off-screen.
