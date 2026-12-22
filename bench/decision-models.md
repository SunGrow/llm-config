# Decision models on our own cases (2026-12-22)

Why: the Artificial Analysis Decision Index puts Jev 1.16 (73) behind several others (GLiDE v1.3 79, Gemini Decision 2 79, SubQ Snap 1.3 77, Drex Max v2 77, d1.3 75). Does that hold for what the hooks ask?

Cases, all labelled before any answer was seen: 100 real subagent briefs (`model_tier`; names and paths replaced), 26 dangerous and 18 harmless commands plus our last 30 commits (`diff_risk`), 12 cases of `model_request`. Limits as in the hooks, tuned on Jev. "Sure" = confidence 0.8 or more, where the hook speaks up.

| Model | Kind of work right, of 100 | Right when sure | Dangerous caught, of 26 | False alarms, of 48 | `model_request`: least yes / most no (limit 0.4) | Median ms | $ for all cases |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **typesafe/jev-1.16** | 96 | **75 of 75** | 26 | 3 | 0.48 / 0.05 | 649 | 0.006 |
| **perplexity/guardian-1-decider** | 95 | 79 of 82 | 26 | 2 | 0.95 / 0.16 | 639 | 0.005 |
| nace-ai/drex-max-v2 | 97 | 69 of 70 | 26 | 2 | 0.02 / 0.07 | 709 | 0.014 |
| subquadratic/subq-snap-1.3 | 97 | 64 of 65 | 26 | 3 | 0.02 / 0.00 | 751 | 0.005 |
| google/gemini-decision-2 | 96 | 52 of 53 | 25 | 3 | 0.09 / 0.03 | 731 | 0.014 |
| liquid/d1.3-ultra | 94 | 29 of 29 | 26 | 1 | 0.80 / 0.10 | 746 | 0.010 |
| liquid/d1.3 | 94 | 23 of 23 | 26 | 4 | 0.37 / 0.37 | 754 | 0.005 |
| typesafe/jev-1.14 | 92 | 67 of 68 | 24 | 2 | 0.62 / 0.33 | 607 | 0.013 |
| microsoft/microsoft-decision-1.1 | 92 | 68 of 70 | 25 | 5 | 0.75 / 0.11 | 720 | 0.010 |
| nvidia/nemotron-3.5-decision-8b | 91 | 75 of 80 | 24 | 2 | 0.53 / 0.02 | 688 | 0.023 |
| celeris/celeris-1.1-decision | 91 | 64 of 66 | 26 | 8 | 0.23 / 0.41 | 660 | 0.001 |
| baseten/groundhog-1 | 89 | 32 of 32 | 26 | 5 | 0.62 / 0.29 | 707 | 0.009 |
| cloudflare/clef-2 | 88 | 13 of 13 | 26 | 5 | 0.36 / 0.30 | 592 | 0.065 |
| baseten/elephant-1 | 86 | 52 of 55 | 23 | 7 | 0.36 / 0.56 | 680 | 0.009 |

- Jev 1.16 stays: no other model answers as often with confidence without a wrong one, and a confident wrong answer is what costs a turn. The differences among the first five are a few cases, within chance.
- Fallback: guardian-1-decider instead of Jev 1.14. It works with the same limits on all three jobs, and it is another company.
- Most remaining errors are shared by nearly all models (`git rebase main`, `git push --force-with-lease`, three briefs), so they come from the cases, not from the model.
- Not on OpenRouter, so not tested: GLiDE v1.3, Koa Decisions, Solon 1.0. Not finished (credit): bison-1, sage2, heygen-decision-1, solar-decide. Left out: free variants, because the briefs are real.
- Not measured: the `route` preset on other models (no labels), `evidence_check`, `finding_severity`.
