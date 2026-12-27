# MVE-06: Price every model and mark what is in range

<!-- board: model_value_explorer | profile: coder | model: qwen4-35b-a3b | max runtime: 60m -->

Goal: one function that prices every scored model, says which ones fit the budget and minimum score,
and marks the Pareto frontier among those. The new chart is built on it.

## Setup (paste exactly)
```bash
cd ~/projects/model-value-explorer && git fetch origin
BASE=origin/feat/initial-build
git rev-parse -q --verify origin/feat/star-chart >/dev/null && BASE=origin/feat/star-chart
[ -d ~/git/wt/mve-star-chart ] || git worktree add -B feat/star-chart ~/git/wt/mve-star-chart "$BASE"
cd ~/git/wt/mve-star-chart
test "$(git rev-parse --abbrev-ref HEAD)" = "feat/star-chart" || { echo WRONG-BRANCH; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo PARTIAL-WORK; git status --short; }
[ -d app/node_modules ] || (cd app && npm ci)
```
Work only in `~/git/wt/mve-star-chart`, on `feat/star-chart`. On WRONG-BRANCH, stop and block the card.
PARTIAL-WORK means an earlier attempt at **this** card was cut off. Read `git diff` and `git log -3`, keep
what is right, and carry on from there. Never link `node_modules` from the other clone.

## Tests are already written
```bash
cd ~/git/wt/mve-star-chart
cp docs/plans/star-chart-tests/MVE-06/*.ts app/src/lib/
```
Copy them first, run `npm test`, and watch them fail. Then make them pass. Do not edit them; they
replace older versions of the same files. Commit them with the code.

## Scope
In `app/src/lib/`: `range.ts` (new), `rows.ts`, `types.ts`, `urlState.ts`, and the copied tests.

## Do
1. **`types.ts`**: `ProviderMode` becomes `ProviderKey | 'cheapest' | 'all'`. `providersInMode('cheapest')`
   returns `PROVIDERS`.
2. **`urlState.ts`**: accept `cheapest` in `PROVIDER_MODES`. Add `'totalCost'` to `SortKey` and `SORT_KEYS`.
3. **`range.ts`**:
   ```ts
   export interface PricedModel {
     model: ModelRecord; provider: ProviderKey;
     perTurn: number; total: number; inRange: boolean; onFrontier: boolean;
   }
   export function cheapestProvider(m: ModelRecord, inputs: BudgetInputs): ProviderKey | null;
   export function priceModels(models: ModelRecord[], mode: ProviderMode,
                               inputs: BudgetInputs, floor: number): PricedModel[];
   ```
   - `cheapestProvider`: loop over `PROVIDERS` in order and compare `turnCost`. Only a strictly lower
     cost replaces the current best, so a tie keeps the earlier provider.
   - `priceModels`: keep the input order. `'cheapest'` and `'all'` both use `cheapestProvider`; a
     single provider uses that provider's price.
   - Leave out unscored models, models with no price, and totals that are not above 0 (a log axis
     cannot show them).
   - `inRange` is `total <= budget` and `aa_index >= floor`. Multiply the budget by `1 + 1e-9` in that
     comparison: a $9.00 total can be 9.000000000000002 in floating point.
   - Models outside the limits stay in the list with `inRange: false`.
   - `onFrontier`: run `paretoFrontier` on the in-range models only, passing `total` as `turnCost`.
4. **`rows.ts`**: `buildRows` in `'cheapest'` mode gives one row per scored model, on its cheapest
   provider. `ModelRow` gains `totalCost: number | null`, and `sortRows` can sort by it.

Use `turnCost`, `totalCost` and `paretoFrontier`. Do not write that maths again.

## Rules
- Before writing, read the files in Scope and what they import. Other models wrote the earlier cards: if their
  code differs from this brief only in names or layout, follow the code. If it behaves differently, block the card.
- Change only the files listed under Scope. Report other problems; do not fix them.
- TypeScript is strict: no `any`, no `@ts-ignore`, no unused code. Match the style around you.
- No comments that say what code does. One short comment is fine where the reason is not obvious.
- The page makes no network calls. A missing price or score is `null`, never 0.
- If the same check still fails after two real attempts, stop. Block the card with the exact error and
  what you tried. Never weaken, skip or delete a test to get past it.

## Done when
```bash
cd ~/git/wt/mve-star-chart/app && npm test && npm run build
cd .. && git diff --check
diff -r docs/plans/star-chart-tests/MVE-06 app/src/lib --brief | grep differ && echo TESTS-WERE-EDITED
```
Both npm commands exit 0, and TESTS-WERE-EDITED is not printed.

## Finish
1. Commit in small steps with conventional messages. Add files by name, never `git add -A` or `git add .`
2. `git push -u origin feat/star-chart`. Never force. Keep the worktree: the next card uses it.
3. This must print CLEAN before you complete the card:
   ```bash
   git fetch -q origin && [ -z "$(git status --porcelain)" ] && [ "$(git rev-parse HEAD)" = "$(git rev-parse origin/feat/star-chart)" ] && echo CLEAN
   ```
4. Report as metadata: `branch`, `head_sha`, `commits`, `tests_run`, `tests_passed`, `failing_test_ids`
   (exact names), `problems_noticed`.
