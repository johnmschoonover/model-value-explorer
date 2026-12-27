# MVE-12: Drag, keyboard and touch

<!-- board: model_value_explorer | profile: coder | model: gemini/gemini-helium | max runtime: 90m -->

Goal: make both limit lines on the star chart adjustable by mouse, touch and keyboard.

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
In `app/src/`: `components/StarChart.tsx`, `components/starChart.css`, `components/StarChart.test.tsx`,
`chartPreview.tsx` (hold budget and floor in state so the preview works).

## Do
1. **Drag** with pointer events and `setPointerCapture`. jsdom lacks that method, so call it only if it
   exists. Convert pixels with the scale's `toValue`. End the drag on `pointerup` and `pointercancel`.
2. **Rounding**: budget to whole dollars from $10 up, otherwise two significant digits. Score to whole
   numbers, 0 to the top of the axis.
3. **Keyboard**: each line is `role="slider"`, focusable, with `aria-label` (`Budget`, `Minimum AA index`),
   `aria-valuemin`, `aria-valuemax`, `aria-valuenow`, and `aria-valuetext` such as `$40`. Arrow keys move the
   budget about 6% and always by at least one rounding step, and the score by 1. Home and End go to the ends.
4. **Points are not tab stops.** 40 stops would bury the controls, and the model list gives keyboard users
   the same choices. Keep points clickable.
5. **Touch**: only the label handles drag, at least 44 × 44 px, with `touch-action: none`. Everywhere else a
   swipe scrolls the page. With a mouse, the whole line drags.
6. Keep keyboard focus on a line while its value changes.

## Tests to write, with these names
- `dragging the budget line reports the value under the pointer`
- `dragging the score line reports a whole number`
- `moving the pointer without pressing changes nothing`
- `a cancelled drag stops following the pointer`
- `arrow keys always change the budget, at $1, $9.9, $10 and $100`
- `Home and End go to the ends of each axis`
- `points are not tab stops`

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
