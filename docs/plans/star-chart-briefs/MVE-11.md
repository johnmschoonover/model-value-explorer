# MVE-11: Draw the star chart

<!-- board: model_value_explorer | profile: coder | model: gemini/gemini-helium | max runtime: 90m -->

Goal: a static drawing of the new chart, on a preview page of its own. The live page does not change.
Dragging comes in the next card.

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

## Look and feel
Reference: `.impeccable/mocks/star-chart-interactive.html`. Copy its look, wording and behaviour, not its
code. Tokens, already in `starChart.css` or `styles.css` once MVE-11 is in:
`--sky #13265a`, `--deep #0e1d47`, `--bar #1d3473`, `--line #35509a`, `--edge #6279b8`, `--ink #eef2fb`,
`--dim #b9c7ea`, `--gold #ffd98a`, `--red #ff6b57`. Text is Commissioner; model names on the chart are
Alegreya italic. Body text 14.5 px, control radius 6 to 8 px, focus ring 2 px gold.
Do not add gradients, glows, shadows, emoji, small capitals above headings, or any new colour.

## Scope
In `app/`: `src/components/StarChart.tsx`, `src/components/starChart.css`, `src/components/StarChart.test.tsx`,
`chart.html` and `src/chartPreview.tsx` (all new).

## Do
```ts
interface Props {
  points: PricedModel[]; budget: number; floor: number; turns: number;
  selectedId: string | null;
  onBudget(value: number): void; onFloor(value: number): void; onSelect(id: string): void;
}
```
1. **Axes** from `lib/scale.ts`. Horizontal: total cost, log. Vertical: 0 to `scoreMax`. The domain comes
   from **all** points, never only the in-range ones, or the axis would jump while dragging.
2. **Points**: gold and 7 px on the frontier, pale and 5 px otherwise. Outside the limits: 24% opacity,
   still clickable. A 13 px red ring marks the selected point. Give each an invisible 13 px hit circle, and make
   sure no `fill` rule colours it in; the first mock-up had that bug.
3. **Pareto line**: one gold path through `onFrontier` points in cost order. No path with fewer than two.
4. **Limit lines**: red, vertical at `budget` with a `Budget $40` label at the top, horizontal at `floor`
   with an `AA 45+` label at the right. Darken the area outside the limits.
   If the budget is off the scale, pin the line to that edge and still show the true amount.
5. **Names**: `shortName`, placed with `placeLabels`. Priority: selected, then frontier, then in range, then the
   rest. Pass both limit lines as obstacles. Below 640 px wide, name only frontier and selected points.
6. **Summary** above the chart, `role="status"`: `6 of 40 models score 45 or higher and run 1,000 turns for
   $40 or less. Drag either red line.`
7. **Size**: follow the container with `ResizeObserver`. Where that is missing, as in jsdom, use 960 × 600.
8. **Fonts**: import from `@fontsource-variable/commissioner` and `@fontsource/alegreya` (500 and 600 italic,
   Latin). No web addresses.
9. **Preview**: `chart.html` loads `chartPreview.tsx`, which shows the chart with real data, 1,000 turns,
   80% cache, $40 and AA 45. `vite build` only builds `index.html`, so it does not ship.

Test hooks: `data-point-id`, `data-in-range` and `data-frontier` (`"true"`/`"false"`) on each point's group;
`data-frontier-line` on the path; `data-limit="budget"` and `data-limit="score"` on the line groups.

## Tests to write, with these names
- `draws every point and marks those outside the limits`
- `the Pareto line has one step per frontier model, in cost order`
- `draws no Pareto line for fewer than two models`
- `keeps the axis still when the limits change` (render twice, compare a point's position)
- `pins a budget beyond the axis to the edge and shows the real amount`
- `says so when nothing fits` (0 in range, all points still drawn)
- `clicking a point selects it, including one outside the limits`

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
Both npm commands exit 0. All seven named tests exist.

## Finish
1. Commit in small steps with conventional messages. Add files by name, never `git add -A` or `git add .`
2. `git push -u origin feat/star-chart`. Never force. Keep the worktree: the next card uses it.
3. This must print CLEAN before you complete the card:
   ```bash
   git fetch -q origin && [ -z "$(git status --porcelain)" ] && [ "$(git rev-parse HEAD)" = "$(git rev-parse origin/feat/star-chart)" ] && echo CLEAN
   ```
4. Report as metadata: `branch`, `head_sha`, `commits`, `tests_run`, `tests_passed`, `failing_test_ids`
   (exact names), `problems_noticed`.
