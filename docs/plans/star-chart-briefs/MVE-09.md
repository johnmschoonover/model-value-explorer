# MVE-09: Hermes, LiteLLM and prompt exports

<!-- board: model_value_explorer | profile: coder | model: deepseek-v4.1-flash-1214 | max runtime: 60m -->

Goal: add the other three export formats to `exporters.ts`.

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
cp docs/plans/star-chart-tests/MVE-09/*.ts app/src/lib/
```
Copy them first, run `npm test`, and watch them fail. Then make them pass. Do not edit them; they
replace older versions of the same files. Commit them with the code.

## Scope
`app/src/lib/exporters.ts` and the copied test. Reuse the shared parts already in that file.

Put every value in the YAML through `JSON.stringify`. A JSON string is also a valid YAML string, so
typed text can never add a line to the config. Build the YAML as lines of text; the `yaml` package is
for tests only.

## Do
1. **`toHermes`**, file name `~/.hermes/config.yaml`:
   ```yaml
   model:
     provider: "gemini"
     default: "gemini-helium"

   delegation:
     provider: "nous"
     model: "google/gemini-helium"

   fallback_providers:
     - provider: "openrouter"
       model: "google/gemini-helium"
   ```
   - Fast goes under `delegation`. Empty jobs use `⟦provider⟧` and `⟦main model⟧`, `⟦fast model⟧` or
     `⟦fallback model⟧`.
   - The Nous id is `nous`. Hermes rejects `nous-api`, although its own example file lists it.
   - Nous signs in rather than using a key: leave `NOUS_API_KEY` out of `keys` and add a note with
     `hermes auth add nous`.
   - Own endpoint: put this block first, and use `my-endpoint` as the provider in each job that needs it:
     ```yaml
     providers:
       my-endpoint:
         base_url: "https://llm.example.com/v1"
         key_env: "MY_KEY"
     ```
   - Hermes has no list for extras. When there are any, add a note containing "extra models".
   - Always add notes to merge this into the existing file, and that Fast runs delegated subagents.
2. **`toLiteLLM`**, file name `config.yaml`:
   ```yaml
   model_list:
     - model_name: "main"
       litellm_params:
         model: "openai/google/gemini-helium"
         api_base: "https://inference-api.nousresearch.com/v1"
         api_key: "os.environ/NOUS_API_KEY"

   litellm_settings:
     fallbacks: [{"main": ["fallback"]}]
   ```
   - Entries `main`, `fast` and `fallback`, then each extra named after its id without the vendor part.
   - Only Nous and the user's own endpoint have `api_base`. The own endpoint uses the `openai/` prefix.
   - An empty job has two blanks: `⟦main model⟧` and `os.environ/⟦key variable⟧`.
3. **`toPrompt`**, file name `Prompt for your coding agent`:
   ```text
   Add LLM support to ⟦your app⟧, written in ⟦language or framework⟧.

   Use these models:
   - Main: google/gemini-helium through Google AI Studio ($0.0258 a turn). Use it for the hard work.
   - Fast: ⟦fast model⟧. Use it for short, simple jobs such as titles and summaries.
   - Fallback: ⟦fallback model⟧. Use it when the main model is rate limited or fails.

   How to connect:
   - Google AI Studio: Gemini API, base URL <base URL>, key in GEMINI_API_KEY. Drop "google/" from the model id

   Requirements:
   - Read API keys from environment variables. Never write a key into the code or commit one.
   - Keep model ids in one config file so they are easy to change.
   - Assume about 30,000 input and 2,000 output tokens a turn, and 1,000 turns, with a total budget of $40.
   - Log tokens and cost for every call, and warn when spending passes 80% of the budget.
   - Follow the patterns already used in this codebase, and add a test that mocks the API.

   Check each provider's current documentation before you write the client. Show me your plan before changing files.
   ```
   - The cost comes from `turnCost` and `formatMoney`. For the user's own endpoint write
     `big through your own endpoint`, with no price.
   - One "How to connect" line per provider used, or `- ⟦provider⟧` when no job is filled.
   - List extras after Fallback as `- Also available: …`.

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
diff -r docs/plans/star-chart-tests/MVE-09 app/src/lib --brief | grep differ && echo TESTS-WERE-EDITED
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
