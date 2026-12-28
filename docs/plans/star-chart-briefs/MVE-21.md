# MVE-21: Missing and mismatched scores

<!-- board: model_value_explorer | profile: reviewer | model: homelab_auto | max runtime: 60m -->

READ-ONLY CARD: no edits to the repo, no commits, no push. The deliverable is the report.

Goal: say which Artificial Analysis (AA) scores should reach the app but do not, and whether any score is attached
to the wrong model.

## Setup (paste exactly)
```bash
cd ~/projects/model-value-explorer && git fetch origin
[ -d ~/git/wt/mve-scores ] || git worktree add --detach ~/git/wt/mve-scores origin/feat/initial-build
cd ~/git/wt/mve-scores && git log -1 --oneline
python3 -m unittest discover -s tests 2>&1 | grep -E '^(Ran|OK|FAILED)'
```
Expect `Ran 59 tests` and `OK`. Work only in `~/git/wt/mve-scores`.

## Background
- `scripts/refresh.py` matches AA slugs to priced model ids in `build_models`. It lowercases both sides, drops
  everything that is not a letter or digit, and compares with the part after `/` in the model id.
- Exceptions live in `AA_SLUG_MODEL_OVERRIDES` and `AA_SLUG_SKIP`, near line 135. Read the comments there.
- Inputs: `data/sources/aa_index.json` (slug, name, score, release date) and `data/models.json` (priced models).
- 48 AA entries have a score and 40 models show one. These 8 do not reach the app:

| AA slug | Score | Likely priced id (unproven) |
|---|---|---|
| `mistral-5-0-nano` | 33.5 | `mistralai/mistral-5-nano` |
| `mistral-large-4` | 24.4 | `mistralai/mistral-large-4-0` |
| `tencent-hy4-flash` | 22.3 | `tencent/hy4-flash` |
| `ernie-5-5-flash` | 28.9 | `baidu/ernie-5.5-flash-preview` |
| `muse-glimmer` | 6.1 | unclear: `meta/muse-glimmer-30b` or an older model |
| `ling-3-3-flash` | 41.1 | none found: only 3.1 and 3.2 are priced |
| `north-mini-code` | 3.3 | none found |
| `muse-wonder-full` | 46.5 | skipped on purpose |

## Do
1. For each of the 8, open `https://artificialanalysis.ai/models/<slug>` and compare name, version, release date and
   context window with the priced candidate. Decide: `map`, `correctly missing` or `unsure`.
2. For all 40 scored models, compare the AA entry's `name` with the model id. Flag any where the version, size, date
   or variant differs. An earlier bug gave a December build's score to a September build. That is the kind to look for.
3. List priced models whose id differs from a scored AA slug only by a suffix such as `:tee` or `:batch`. Count them;
   do not recommend a change.

A wrong score is worse than a missing one. If the evidence does not settle it, answer `unsure`.
Do not run `refresh.py --force`, and do not use any API key. If a page will not load after two tries, say so.

## Finish
```bash
cd ~/projects/model-value-explorer && git worktree remove --force ~/git/wt/mve-scores
```
Report as metadata: `head_sha`, `missing` (each with `aa_slug`, `verdict`, `model_id`, `evidence`, `url`), `mismatched`
(each with `model_id`, `aa_name`, `evidence`), `checked_count` and `unsure`.
