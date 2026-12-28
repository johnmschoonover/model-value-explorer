# MVE-22: Pricing pipeline audit

<!-- board: model_value_explorer | profile: reviewer | model: homelab_auto | max runtime: 75m -->

READ-ONLY CARD: no commits, no push. The deliverable is the report.

Goal: find real defects in `scripts/refresh.py` and `tests/test_refresh.py`: wrong prices, missing prices, and tests
that cannot fail.

## Setup (paste exactly)
```bash
cd ~/projects/model-value-explorer && git fetch origin
[ -d ~/git/wt/mve-audit ] || git worktree add --detach ~/git/wt/mve-audit origin/feat/initial-build
cd ~/git/wt/mve-audit && git log -1 --oneline
python3 -m unittest discover -s tests 2>&1 | grep -E '^(Ran|OK|FAILED)'
```
Expect `Ran 59 tests` and `OK`. Work only in `~/git/wt/mve-audit`.

## Rules the pipeline must follow
- Every price is US dollars per 1,000,000 tokens. Nous and OpenRouter publish per token, so those are multiplied by
  1e6. Google publishes per 1M, so those are used as they are.
- Unknown is never 0. A missing cache price is left out, and a provider that does not sell a model is `null`.
- A dated Google price applies only on the dates it states.
- Audio, image, video and cache-storage prices must never be used as text token prices.
- A failed fetch must keep the last good data and must not mark it fresh.

README.md, from "Capability scoring rules" to the end of "Data contract", has the details.

## Check
1. **Prices:** choose 25 models across all three providers, including every Google one. Work out each price from the
   raw file in `data/sources/` yourself and compare it with `data/models.json`.
2. **Whole file:** with a short script, look for negative prices, a price of 0, cached input dearer than input, output
   cheaper than input, and one provider charging over 5 times another for the same model. Explain each hit from the raw
   data. Many will be genuine: free models really cost 0.
3. **Bad input:** read `clean_pricing`, `_google_cell_price`, `_google_table_prices`, `refresh_source` and `parse_aa_page`.
   Find inputs that give a wrong number rather than nothing. Prove each by calling the function in `python3`.
4. **Tests:** copy the worktree to a new `mktemp -d` folder. There, break one rule at a time in `refresh.py` (at least 10
   different breaks) and run the tests. Report every break that no test catches. Never edit the worktree itself.

Do not fetch from the network and do not use any API key.
Prove each finding: give the input, what comes out, and what should. If you cannot, list it under `unsure`. Style
opinions are not findings. "No defects found" is a good answer if it is true.

## Finish
```bash
cd ~/projects/model-value-explorer && git worktree remove --force ~/git/wt/mve-audit
```
Also delete the temporary folder you made in step 4.
Report as metadata: `head_sha`, `prices_checked`, `findings` (each with `file`, `line`, `severity`, `input`, `actual`,
`expected`), `uncaught_breaks` (each with `line`, `change`), `breaks_tried` and `unsure`.
