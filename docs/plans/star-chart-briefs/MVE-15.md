# MVE-15: Switch the page to the new design

<!-- board: model_value_explorer | profile: coder | model: gemini/gemini-helium | max runtime: 90m -->

Goal: put the new chart, control bar and side panel on the live page, with the new theme and defaults.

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
`app/index.html`, and in `app/src/`: `App.tsx`, `App.test.tsx`, `styles.css`, `lib/urlState.ts`,
`lib/urlState.test.ts`, `components/starChart.css` (only to move shared tokens into `styles.css`).
Leave the old components in place; the next card removes them.

## Do
1. **Defaults** in `urlState.ts`: provider `cheapest`, budget 40, 1,000 turns, 30,000 input, 80% cache, 2,000
   output, floor 45.
2. **Old links**: `prov=all` reads as `cheapest`. Update tests that relied on `all` or the old defaults.
3. **Layout**:
   - Header: title, one short line on data age (the oldest source), `Clear limits`, `Copy link`.
   - `ControlBar`, full width.
   - Chart at left, a 444 px side panel at right. The chart stays in view while a long panel scrolls.
   - Below: `CompareStrip`, then `ModelTable`. The footer has the full `FreshnessBanner` and the current
     static-build note.
   - At 1,000 px and below, one column: chart (at least 460 px high), panel, comparison, table.
4. **Data flow**: `priceModels` over **all** models feeds the chart and panel. Search affects the table only.
   The table keeps `pipelineRows`, with the floor and price source from the control bar.
5. **`Clear limits`**: floor 0, and a budget just above the most expensive model.
6. **`onUse`**: puts the model in that job with its provider, or empties the job if it already has it.
7. **Theme**: one dark theme for the whole page. `color-scheme: dark` in the CSS and in the `index.html` meta tag.
   Remove the light theme. Restyle the table, comparison and footer to match. Body text contrast at least 4.5:1.
8. Respect `prefers-reduced-motion`.

## Tests
Rewrite `App.test.tsx`. Keep what it covers now: table rows for scored models, pinning that survives a reload,
restoring a link, ignoring an unknown pin, a fresh Copy link, and writing the URL on unmount. Drop the overlay
and ring tests. Add:
- `opens with the new defaults`
- `an old link with prov=all, chart=panels and sort=turnsPerBudget opens without errors`
- `changing the budget updates the chart, the list and the summary together`
- `searching the table does not change the chart`
- `Use as main fills the job, and pressing it again empties it`
- `Clear limits brings every model into range`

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
Both npm commands exit 0. The kept and new tests exist.

## Finish
1. Commit in small steps with conventional messages. Add files by name, never `git add -A` or `git add .`
2. `git push -u origin feat/star-chart`. Never force. Keep the worktree: the next card uses it.
3. This must print CLEAN before you complete the card:
   ```bash
   git fetch -q origin && [ -z "$(git status --porcelain)" ] && [ "$(git rev-parse HEAD)" = "$(git rev-parse origin/feat/star-chart)" ] && echo CLEAN
   ```
4. Report as metadata: `branch`, `head_sha`, `commits`, `tests_run`, `tests_passed`, `failing_test_ids`
   (exact names), `problems_noticed`.
