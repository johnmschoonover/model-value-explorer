# Star chart redesign: Hermes cards

Status: released to the board 2026-12-27.
Plan: `docs/plans/star-chart-redesign.md`. Board: `model_value_explorer` (last card there: MVE-04).
Each brief in `star-chart-briefs/` is the complete body of its card. Ready-made tests are in `star-chart-tests/`.

One branch (`feat/star-chart`), one card at a time, in this order:

| Order | Card | Group | Model | Limit | Tests |
|---|---|---|---|---|---|
| 1 | [MVE-05](star-chart-briefs/MVE-05.md): Total cost, Pareto tie rule and formatting | A | Qwen4 35B | 60 min | Written |
| 2 | [MVE-06](star-chart-briefs/MVE-06.md): Price every model and mark what is in range | A | Qwen4 35B | 60 min | Written |
| 3 | [MVE-07](star-chart-briefs/MVE-07.md): Shareable state for jobs and selection | A | DeepSeek 1214 | 60 min | Written |
| 4 | [MVE-08](star-chart-briefs/MVE-08.md): Export core and OpenCode config | A | DeepSeek 1214 | 60 min | Written |
| 5 | [MVE-09](star-chart-briefs/MVE-09.md): Hermes, LiteLLM and prompt exports | A | DeepSeek 1214 | 60 min | Written |
| 6 | [MVE-10](star-chart-briefs/MVE-10.md): Chart scales and label placement | A | Qwen4 35B | 60 min | Written |
| 7 | [MVE-11](star-chart-briefs/MVE-11.md): Draw the star chart | B | Gemini Helium | 90 min | Named in the brief |
| 8 | [MVE-12](star-chart-briefs/MVE-12.md): Drag, keyboard and touch | B | Gemini Helium | 90 min | Named in the brief |
| 9 | [MVE-13](star-chart-briefs/MVE-13.md): Control bar | C | Qwen4 35B | 45 min | Named in the brief |
| 10 | [MVE-14](star-chart-briefs/MVE-14.md): "Models in range" panel | C | Qwen4 35B | 45 min | Named in the brief |
| 11 | [MVE-15](star-chart-briefs/MVE-15.md): Switch the page to the new design | C | Gemini Helium | 90 min | Named in the brief |
| 12 | [MVE-16](star-chart-briefs/MVE-16.md): Table, comparison and clean-up | C | DeepSeek 1214 | 75 min | Named in the brief |
| 13 | [MVE-17](star-chart-briefs/MVE-17.md): "Use them" panel | D | Gemini Helium | 75 min | Named in the brief |
| 14 | [MVE-18](star-chart-briefs/MVE-18.md): Your own endpoint and extra models | D | DeepSeek 1214 | 60 min | Named in the brief |
| 15 | [MVE-19](star-chart-briefs/MVE-19.md): Update the documentation | D | Qwen4 35B | 45 min | None |
| 16 | [MVE-20](star-chart-briefs/MVE-20.md): Review the finished branch | D | Gemini Helium | 60 min | None |

## How it runs

- All 16 cards are created together, each with the previous one as its parent. There are no pauses between groups.
- A card that fails or blocks stops the chain, because the next card waits for it.
- Every card pushes to `feat/star-chart`, so finished work is never only on the worker, and CI runs on each push.
- To move a stuck card up a level: Qwen4, then DeepSeek, then Helium, then Claude.
- Every card uses `--provider custom:litellm`, so Hermes never calls Nous Portal directly.

## Before merging

Nothing merges automatically. Claude reads the whole diff, compares the ready-made tests with the originals, checks the
page in a browser at 1440, 1024 and 375 px and by keyboard, loads real configs in OpenCode and Hermes, confirms the
MVE-20 findings, and removes the worktree.

## About the ready-made tests

They were run against a throwaway implementation, which is not in this repository. For every card they failed before
the work and passed after it, and the tests themselves type-check cleanly. Seven deliberate bugs were then added to it, one at a time, and
all seven were caught.
