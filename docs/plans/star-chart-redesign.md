# Star chart redesign: build plan

Status: draft for review, 2026-12-27. Cards: `docs/plans/star-chart-cards.md`. No app code has changed.
Reference: `.impeccable/mocks/star-chart-interactive.html` (layout, colour, behaviour).

## 1. What we are building

One page that answers "which models can do my turns within my budget?", then hands over a
config for the ones you pick.

- **Chart:** AA index against the total cost of N turns, on a log axis. Two draggable lines set
  the budget and the minimum AA index. Models outside the limits fade but stay clickable.
- **Pareto line:** drawn through in-range models only, and recalculated on every change.
- **Side panel, "Models in range":** the selected model, then every model that fits.
- **Side panel, "Use them":** a model for each job, and output for OpenCode, Hermes, LiteLLM or a
  coding-agent prompt. Unfilled parts show as blanks.
- **Below the chart:** the existing full table (search, sort, pin) and comparison strip, restyled.

Starting values: 1,000 turns, 30,000 input tokens, 80% cache, 2,000 output tokens, $40, AA 45.

**Not in scope:** the Python pipeline, new providers, accounts, calling any provider API.

## 2. Decisions

Recommended defaults. Change any before the phase that uses it.

| # | Question | Plan assumes | Phase |
|---|---|---|---|
| D1 | Keep the full table and comparison strip? | Yes, below the chart. The mock-up leaves them out, but they hold search, sorting, cache prices and four-way comparison | 4 |
| D2 | Keep overlay and per-provider chart modes? | No. Replaced by "Price from: Cheapest or one provider". 32 of the 39 models sold by several providers cost the same everywhere | 4 |
| D3 | Light theme? | Drop it. The star chart is one dark theme | 3 |
| D4 | More than three jobs? | Main, Fast and Fallback, plus "Add another" for extra models | 2, 5 |
| D5 | Which provider wins a price tie? | The first in `PROVIDERS` order (Nous, OpenRouter, Google) | 1 |
| D6 | Commit `PRODUCT.md`? | Yes, with its updates. It is currently untracked | 6 |

## 3. Rules that must hold

1. No runtime network. The mock-up loads Google Fonts; the app must bundle its fonts.
2. Absent is never zero, and no score is invented (`PRODUCT.md`, principle 2).
3. Adding a provider stays a registry edit (`types.ts`), including its export details.
4. The page never asks for or stores an API key.
5. A custom base URL, app name and language never go in the shared link. They can reveal a
   private hostname or project.
6. Old shared links still open without errors.

## 4. Phases

Each phase is one or more commits, and each commit passes the existing hooks (`tsc`, vitest).
Until phase 4 the current app keeps working. Phases 1 to 3 add code beside it; the one visible
change is the corrected Pareto tie rule.

### Phase 1: calculation and state

`app/package.json`: add every new dependency here (two fonts; `ajv` and `yaml` for tests), so
phases 2 and 3 never edit the same file.

`app/src/lib/types.ts`
- Add `turns: number` to `BudgetInputs`.
- `ProviderMode = ProviderKey | 'cheapest' | 'all'`. `'all'` is removed in phase 4.

`app/src/lib/calc.ts`
```ts
export function totalCost(cost: number | null, turns: number): number | null;
```

`app/src/lib/pareto.ts`: change the tie rule. Today points with equal cost are all kept, so
Gemini 4 Hydrogen (50.9) sits on the frontier beside Gemini Helium (55.3) at the same price.
New rule: drop a point if another costs no more, scores no less, and is better on at least one.
Exact twins are both kept. On current data at the new defaults, 11 frontier models become 10.

`app/src/lib/range.ts` (new)
```ts
export interface PricedModel {
  model: ModelRecord; provider: ProviderKey;
  perTurn: number; total: number; inRange: boolean; onFrontier: boolean;
}
export function cheapestProvider(m: ModelRecord, inputs: BudgetInputs): ProviderKey | null;
/** Every scored, priced model. Limits mark models; they never remove them. */
export function priceModels(models: ModelRecord[], mode: ProviderMode,
                            inputs: BudgetInputs, floor: number): PricedModel[];
```

`app/src/lib/rows.ts`: `buildRows` supports `'cheapest'` (one row per model); rows gain
`totalCost`, and `SortKey` gains `'totalCost'`.

