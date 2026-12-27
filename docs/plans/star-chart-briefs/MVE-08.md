# MVE-08: Export core and OpenCode config

<!-- board: model_value_explorer | profile: coder | model: deepseek-v4.1-flash-1214 | max runtime: 60m -->

Goal: turn the chosen models into a config someone can paste into OpenCode. This card also builds the
shared pieces the other formats use.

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
cp docs/plans/star-chart-tests/MVE-08/*.ts app/src/lib/
mkdir -p app/src/lib/__fixtures__ && cp docs/plans/star-chart-tests/MVE-08/opencode-schema.json app/src/lib/__fixtures__/
```
Copy them first, run `npm test`, and watch them fail. Then make them pass. Do not edit them; they
replace older versions of the same files. Commit them with the code.

## Scope
In `app/src/lib/`: `types.ts`, `exporters.ts` (new), and the copied tests and schema.

## Do
1. **`types.ts`**: `PROVIDER_ACCESS: Record<ProviderKey, ProviderAccess>`, next to `PROVIDER_LABELS`. Being
   a `Record`, it makes a new provider fail to compile until its details are added. It holds:

   | | nous | openrouter | google |
   |---|---|---|---|
   | key variable | `NOUS_API_KEY` | `OPENROUTER_API_KEY` | `GEMINI_API_KEY` |
   | base URL | `https://inference-api.nousresearch.com/v1` | `https://openrouter.ai/api/v1` | `https://generativelanguage.googleapis.com` |
   | OpenCode id | `nous` (must be defined in the config) | `openrouter` (built in) | `google` (built in) |
   | Hermes id | `nous`, signs in with `hermes auth add nous` | `openrouter` | `gemini` |
   | LiteLLM prefix | `openai/`, plus `api_base` | `openrouter/` | `gemini/` |
   | model id | as is | as is | without the leading `google/` |

2. **`exporters.ts`, shared parts**:
   ```ts
   export interface ExportInput {
     main: JobSlot | null; fast: JobSlot | null; fallback: JobSlot | null; extra: JobSlot[];
     endpoint: { baseUrl: string; keyEnv: string; modelNames: Record<string, string> };
     inputs: BudgetInputs; app: string; language: string;
   }
   export interface ExportResult { fileName: string; text: string; keys: string[]; notes: string[] }
   export function blanks(text: string): string[];
   export function forClipboard(text: string): string;
   ```
   - An unfilled part is written `⟦main model⟧`. `blanks` returns the names inside, in order.
     `forClipboard` turns each into `<main model>`.
   - A job counts as empty if its model is unknown, or its provider does not sell that model.
   - Route `custom` is the user's own endpoint. Its model name is `modelNames[modelId]`, or the model id
     if that is empty.
   - Clean every string the user typed: remove `⟦` and `⟧`, turn each run of whitespace or control
     characters into one space, then trim.
   - `keys` lists the key variable names needed, without repeats, in the order main, fast, fallback, extra.

3. **`toOpenCode(input, models): ExportResult`**, file name `opencode.json`. For Gemini Helium on Google
   as main, and Kimi K3.2 Flash on Nous as fast:
   ```json
   {
     "$schema": "https://opencode.ai/config.json",
     "model": "google/gemini-helium",
     "agents": {
       "explore": { "model": "nous/moonshotai/kimi-k3.2-flash" },
       "title": { "model": "nous/moonshotai/kimi-k3.2-flash" }
     },
     "providers": {
       "google": { "models": { "gemini-helium": {
         "name": "Gemini Helium", "limit": { "context": 1048576 },
         "cost": { "input": 1.5, "output": 7.5, "cache": { "read": 0.075 } } } } },
       "nous": {
         "name": "Nous Portal",
         "package": "@opencode/ai/providers/openai-compatible",
         "settings": { "baseURL": "https://inference-api.nousresearch.com/v1", "apiKey": "{env:NOUS_API_KEY}" },
         "models": { "moonshotai/kimi-k3.2-flash": { "name": "Kimi K3.2 Flash", "cost": { "input": 0.3, "output": 1.2 } } } }
     }
   }
   ```
   - Leave out `limit` when the context window is unknown, and `cache` when there is no cache price.
   - The fallback and extra models only join the model lists. OpenCode has no fallback setting: when a
     fallback is chosen, add a note containing the words "no fallback setting".
   - Own endpoint: provider id `my-endpoint`, name `My endpoint`, the same package, the user's base URL
     and key variable (or `⟦base URL⟧` and `⟦key variable⟧`), and no `cost`, because we do not know it.
   - With no jobs filled, leave out `providers`.

The keys `provider`, `agent` and `small_model` seen in older examples are deprecated. Do not use them.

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
diff -r docs/plans/star-chart-tests/MVE-08 app/src/lib --brief | grep differ && echo TESTS-WERE-EDITED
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
