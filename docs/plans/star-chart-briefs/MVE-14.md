# MVE-14: "Models in range" panel

<!-- board: model_value_explorer | profile: coder | model: qwen4-35b-a3b | max runtime: 45m -->

Goal: the side panel that shows the selected model and every model that fits. It is not on the page yet.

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
`app/src/components/RangePanel.tsx` and `app/src/components/RangePanel.test.tsx` (both new).

## Do
```ts
interface Props {
  points: PricedModel[]; turns: number; selectedId: string | null;
  jobs: Record<JobKey, JobSlot | null>;
  onSelect(id: string): void;
  onUse(job: JobKey, point: PricedModel): void;
}
export function defaultSelection(points: PricedModel[]): string | null;
```
1. `defaultSelection`: the in-range model with the highest score; if tied, the cheaper one; `null` if none.
2. **Selected model**: use `selectedId`, or `defaultSelection` when that is null or not in `points`. Show
   `shortName` in an `<h3>`, the model id (plus ", outside your limits" when it is), then AA index, cost per turn
   and cost of all turns, using `formatIndex`, `formatMoney` and `formatTotal`.
3. **Three buttons**: `Use as main`, `Use as fast`, `Use as fallback`. When that model already has the job,
   the button reads `Main model`, `Fast model` or `Fallback model`, with `aria-pressed="true"`. Always call `onUse`;
   the parent decides whether that adds or removes it.
4. **List**: heading `6 models fit, highest AA index first` (`1 model fits, …` for one). A table with Model,
   AA index, Per turn, and `1,000 turns`. Each name is a button that calls `onSelect`. Mark the selected row
   with `data-selected="true"`.
5. **Nothing fits**: `Nothing fits both limits. Lower the AA index line, or raise the budget.`

Root element `<div className="range-panel">`. No styling: MVE-15 does that.

## Tests to write, with these names
- `lists only models in range, highest score first`
- `falls back to the best model in range when nothing is selected`
- `a tie on score selects the cheaper model`
- `says when the selected model is outside the limits`
- `buttons report the job and show when it is taken`
- `says what to do when nothing fits`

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
Both npm commands exit 0. All six named tests exist.

## Finish
1. Commit in small steps with conventional messages. Add files by name, never `git add -A` or `git add .`
2. `git push -u origin feat/star-chart`. Never force. Keep the worktree: the next card uses it.
3. This must print CLEAN before you complete the card:
   ```bash
   git fetch -q origin && [ -z "$(git status --porcelain)" ] && [ "$(git rev-parse HEAD)" = "$(git rev-parse origin/feat/star-chart)" ] && echo CLEAN
   ```
4. Report as metadata: `branch`, `head_sha`, `commits`, `tests_run`, `tests_passed`, `failing_test_ids`
   (exact names), `problems_noticed`.