`app/src/lib/names.ts`: `shortName(m)` strips the "Vendor: " prefix. All 40 scored models stay
unique after stripping; a test guards that.

`app/src/lib/format.ts`: `formatTotal(n)`, giving `$0.92`, `$25.80`, `$1,150`.

`app/src/lib/urlState.ts`
- New keys: `turns`, `sel`, and `main`, `fast`, `fallback`, `extra` as `route:modelId`, where a route is a
  provider or `custom`.
- The new defaults, and reading old `prov=all` links as `cheapest`, wait for phase 4. Doing either
  now would change or break the current page.
- Write the URL at most every 200 ms and flush before "Copy link". Safari throws when a page
  replaces its URL too often, and dragging would do that on every pointer move.

Tests: total cost; tie rule (update "equal-cost points do not dominate each other"); cheapest
provider including ties and a missing cache price; limits are inclusive; round-trip of new keys;
junk slot values; no more than one URL write per 200 ms.

### Phase 2: export formats

`app/src/lib/types.ts`: a `PROVIDER_ACCESS` record per provider, typed
`Record<ProviderKey, …>` so a new provider will not compile without one.

| | Nous Portal | OpenRouter | Google AI Studio |
|---|---|---|---|
| Key variable | `NOUS_API_KEY` | `OPENROUTER_API_KEY` | `GEMINI_API_KEY` |
| OpenCode | `nous`, with package and base URL | `openrouter` | `google` |
| Hermes | `nous` (needs login) | `openrouter` | `gemini` |
| LiteLLM | `openai/<id>` + `api_base` | `openrouter/<id>` | `gemini/<id>` |
| Model id | full | full | without `google/` |

`app/src/lib/exporters.ts` (new), pure functions:
```ts
export interface ExportInput {
  main: JobSlot | null; fast: JobSlot | null; fallback: JobSlot | null; extra: JobSlot[];
  endpoint: { baseUrl: string; keyEnv: string; modelNames: Record<string, string> };
  inputs: BudgetInputs; app: string; language: string;
}
export interface ExportResult { fileName: string; text: string; keys: string[]; notes: string[] }
export function toOpenCode(i: ExportInput, models: ModelRecord[]): ExportResult;
export function toHermes(i: ExportInput, models: ModelRecord[]): ExportResult;
export function toLiteLLM(i: ExportInput, models: ModelRecord[]): ExportResult;
export function toPrompt(i: ExportInput, models: ModelRecord[]): ExportResult;
export function blanks(text: string): string[];
export function forClipboard(text: string): string;
```

- Blanks are written `⟦main model⟧`. `JSON.stringify` leaves those characters alone; the mock-up's
  control characters came out as escape codes. Copying turns them into `<main model>`.
- User text goes through `JSON.stringify`, which is also a valid YAML string, after removing line
  breaks and `⟦⟧`. This stops a pasted value from adding config lines.
- OpenCode uses `providers` and `agents` (the `provider`, `agent` and `small_model` keys are
  deprecated). It has no fallback setting, so the fallback joins the model list with a note.
- Hermes custom endpoints use one named `providers:` entry shared by all jobs.
- "Extra" models join the model list in OpenCode and LiteLLM, and the prompt. Hermes has no
  matching list, so the page says they are left out.

Tests:
- Every scored model × provider × format (currently 249 configs), OpenCode checked against its
  schema with `ajv`, YAML parsed with `yaml`. Both are dev-only. The schema (81 KB) is saved as a
  fixture; its three external `models.dev` references are removed.
- All blank, partly filled, and custom endpoint cases for each format.
- Hostile values: quotes, line breaks, `: `, `#`, `⟦⟧`.
- No output ever contains a key value, only variable names.

### Phase 3: the chart

`app/src/lib/scale.ts` (new, pure): log scale and its inverse, tick selection, and `placeLabels`,
which tries fixed positions and drops a label that would overlap.

`app/src/components/StarChart.tsx` (new)
```ts
interface Props {
  points: PricedModel[]; budget: number; floor: number; turns: number;
  selectedId: string | null;
  onBudget(v: number): void; onFloor(v: number): void; onSelect(id: string): void;
}
```
- The cost range comes from all priced models, not the filtered ones, so the axis stays still
  while dragging. A typed budget beyond the range pins the line to the edge with its true value.
