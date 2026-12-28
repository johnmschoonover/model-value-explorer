# Model Value Explorer

A static web app for comparing LLM providers by **price** and **capability**. Capability is the
Artificial Analysis Intelligence Index; price is tracked per provider (Nous Portal, OpenRouter,
and Google AI Studio, with the pipeline built so another pricing source is one registry entry).
The app answers "which models can do my turns within my budget?" A log-scale chart of total
cost versus AA index carries two draggable limit lines — a budget cap and an index floor —
with the models that fit listed beside it, an export panel in four formats, a sortable table
of scored models, and a comparison strip for up to four pinned models.

The web app is a fully static build — all data is fetched and joined ahead of time by
`scripts/refresh.py` and committed as JSON, which Vite bundles into the build. **The page never
calls the network.**

```
app/                      the static web app (Vite + React + TypeScript)
  public/_headers         Cloudflare Pages cache rules, copied into dist/ at build time
  src/                    app code + vitest unit tests
data/                     baked at refresh time, read by the app (bundled at build)
  models.json             joined array, one record per canonical model id
  manifest.json           cache age + counts, so the UI can say "updated 2h ago"
  sources/                one cached file per upstream, each with its own TTL
scripts/refresh.py        the whole pipeline (Python standard library only)
tests/                    unittest suite + saved AA page fixtures (no network)
.github/workflows/        ci.yml (push/PR) + deploy-pages.yml (opt-in, gated on a secret)
```

## Run the app locally

Requires Node `^20.19.0 || >=22.12.0` (Vite 7) and the committed `data/*.json`.

```bash
cd app
npm ci          # install from the committed package-lock.json
npm run dev     # Vite dev server, http://localhost:5173
```

```bash
npm test        # vitest unit tests (jsdom) — no network
npm run build   # tsc --noEmit + vite build → app/dist (this is what you deploy)
npm run preview # serve the built app locally
```

The app imports `data/models.json` and `data/manifest.json` at build time, so after
`scripts/refresh.py` writes new data, restart `npm run dev` (or rebuild) to pick it up.

## Metrics

The formulas live in `app/src/lib/calc.ts` and `app/src/lib/pareto.ts`. Every price is USD per
1,000,000 tokens (see the data contract below); `inputTokens` / `outputTokens` are the per-turn
assumptions in the control bar.

### Turn cost (USD per turn)

```
cacheHit% × inputTokens/1e6 × cacheReadPrice
+ (1 − cacheHit%) × inputTokens/1e6 × inputPrice
+ outputTokens/1e6 × outputPrice
```

- `cacheReadPrice` falls back to the input price when the provider publishes no explicit
  cache-read price (e.g. Nous `openai/gpt-5.5-pro`) — absence means "no cache discount", never
  zero.
- Turn cost is `null` when the model has no usable price for the selected provider, and
  cost-driven views exclude it.

### Total cost

`total_cost = turn_cost × turns` — `null` when the turn cost is missing; a negative turn count
counts as 0. This is the number the chart's x-axis plots, the table's "Cost of N turns" column
shows, and the comparison strip reports, where N follows the turns field.

### In range

A model is in range when its total cost is at or below the budget and its AA index is at or
above the floor — the two limit lines on the chart (`lib/range.ts`). A hair of tolerance covers
floating-point rounding at the budget edge. Only scored models with a usable price and a
positive total enter the range calculation at all.

### Points per dollar

`points_per_dollar = aa_index / turn_cost` — `null` when either side is missing or the cost is
non-positive. Models without a published AA index have no points-per-dollar value.

### Pareto frontier

The frontier rule the app implements (`lib/pareto.ts`): *drop a point when another point costs
no more, scores no less, and is strictly better on at least one of the two*. Exact twins —
same cost and same score — are both kept. The cost compared is each model's total cost, and
only in-range models take part, so moving a limit line redraws the frontier.

## Exports

The "Use them" panel turns your job picks — main, fast, fallback, plus up to eight extra
models — into four output formats: an OpenCode config, a Hermes config, a LiteLLM config, and
a plain-text prompt for your coding agent. The app never asks for API keys: exports reference
the environment variable that holds each key, and the endpoint field asks for the *name* of
your key variable, warning you if what you type looks like a key. Your endpoint's base URL,
key variable name, and per-model endpoint names stay in the panel and never enter the copied
link, which carries the view state only.

