# MVE-13: Control bar

<!-- board: model_value_explorer | profile: coder | model: qwen4-35b-a3b | max runtime: 45m -->

Goal: the row of inputs above the chart, as a component on its own. It is not on the page yet.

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
`app/src/components/ControlBar.tsx` and `app/src/components/ControlBar.test.tsx` (both new).

## Do
```ts
export interface ControlValues {
  budget: number; floor: number; turns: number; inputTokens: number;
  cacheHitPct: number; outputTokens: number; providerMode: ProviderMode;
}
interface Props { values: ControlValues; onChange(patch: Partial<ControlValues>): void }
```
Number inputs, in this order:

| Label | Field | Allowed |
|---|---|---|
| Budget, $ | `budget` | 0.01 to 1,000,000 |
| Minimum AA index | `floor` | 0 to 100 |
| Turns | `turns` | 1 to 1,000,000,000, whole |
| Input tokens | `inputTokens` | 0 to 100,000,000, whole |
| Cache hit, % | `cacheHitPct` | 0 to 100 |
| Output tokens | `outputTokens` | 0 to 100,000,000, whole |

Then a select, "Price from": `Cheapest` (`cheapest`), then one option per `PROVIDERS`, named from
`PROVIDER_LABELS`. No `all` option.

**Typing must never send a wrong value.** Keep the text being typed in local state. Call `onChange` only when
it is a number inside the allowed range. An empty or invalid field sends nothing. On blur, show the last
good value again. When `values` changes from outside, such as by a drag, show the new value, unless the
user is typing in that field.

Root element `<div className="control-bar">`, a `<label>` around each input, class `limit` on the first two
inputs. No styling: MVE-15 does that.

## Tests to write, with these names
- `reports each field with the right name`
- `clearing a field to retype sends nothing`
- `ignores values outside the allowed range`
- `blur restores the last good value`
- `shows a value changed from outside`
- `offers Cheapest and every provider, but not all`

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