- Vertical axis runs 0 to 70, growing in tens if a model scores higher.
- Lines are `role="slider"` with arrow keys. Points are not tab stops; the panel and table give
  keyboard users the same models.
- On touch, only the label handles drag (at least 44 px), so the page still scrolls.
- Sizing uses `ResizeObserver`, with a fixed fallback because jsdom lacks it.

Fonts, bundled by Vite: `@fontsource-variable/commissioner` and `@fontsource/alegreya` (both OFL),
Latin only.

Tests: scale round-trip; labels never overlap; dragging and arrow keys report the right values;
out-of-range points are faded but selectable; the line includes only in-range models; empty state.

### Phase 4: page and "Models in range"

- `ControlBar.tsx` (new): budget, minimum AA index, turns, input, cache, output, price source.
  Clearing a field to retype must not reset the chart to zero.
- `RangePanel.tsx` (new): selected model, "Use as" buttons, models that fit. With nothing
  selected, show the highest-scoring model in range.
- `urlState.ts`: new defaults; `prov=all` reads as `cheapest`; `chart`, `pareto` and removed sort
  keys are ignored.
- `App.tsx`: new layout. The chart gets all models; search affects the table only.
- `ModelTable.tsx`: "Cost of N turns" replaces "Turns / budget"; drop its floor slider.
- `CompareStrip.tsx`: the same replacement.
- `FreshnessBanner`: one line in the header (the oldest source), full detail in the footer.
- `styles.css`: replaced with the new theme.
- Delete `ScatterChart.tsx`, `BudgetCalculator.tsx`, `ProviderSelector` (keep `FreshnessBanner`),
  `overlap.ts`, `turnsPerBudget`,
  `chartMode`, `showPareto`, `'all'`, and their tests.

Tests: rewrite `App.test.tsx`. Keep its coverage of row count, pinning across a reload, restoring a
link and ignoring an unknown pin; replace the overlay and ring tests. Add old
links, including `prov=all&chart=panels&sort=turnsPerBudget`.

### Phase 5: "Use them"

- `ExportPanel.tsx` (new): job rows, "Add another", format tabs, endpoint fields, app and
  language fields, output, notes, Copy.
- Each job's route can be any provider selling that model, or "My endpoint" with a model name.
- Copy says how many blanks remain. If the clipboard is blocked, select the text and say so.

Tests: choosing from the chart and from the menu; changing provider; blank count; private fields
stay out of the URL; clipboard failure.

### Phase 6: checks and docs

- Load one generated config per provider and one custom endpoint in the real tools, using
  throwaway home folders and dummy keys. No paid calls.
- Browser check at 1440, 1024 and 375 px, with keyboard only, and with reduced motion.
- Confirm the built page makes no outside requests.
- Update `README.md` (metrics, frontier rule, test counts, provider steps), `PRODUCT.md`
  (purpose, workflow, three providers) and the `color-scheme` tag in `index.html`.

## 5. Already tested

| Check | Result |
|---|---|
| OpenCode configs against its current schema | All 83 pass |
| OpenCode 2.6.7 loading a Nous config | Lists `nous/google/gemini-helium` |
| Hermes 1.1.1, `nous-api` | **Rejected** as unknown, although its example file lists it |
| Hermes 1.1.1, `nous`, `openrouter`, `gemini` | Recognised; each still needs its own login or key |
| Hermes 1.1.1, named custom endpoint | Resolves for main and fallback |
| Model ids at Nous and OpenRouter | All present |

**Still to test, in phase 6:** Hermes delegation through a named endpoint, that Hermes sends the
key from `key_env`, any LiteLLM config in LiteLLM itself (not installed here), and a real reply
from any provider.

## 6. Risks

- **Formats change.** The OpenCode fixture is a snapshot, so tests will not notice a new version.
  Each export should show the date its format was last checked.
- **Phase 4 is the big one.** It swaps the whole page at once. Phases 1 to 3 are tested first so
  that it is mostly assembly.
- **Shared links change meaning.** An old `budget=20` link will open against 1,000 turns.

## 7. Order and overlap

1 first. Then 2 and 3 can run side by side, as they share no files once phase 1 is merged.
Then 4, 5, 6 in order.
