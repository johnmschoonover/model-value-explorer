# MVE-19: Update the documentation

<!-- board: model_value_explorer | profile: coder | model: qwen4-35b-a3b | max runtime: 45m -->

Goal: make `README.md` and `PRODUCT.md` describe the app as it is now.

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
`README.md` and `PRODUCT.md`. No code.

## Do
Read the code before you write each fact. Do not copy facts from the plan.

**`README.md`**
1. Opening: the app answers "which models can do my turns within my budget?" Mention the chart with two
   adjustable limits, the exports, the table and the comparison.
2. Metrics: replace "Turns per budget" with "Total cost" (`turn cost × turns`). Say what counts as in range. Restate the
   Pareto rule from `lib/pareto.ts`, including ties, and that it uses in-range models only.
3. New short section, "Exports": the four formats, that keys are never asked for, and that endpoint details stay out of the link.
4. "Adding a pricing provider": add `PROVIDER_ACCESS`. Remove the colour-token step if `styles.css` no longer has one.
5. Test counts: run both suites and use the numbers they print.

**`PRODUCT.md`**
1. Purpose, positioning and operating context: turns are the workload, budget is the limit.
2. Providers: Nous Portal, OpenRouter and Google AI Studio.
3. Terminology: total cost replaces turns per budget.
4. Record counts: take them from `data/models.json`.

Keep the "Product Principles" unchanged. Plain sentences, no marketing words, lines up to about 95 characters.
This must print nothing:
```bash
grep -niE "turns per budget|turns_per_budget|overlay|per-provider panels" README.md PRODUCT.md
```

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
Both npm commands exit 0. The search prints nothing.

## Finish
1. Commit in small steps with conventional messages. Add files by name, never `git add -A` or `git add .`
2. `git push -u origin feat/star-chart`. Never force. Keep the worktree: the next card uses it.
3. This must print CLEAN before you complete the card:
   ```bash
   git fetch -q origin && [ -z "$(git status --porcelain)" ] && [ "$(git rev-parse HEAD)" = "$(git rev-parse origin/feat/star-chart)" ] && echo CLEAN
   ```
4. Report as metadata: `branch`, `head_sha`, `commits`, `tests_run`, `tests_passed`, `failing_test_ids`
   (exact names), `problems_noticed`.