## Refreshing data

```bash
python3 scripts/refresh.py                        # refresh only sources past their TTL
python3 scripts/refresh.py --force                # refetch every source
python3 scripts/refresh.py --source aa_index      # consider one source (TTL still honoured)
python3 scripts/refresh.py --source aa_index --force   # refetch only that source
python3 scripts/refresh.py --summary              # just the per-source result table
python3 scripts/refresh.py --force --json         # machine-readable summary on stdout
```

`--data-dir <dir>` redirects all writes (used by tests). Exit codes: `0` success (a failing
source falls back to its committed snapshot), `1` no source has usable data, `2` bad usage.
Whatever happens to the fetches, `data/models.json` and `data/manifest.json` are re-joined from
the source files on disk, so the app never sees a half-written pipeline.

The pipeline and its tests are standard library only (see `requirements.txt`); Python 3.11+
(`X | None` annotations).

| Source | Contents | TTL |
| --- | --- | --- |
| `data/sources/nous_pricing.json` | Nous Portal model catalog prices | 24 h |
| `data/sources/openrouter_pricing.json` | OpenRouter catalog prices, context, modalities | 24 h |
| `data/sources/google_pricing.json` | Google AI Studio (Gemini API) list prices | 24 h |
| `data/sources/aa_index.json` | Artificial Analysis Intelligence Index per model page | 168 h (7 d) |

Each cache file is `{"fetched_at", "expires_at", "count", "data"}`. A file is reused while
`now < expires_at`; `expires_at` is derived from `fetched_at + TTL` when missing, and unreadable
metadata counts as stale so a corrupt cache triggers a refetch instead of being trusted.

## Sources

1. **Nous Portal pricing** — read through the local `hermes_cli` package
   (`hermes_cli.models_pricing`), which resolves the endpoint and key from the local hermes auth
   store. On a machine without that package or those credentials the source is skipped and the
   committed snapshot stays in place.
