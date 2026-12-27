# MVE-17: "Use them" panel

<!-- board: model_value_explorer | profile: coder | model: gemini/gemini-helium | max runtime: 75m -->

Goal: the second side-panel tab: pick a model for each job and copy a ready config.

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
In `app/src/`: `components/ExportPanel.tsx` and its test (new), `App.tsx`, `App.test.tsx`, `styles.css`.

## Do
1. **Tabs** in the side panel: `Models in range` and `Use them`, the second with a count of filled jobs, as in
   `Use them (2)`. Proper tab roles, with left and right arrow keys.
2. **Job rows**, all three always shown: Main (hard work), Fast (small jobs), Fallback (if Main fails). Each has a
   model menu, grouped `In your range` and `Outside your limits`, highest score first, and a provider menu with
   only the providers that sell that model. A newly chosen model uses its cheapest provider. An empty job has a dashed red border.
3. **Formats**: OpenCode, Hermes, LiteLLM, Prompt. All output comes from `lib/exporters.ts`; build no config text here.
   Prompt also shows `Your app` and `Language or framework`.
4. **Output**: file name, Copy button, text with each blank highlighted, then notes. When `keys` is not empty,
   the first note says which variables to set, and that keys are never asked for here.
5. **Copy** copies `forClipboard(text)`. It reads `Copy`, or `Copy with 4 blanks`, then `Copied` for two seconds.
   If the clipboard is blocked, select the text and show `Selected, press copy`.
6. **Private**: app name and language live in memory only. They never go in the link or in storage.
7. Render all text through React. Never use `dangerouslySetInnerHTML`.

## Tests to write, with these names
- `choosing a model in the panel and from the chart give the same result`
- `the provider menu lists only providers that sell the model`
- `changing provider changes the config`
- `the Copy button counts the blanks`
- `copied text uses angle brackets for blanks`
- `a blocked clipboard selects the text instead`
- `app name and language never reach the URL`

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
