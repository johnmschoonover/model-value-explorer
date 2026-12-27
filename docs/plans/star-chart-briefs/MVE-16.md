# MVE-16: Table, comparison and clean-up

<!-- board: model_value_explorer | profile: coder | model: deepseek-v4.1-flash-1214 | max runtime: 75m -->

Goal: bring the table and comparison strip in line with the new page, then delete what nothing uses.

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

## Scope
In `app/src/`: `App.tsx`, `App.test.tsx`, `styles.css`, `components/ModelTable.tsx`,
`components/CompareStrip.tsx`, `components/ProviderSelector.tsx`, and in `lib/`: `calc`, `rows`, `types`, `urlState`
and their tests. Deletions are listed below.

## Do
1. **`ModelTable`**: replace `Turns / budget` with `Cost of 1,000 turns` (the real number of turns, sorted by
   `totalCost`, shown with `formatTotal`). Remove its floor slider; the control bar has it. Always show the
   Provider column. Count text: `40 of 40 scored models`.
2. **`CompareStrip`**: the same replacement in each provider block.
3. **`FreshnessBanner`**: move it to its own file, then delete `ProviderSelector.tsx`.
4. **Delete**: `ScatterChart.tsx`, `BudgetCalculator.tsx`, `lib/overlap.ts`, `turnsPerBudget` (function, row field
   and sort key), `chartMode`, `ChartMode`, `showPareto`, the `'all'` mode, unused CSS, `app/chart.html` and
   `src/chartPreview.tsx`.
5. **Old links** must still open. Ignore `chart` and `pareto`. `sort=turnsPerBudget` falls back to the default sort,
   and `prov=all` still reads as `cheapest`.

Before deleting anything, search for its name. Delete only what has no users left.

## Tests to add, with these names
- `the total cost column follows the number of turns`
- `the comparison strip shows the total cost for each provider`
- `old links with removed settings still open`

Check nothing is left behind; this must print nothing:
```bash
grep -rnE "ScatterChart|BudgetCalculator|ProviderSelector|laterTwinCounts|turnsPerBudget|chartMode|showPareto|chartPreview" app/src --include='*.ts' --include='*.tsx' | grep -v '\.test\.'
```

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
```
Both npm commands exit 0. The three named tests exist and the search prints nothing.

## Finish
1. Commit in small steps with conventional messages. Add files by name, never `git add -A` or `git add .`
2. `git push -u origin feat/star-chart`. Never force. Keep the worktree: the next card uses it.
3. This must print CLEAN before you complete the card:
   ```bash
   git fetch -q origin && [ -z "$(git status --porcelain)" ] && [ "$(git rev-parse HEAD)" = "$(git rev-parse origin/feat/star-chart)" ] && echo CLEAN
   ```
4. Report as metadata: `branch`, `head_sha`, `commits`, `tests_run`, `tests_passed`, `failing_test_ids`
   (exact names), `problems_noticed`.