2. **OpenRouter pricing** — `GET https://openrouter.ai/api/v1/models`, public, no auth.
3. **Google AI Studio (Gemini API) pricing** — `GET https://aistudio.google.com/docs/pricing.md`,
   the pricing docs served as raw markdown, public, no auth. Each model section's HTML price table
   is read for `Input price` / `Output price` / `Context caching price`; ids are namespaced under
   `google/` so a Gemini model also sold on OpenRouter merges into one record. Only models whose
   output is billed purely as text tokens are kept — sections with audio, video or image output,
   per-minute or per-image billing, or embeddings/music are dropped rather than mis-scaled, and
   cache-cell "storage price" clauses are stripped. A dated price ("$0.75 through Dec 31, 2026;
   $1.50 after") takes the amount in effect on the refresh date (UTC), and a price tiered by
   prompt length takes the base (<= 200k tokens) tier.
4. **Artificial Analysis Intelligence Index** — `https://artificialanalysis.ai/sitemap.xml`
   gives the model slugs; each model page is fetched (8 concurrent workers, 45 s timeout) and its
   embedded release entry is read for `intelligenceIndex`.

### Adding a pricing provider

A new provider is a registry edit, not a code rewrite. In `scripts/refresh.py`: add one
`SourceSpec(..., role="pricing")` to `SOURCES`, one fetcher to `FETCHERS`, and one normaliser to
`NORMALISERS`; the join, manifest, and summary all read the provider list from `PROVIDERS`
(derived from the specs). In the app (`app/src/lib/types.ts`) add the key to `ProviderKey` and
`SourceKey`, one entry each to `PROVIDER_LABELS`, `PROVIDERS`, and `PROVIDER_ACCESS` — the
per-provider export details: key variable, base URL, and the model id each tool expects — and
a colour token (`--<key>`) in the `:root` block of `app/src/styles.css`. The price selector,
the compare strip, the export panel, and the freshness banner all iterate `PROVIDERS` and need
no further change.

### Capability scoring rules

- A model page embeds one release entry per model. Each entry belonging to that page's model is
  read by brace-matching its own JSON object (never a fixed character window: pages can carry a
  kilobyte of `modelSpecs`/benchmarks between the slug and its score, and a window bleeds into the
  neighbouring model's entry). A page lists effort variants of the same model with different
  indices; the **numeric maximum** is taken (best effort).
- AA publishes `intelligenceIndex: null` for deprecated/superseded models. That is recorded as
  `null`, and `data/models.json` keeps `aa_index: null`. **Never invent a score.** Null means
  "unscored", not zero, and unscored models must be excluded from index-driven charts.
- AA slugs map onto provider model ids by normalising both sides (lowercase, drop everything that
  is not alphanumeric) and comparing against the part after `/` in the model id. Ten slugs need
  an explicit table (`AA_SLUG_MODEL_OVERRIDES` in `scripts/refresh.py`):
  `mistral-5-0-flash → mistralai/mistral-5-flash`, `amazon-ergo → amazon/ergo-1.0`,
  `reflection-beam → reflection/beam-1.0-501b-a23b`, `tencent-hy4 → tencent/hy4`,
  `tencent-hy4-flash → tencent/hy4-flash`, `mistral-5-0-nano → mistralai/mistral-5-nano`,
  `mistral-large-4 → mistralai/mistral-large-4-0`, `ernie-5-5-flash → baidu/ernie-5.5-flash-preview`,
  `muse-glimmer → meta/muse-glimmer-30b`, `deepseek-v4-1-flash → deepseek/deepseek-v4.1-flash-1214`.
- AA reuses an undated page for the newest dated build of a model. When the entry's name carries a
  build number that the matched id does not, the refresh prints a warning: update the table.
- `muse-wonder-full` is deliberately skipped: AA lists both it and `muse-wonder` while Nous
  Portal lists one `muse-wonder`, so choosing a score would be a guess.
- Only ids that exist in a pricing catalog become records. An AA page with no priced counterpart
  is dropped rather than invented into the dataset.

## Data contract (read this before rendering prices)

`data/models.json` — array sorted by `id`:

```json
{
  "id": "anthropic/claude-opus-5.6",
  "name": "Anthropic: Claude Opus 5.6",
  "provider_pricing": {
    "nous":       {"prompt": 5.0, "completion": 25.0, "input_cache_read": 0.5},
    "openrouter": {"prompt": 5.0, "completion": 25.0, "input_cache_read": 0.5,
                   "input_cache_write": 6.25}
  },
  "aa_index": 65.2,
  "context_window": 1000000,
  "modalities": ["text"]
}
```

- **Units: every numeric price is USD per 1,000,000 tokens** (float). Nous and OpenRouter publish
  USD-per-token decimal strings, which the pipeline multiplies by 1e6; Google publishes USD-per-1M
  figures directly, parsed as-is. Either way the app computes `tokens / 1e6 * price`.
  `manifest.json["pricing_unit"]` repeats the declaration.
- **Absent ≠ zero.** `input_cache_read` / `input_cache_write` are omitted from a provider's
  object when that provider does not publish the field (e.g. Nous `openai/gpt-5.5-pro` has no
  cache-read price). Treat a missing key as "no cache discount — fall back to the input price".
  A provider with no row for the model at all is `null`, and a model missing from one provider
  simply has `null` there.
- `context_window` and `modalities` come from OpenRouter (Nous publishes neither); `null` when the
  model is not listed there.
- `aa_index` is `null` unless AA publishes a numeric index for the model (see the mapping rules
  above). Expect most models to be unscored: on 2026-12-28, 508 of the 553 records carry
  `aa_index: null` and only 45 have a number.

`data/manifest.json`:

```json
{
  "generated_at": "2026-12-27T19:15:04+00:00",
  "pricing_unit": "usd_per_million_tokens",
  "model_count": 553,
  "sources": {
    "nous_pricing":       {"fetched_at": "...", "expires_at": "...", "count": 438,
                           "ttl_hours": 24.0, "status": "fresh"},
    "openrouter_pricing": {"fetched_at": "...", "expires_at": "...", "count": 496,
                           "ttl_hours": 24.0, "status": "fresh"},
    "google_pricing":     {"fetched_at": "...", "expires_at": "...", "count": 14,
                           "ttl_hours": 24.0, "status": "fresh"},
    "aa_index":           {"fetched_at": "...", "expires_at": "...", "count": 545,
                           "ttl_hours": 168.0, "status": "fresh", "with_numeric_index": 48}
  }
}
```

`status` is `fresh` | `stale` | `missing` (a source with no committed file — e.g. Nous on a
machine without credentials — is absent from the join and reported as `missing` with `count: 0`).
Cache age for the UI's "refreshes in 22h" text comes from `expires_at`.

## Credential handling

The Nous Portal catalog is the only authenticated source. Its API key is resolved inside
`hermes_cli` from the **local hermes auth store**; `scripts/refresh.py` never receives it from
the environment, never prints it (only the boolean "a key was found" is logged, plus the endpoint
host), and never writes it into `data/`. Nothing in this repository contains credentials or API
keys. The committed `data/sources/nous_pricing.json` snapshot holds public list prices for the
Portal catalog and no authentication material.

## Tests

```bash
python3 -m unittest discover -s tests -v    # 69 tests, no network
cd app && npm test                          # 198 vitest tests (jsdom), no network
cd app && npm run test:browser              # builds the app, then tests it in Chromium
```

The browser tests cover dragging, touch, the keyboard, sideways scrolling and Copy at phone, tablet
and desktop sizes. Run `npx playwright install --only-shell chromium` once first, or set
`PW_CHROMIUM` to a Chromium you already have. They are not part of CI or the pre-commit hooks.

Covered (pipeline): TTL skip decisions (fresh, expired, `expires_at` vs `fetched_at`, corrupt
metadata), on-disk cache file round-trip and force behaviour, AA page parsing against saved
fixtures (escaped-quote payloads, effort-variant maximum, `null` index, unrelated slugs on the
same page), Google pricing-markdown parsing against a saved fixture (dated promo prices,
multimodal-input labels, per-minute/per-image exclusions, shared-pricing sections, cache-cell
storage clauses), slug → model id normalisation including every override and the
`muse-wonder-full` skip, absent-vs-zero cache prices, per-token → per-million conversion,
single-provider models, and an offline end-to-end `main()` run across all four sources (files
written, second run skips everything, `--source` refreshes only what it names).

## Pre-commit hooks

Set up once per clone (needs Node, Python 3.11+ and `npm ci` already run in `app/`):

```bash
uv tool install pre-commit    # or: pipx install pre-commit
pre-commit install
```

Each commit then checks only what it touches: ruff lint and formatting, JSON/YAML syntax, merge
markers, oversized files, secrets (gitleaks), the pipeline unittest suite for `scripts/` and
`tests/`, and `tsc` plus vitest for `app/` and `data/`. Run everything with
`pre-commit run --all-files`.

## CI

`.github/workflows/ci.yml` runs on every push and pull request:

- **app** (Node 22) — `npm ci`, `npm test`, `npm run build`, all with `app/` as the working
  directory.
- **pipeline** (Python 3.12) — `python3 -m unittest discover -s tests -v`; the suite runs
  against saved fixtures and needs no network.

`.github/workflows/deploy-pages.yml` is separate and stays inert until a `CLOUDFLARE_API_TOKEN`
repository secret exists (see below).

## Deploying to Cloudflare Pages

The build is 100% static — connect the repo, or deploy the output directory with wrangler.

**Connect the repo (dashboard).** Workers & Pages → Create → Pages → connect to Git, pick
`johnmschoonover/model-value-explorer`:

| Setting | Value |
| --- | --- |
| Build command | `cd app && npm ci && npm run build` (runs from the repo root) |
| Build output directory | `app/dist` |
| Environment variables | none |

Every push to the production branch then builds and deploys automatically.

**wrangler CLI.** From the repo root:

```bash
cd app && npm ci && npm run build
npx wrangler pages deploy app/dist --project-name <your-project-name>
```

wrangler authenticates via `wrangler login` or the `CLOUDFLARE_API_TOKEN` environment variable —
set it in your shell or CI environment only. It must never be committed: `.gitignore` excludes
`.env*`, `.dev.vars`, `*.pem`, `*.key`, and the local auth store.

**GitHub Actions (opt-in).** `.github/workflows/deploy-pages.yml` builds `app/dist` and runs
`wrangler pages deploy` on pushes to `main`. It stays inert until you add a `CLOUDFLARE_API_TOKEN`
repository secret (Settings → Secrets and variables → Actions): without the secret every step is
skipped, and the token lives only as an Actions secret — never in the repo.

**Caching.** `app/public/_headers` is copied into `dist/` at build time; Pages applies it:
hashed `/assets/*` gets `public, max-age=31536000, immutable`, and `index.html` gets
`max-age=0, must-revalidate` so every deploy is picked up immediately.