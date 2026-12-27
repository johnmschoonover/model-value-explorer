# MVE-07: Shareable state for jobs and selection

<!-- board: model_value_explorer | profile: coder | model: deepseek-v4.1-flash-1214 | max runtime: 60m -->

Goal: keep the selected model and the chosen models in the page's link, and stop writing the link on
every movement of a slider. Safari throws an error when a page replaces its URL too often.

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
cp docs/plans/star-chart-tests/MVE-07/*.ts app/src/lib/
cp docs/plans/star-chart-tests/MVE-07/App.test.tsx app/src/
```
Copy them first, run `npm test`, and watch them fail. Then make them pass. Do not edit them; they
replace older versions of the same files. Commit them with the code.

## Scope
`app/src/App.tsx`, `app/src/App.test.tsx`, `app/src/lib/types.ts`, `app/src/lib/urlState.ts`, and the
copied tests.

## Do
1. **`types.ts`**:
   ```ts
   export type JobKey = 'main' | 'fast' | 'fallback';
   export type Route = ProviderKey | 'custom';
   export interface JobSlot { modelId: string; route: Route }
   ```
2. **`urlState.ts`, state**: add `selected: string | null`, `jobs: Record<JobKey, JobSlot | null>` and
   `extra: JobSlot[]` to `AppState`. All are empty by default. Export `MAX_EXTRA = 8`.
3. **`urlState.ts`, link format**: `sel=<modelId>`, and `main`, `fast` and `fallback` as
   `<route>:<modelId>`. `extra` is the same, joined with commas. Leave empty ones out of the link.
   - Split a job at the **first** colon only. Real ids contain colons, such as
     `deepseek/deepseek-v4.1-flash-1214:batch`.
   - An unknown route or empty id gives `null`. Do not check that the model exists.
   - `extra`: drop bad and repeated entries, then keep the first `MAX_EXTRA`.
4. **`urlState.ts`, writer**:
   ```ts
   export function createUrlWriter(delayMs?: number): { schedule(state: AppState): void; flush(): void };
   ```
   Default delay 200 ms. `schedule` remembers the latest state and starts a timer only if none is
   running. `flush` writes the waiting state now with `replaceUrl`; with nothing waiting it does nothing.
5. **`App.tsx`**: create one writer per mounted app. Schedule on state change, flush on unmount, and
   flush at the start of `copyLink`, before `window.location.href` is read.

Do not change any default, and do not change what `prov=all` means. A later card does both.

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
for f in urlState.test.ts:lib/urlState.test.ts App.test.tsx:App.test.tsx; do
  cmp -s docs/plans/star-chart-tests/MVE-07/${f%%:*} app/src/${f##*:} || echo TESTS-WERE-EDITED
done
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
