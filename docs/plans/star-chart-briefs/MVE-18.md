# MVE-18: Your own endpoint and extra models

<!-- board: model_value_explorer | profile: coder | model: deepseek-v4.1-flash-1214 | max runtime: 60m -->

Goal: let people route a job through their own OpenAI-compatible server, and add models beyond the three jobs.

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
In `app/src/`: `components/ExportPanel.tsx`, `components/ExportPanel.test.tsx`, `App.tsx`, `styles.css`.
`lib/exporters.ts` already supports both features. If you think it needs a change, block the card and say why.

## Do
1. Add `My endpoint` as the last option in every provider menu (route `custom`).
2. While any job or extra uses it, show `Base URL`, `Key variable name` (placeholder `MY_API_KEY`), and for
   each model using it, `Model name on your endpoint` (placeholder: the model id).
3. Under the key field, say: `The name of the variable, not the key itself.` If the text looks like a real key (starts with
   `sk-`, or has more than 30 characters and no underscore), show `That looks like a key. Enter the variable's name
   instead.` and pass an empty name to the exporter, so it never appears in the output.
4. `Add another` adds a row with the same two menus and a Remove button named after the model. At most
   `MAX_EXTRA`, then the button is disabled.
5. **Private**: base URL, key variable and model names live in memory only. They never go in the link or in storage.
   The link may say a job uses `custom`; after a reload those details are blank again.

## Tests to write, with these names
- `endpoint fields appear only when something uses them`
- `endpoint details never reach the URL or storage`
- `a pasted key is refused and never appears in any format`
- `extra models appear in OpenCode and LiteLLM output`
- `removing an extra model updates the output and the URL`
- `stops at the maximum number of extra models`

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
