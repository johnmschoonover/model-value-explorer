# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Anyone comparing LLM prices: a visitor with a budget and a task who wants to know which
model gives the best value. Public audience, confirmed — not a personal tool.

## Product Purpose

Answers "which models can do my turns within my budget?" by comparing LLM providers on
price (USD per million tokens, per provider) and capability (Artificial Analysis
Intelligence Index). Turns are the workload; the budget is the limit. Success means a
visitor picks a model they can afford and trusts.

## Positioning

Fully static, pre-baked data — the page never calls the network — joining per-provider
pricing (Nous Portal, OpenRouter, Google AI Studio) with the AA Intelligence Index, and
turning both into turn cost, total cost, and points per dollar.

## Operating Context

Visitor workflow: pick a provider, set per-turn input/output token assumptions, a turn
count, and a budget, then drag the chart's two limit lines — the budget cap and the
minimum AA index — to see which models fit. The in-range list follows both limits, and
the Pareto frontier is drawn over the in-range models. The sortable table follows the
minimum AA index and its own search, not the budget, and the comparison strip keeps up
to four pinned models whatever the limits. The export panel turns the chosen
models into a config or a prompt. Maintainer ritual: `python3 scripts/refresh.py`
refetches sources past their TTL and commits the joined JSON; the app reads it at build
time.

## Capabilities and Constraints

- Providers today: Nous Portal, OpenRouter, and Google AI Studio. Adding providers later
  must stay easy — design for a growing provider set, not a fixed list (confirmed).
- Every price is USD per 1,000,000 tokens. Absent is not zero: a missing cache price
  means "no cache discount" and falls back to the input price.
- A null `aa_index` means unscored, never zero. The large majority of records are
  unscored (513 of 553 at the 2026-12-27 refresh); unscored models must be excluded
  from index-driven charts, and no score may ever be invented.
- Static build only: data is bundled at build time and the page never calls the
  network. Cache age is shown in the UI ("updated 2h ago").
- Terminology: turn cost, total cost, points per dollar, Pareto frontier, AA
  Intelligence Index. Formulas live in `app/src/lib/calc.ts` and `app/src/lib/pareto.ts`.

## Brand Commitments

Name: Model Value Explorer (repository and page title). No confirmed voice, assets, or
identity constraints beyond the name.

## Evidence on Hand

- `data/models.json` — joined records, one per canonical model id; `data/manifest.json`
  — cache age and counts.
- `README.md` — metric definitions, data contract, scoring rules.
- Saved Artificial Analysis page fixtures in `tests/` (offline parsing tests).
- No testimonials, press, or brand assets exist; do not fabricate them.

## Product Principles

1. The budget question comes first: every view helps a visitor decide what to use within
   their budget.
2. Honest data: absence is shown as absence, never as zero, and a score is never invented.
3. No runtime network: the page stays fully static and data freshness stays visible.
4. Provider-agnostic: adding a provider should be a data change, not a redesign.
5. Sparse capability data is normal: the UI must work when most models are unscored.