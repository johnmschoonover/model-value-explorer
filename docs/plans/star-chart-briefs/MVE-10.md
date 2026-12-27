# MVE-10: Chart scales and label placement

<!-- board: model_value_explorer | profile: coder | model: qwen4-35b-a3b | max runtime: 60m -->

Goal: the maths behind the new chart: scales, axis ticks, and placing model names so they never
overlap. Pure functions with no React and no DOM.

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
cp docs/plans/star-chart-tests/MVE-10/*.ts app/src/lib/
```
Copy them first, run `npm test`, and watch them fail. Then make them pass. Do not edit them; they
replace older versions of the same files. Commit them with the code.

## Scope
`app/src/lib/scale.ts` (new) and the copied test.

## Do
```ts
export interface Scale { domain: [number, number]; toPx(value: number): number; toValue(px: number): number }
export interface Box { x0: number; y0: number; x1: number; y1: number }
export interface LabelInput { id: string; text: string; x: number; y: number; r: number; priority: number; charWidth: number }
export interface PlacedLabel { id: string; x: number; y: number; anchor: 'start' | 'middle' | 'end'; box: Box }

export function linearScale(domain: [number, number], range: [number, number]): Scale;
export function logScale(domain: [number, number], range: [number, number]): Scale;
export function costDomain(totals: number[]): [number, number];
export function costTicks(scale: Scale, minGapPx: number): number[];
export function scoreMax(scores: number[]): number;
export function placeLabels(items: LabelInput[], bounds: Box, obstacles: Box[]): PlacedLabel[];
```
- **Scales**: `range` may run backwards, as a vertical axis does. Both directions pin anything outside to
  the nearest end. `logScale` treats 0 and negative values as the low end, never as NaN.
- **`costDomain`**: lowest cost divided by 1.4, to highest cost times 1.4. With no costs, `[1, 100]`.
- **`costTicks`**: values of 1, 2 and 5 times a power of ten inside the domain. Going left to right, skip
  any tick closer than `minGapPx` to the last one kept. Build values with `Number('5e-1')`, not by
  multiplying, so you get 0.5 and not 0.5000000000000001.
- **`scoreMax`**: 70, or the highest score rounded up to the next ten if that is more.
- **`placeLabels`**: highest priority first; ties keep their input order.
  1. Text width is `text.length * charWidth`. The box runs from 13 px above the baseline to 4 px below.
  2. For each item try, in order: right, left, above, upper right, upper left, lower right, below. Leave
     about 5 px between the point's edge and the text.
  3. Take the first spot that is fully inside `bounds` and overlaps no obstacle, no placed label, and no
     point. Every item's point counts, including its own: a square of side `2r` around its centre.
  4. If no spot works, leave that label out. Do not move or shrink it.
  5. `x`, `y` and `anchor` are for an SVG `<text>`: `y` is the baseline.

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
diff -r docs/plans/star-chart-tests/MVE-10 app/src/lib --brief | grep differ && echo TESTS-WERE-EDITED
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
