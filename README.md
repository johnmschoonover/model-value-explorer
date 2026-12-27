# Model Value Explorer

Compare LLM providers by **price** and **capability**. Capability is the Artificial Analysis
Intelligence Index; price is tracked per provider (Nous Portal and OpenRouter). The web app is a
fully static build — all data is fetched and joined ahead of time by `scripts/refresh.py` and
committed as JSON. **The page never calls the network.**

```
data/                     baked at refresh time, read by the app (app/ is owned by MVE-02)
  models.json             joined array, one record per canonical model id
  manifest.json           cache age + counts, so the UI can say "updated 2h ago"
  sources/                one cached file per upstream, each with its own TTL
scripts/refresh.py        the whole pipeline (Python standard library only)
tests/                    unittest suite + saved AA page fixtures (no network)
```

## Quick start

```bash
python3 scripts/refresh.py --force          # refetch everything, rewrite data/
python3 -m unittest discover -s tests -v    # 42 tests, no network
```

No installs: the pipeline and its tests are standard library only (see `requirements.txt`).
Python 3.11+ (`X | None` annotations).

## Refreshing data

```bash
python3 scripts/refresh.py                        # refresh only sources past their TTL
python3 scripts/refresh.py --force                # refetch all three
python3 scripts/refresh.py --source aa_index      # consider one source (TTL still honoured)
python3 scripts/refresh.py --source aa_index --force   # refetch only that source
python3 scripts/refresh.py --summary              # just the per-source result table
python3 scripts/refresh.py --force --json         # machine-readable summary on stdout
```

`--data-dir <dir>` redirects all writes (used by tests). Exit codes: `0` success (a failing
source falls back to its committed snapshot), `1` no source has usable data, `2` bad usage.
Whatever happens to the fetches, `data/models.json` and `data/manifest.json` are re-joined from
the source files on disk, so the app never sees a half-written pipeline.

| Source | Contents | TTL |
| --- | --- | --- |
| `data/sources/nous_pricing.json` | Nous Portal model catalog prices | 24 h |
| `data/sources/openrouter_pricing.json` | OpenRouter catalog prices, context, modalities | 24 h |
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
3. **Artificial Analysis Intelligence Index** — `https://artificialanalysis.ai/sitemap.xml`
   gives the model slugs; each model page is fetched (8 concurrent workers, 45 s timeout) and its
   embedded release entry is read for `intelligenceIndex`.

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
  is not alphanumeric) and comparing against the part after `/` in the model id. Four slugs need
  an explicit table (`AA_SLUG_MODEL_OVERRIDES` in `scripts/refresh.py`):
  `mistral-5-0-flash → mistralai/mistral-5-flash`, `amazon-ergo → amazon/ergo-1.0`,
  `reflection-beam → reflection/beam-1.0-501b-a23b`, `tencent-hy4 → tencent/hy4`.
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

- **Units: every numeric price is USD per 1,000,000 tokens** (float). Both upstreams publish
  USD-per-token decimal strings; the pipeline multiplies by 1e6 so the app can compute
  `tokens / 1e6 * price` directly. `manifest.json["pricing_unit"]` repeats the declaration.
- **Absent ≠ zero.** `input_cache_read` / `input_cache_write` are omitted from a provider's
  object when that provider does not publish the field (e.g. Nous `openai/gpt-5.5-pro` has no
  cache-read price). Treat a missing key as "no cache discount — fall back to the input price".
  A provider with no row for the model at all is `null`, and a model missing from one provider
  simply has `null` there.
- `context_window` and `modalities` come from OpenRouter (Nous publishes neither); `null` when the
  model is not listed there.
- `aa_index` is `null` unless AA publishes a numeric index for the model (see the mapping rules
  above). Expect most models to be unscored: on 2026-12-27 only 40 of the 156 catalogued models
  that had an AA page carried a number (511 of 551 records are `null`).

`data/manifest.json`:

```json
{
  "generated_at": "2026-12-27T19:15:04+00:00",
  "pricing_unit": "usd_per_million_tokens",
  "model_count": 551,
  "sources": {
    "nous_pricing":       {"fetched_at": "...", "expires_at": "...", "count": 438,
                           "ttl_hours": 24.0, "status": "fresh"},
    "openrouter_pricing": {"fetched_at": "...", "expires_at": "...", "count": 496,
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
python3 -m unittest discover -s tests -v
```

Covered: TTL skip decisions (fresh, expired, `expires_at` vs `fetched_at`, corrupt metadata),
on-disk cache file round-trip and force behaviour, AA page parsing against saved fixtures
(escaped-quote payloads, effort-variant maximum, `null` index, unrelated slugs on the same page),
slug → model id normalisation including all four overrides and the `muse-wonder-full` skip,
absent-vs-zero cache prices, per-token → per-million conversion, single-provider models, and an
offline end-to-end `main()` run (files written, second run skips everything, `--source` refreshes
only what it names).
