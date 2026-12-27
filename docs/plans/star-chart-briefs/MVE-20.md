# MVE-20: Review the finished branch

<!-- board: model_value_explorer | profile: reviewer | model: gemini/gemini-helium | max runtime: 60m -->

READ-ONLY CARD: no edits, no commits, no push.

Goal: find real defects in `feat/star-chart` before it is merged. Other models wrote most of it.

## Setup (paste exactly)
```bash
cd ~/projects/model-value-explorer && git fetch origin
git worktree add --detach ~/git/wt/mve-star-chart-review origin/feat/star-chart
cd ~/git/wt/mve-star-chart-review/app && npm ci && npm test && npm run build
cd .. && git diff --stat origin/feat/initial-build...HEAD
```

## Check
Read `docs/plans/star-chart-redesign.md`, then compare the code with section 3 ("Rules that must hold") and section 4.
Look hardest at:
1. Any price, score or cost shown as 0, or guessed, when it is unknown.
2. Typed text that could change a generated config, or reach the URL or storage.
3. Any way a real API key could be shown, stored or copied.
4. The chart, list and table disagreeing about what is in range.
5. Old links that fail or silently mean something else.
6. Tests that cannot fail, or that were weakened. Compare with `docs/plans/star-chart-tests/`; `App.test.tsx`,
   `urlState.test.ts`, `rows.test.ts` and `calc.test.ts` were allowed to change in MVE-15 and MVE-16.
7. Network calls: search `app/dist` for `http` and explain every address found.

Prove each finding: name an input and what goes wrong. If you cannot, list it under "unsure". Style opinions are not findings.

## Finish
```bash
cd ~/projects/model-value-explorer && git worktree remove --force ~/git/wt/mve-star-chart-review
```
Report as metadata: `head_sha`, `tests_run`, `tests_passed`, `findings` (each with `file`, `line`, `severity`, `what_happens`,
`how_to_reproduce`) and `unsure`.

