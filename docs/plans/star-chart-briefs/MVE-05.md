# MVE-05: Total cost, Pareto tie rule and formatting

<!-- board: model_value_explorer | profile: coder | model: qwen4-35b-a3b | max runtime: 60m -->

Goal: add the cost of many turns, fix how ties are handled on the Pareto frontier, and add two
formatting helpers. The page looks the same afterwards, apart from the tie fix.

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
cp docs/plans/star-chart-tests/MVE-05/*.ts app/src/lib/
```
Copy them first, run `npm test`, and watch them fail. Then make them pass. Do not edit them; they
replace older versions of the same files. Commit them with the code.

## Scope
`app/package.json`, `app/package-lock.json`, and in `app/src/`: `App.tsx`, `lib/types.ts`,
`lib/calc.ts`, `lib/pareto.ts`, `lib/names.ts`, `lib/format.ts`, `lib/rows.ts`, `lib/urlState.ts`,
plus the copied tests.

## Do
1. **Packages**, all needed by later cards:
   ```bash
   cd app && npm install @fontsource-variable/commissioner @fontsource/alegreya
   npm install --save-dev ajv@^8 yaml@^2
   ```
2. **`types.ts`**: add `turns: number` to `BudgetInputs`, after `budget`.
3. **`calc.ts`**: `export function totalCost(cost: number | null, turns: number): number | null`.
   Null stays null. Negative turns count as 0.
4. **`pareto.ts`**: new rule. Drop point `p` when some other point `q` costs no more, scores no less,
   and is strictly better on at least one of the two. Exact twins are both kept. Still return a new
   array sorted by `turnCost` ascending. Rewrite the comment above it to state the new rule.
5. **`names.ts`**: `export function shortName(m: { id: string; name: string | null }): string`. Take
   `displayName(m)` and remove everything up to and including the first `": "`.
   `"Google: Gemini Helium"` becomes `"Gemini Helium"`. A name without `": "` is unchanged.
6. **`format.ts`**: `export function formatTotal(n: number | null): string`.

   | Input | Output |
   |---|---|
   | null, NaN | `—` |
   | 0 | `$0` |
   | below 0.1 | two significant digits: `$0.0042` |
   | 0.1 up to 100 | two decimals: `$25.80` |
   | 100 and over | whole dollars with commas: `$1,150` |
7. **`urlState.ts`**: `turns: 1_000` in `DEFAULT_STATE`. Read and write it as `turns`, from 1 to
   1,000,000,000, with the existing `numParam`. Leave every other default alone.
8. **`App.tsx` and `rows.ts`**: both build a `BudgetInputs` from `state`. Add `turns: state.turns` there.

Worked example: Gemini Helium costs $1.50 in, $7.50 out and $0.075 cached per 1M tokens. At 30,000
input, 80% cache and 2,000 output, one turn costs $0.0258, so 1,000 turns cost $25.80.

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
diff -r docs/plans/star-chart-tests/MVE-05 app/src/lib --brief | grep differ && echo TESTS-WERE-EDITED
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
