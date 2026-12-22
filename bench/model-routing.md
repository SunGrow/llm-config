# Model routing evidence

Backs `ROUTES` in `components/jev/tool/agent-model-hook.mjs` and the table in `components/core/files/instructions/collaboration.md`. Accessed 2026-12-22; recheck when a model changes. Pages were read through a summarizing fetch, not as raw HTML. Numbers from different benchmarks are not comparable with each other.

## Gaps by domain

Accessed 2026-12-22. V: Anthropic reported it. I: independent. S: vendor figure read through a secondary site. Index versions changed, so do not compare with the November numbers (git history of this file).

| Benchmark | Opus 5.6 | Sonnet 5.6 | Haiku 5.5 | Fable 5.2 |
| --- | --- | --- | --- | --- |
| Price per million tokens: input, output, cache read (V) | $4, $20, $0.20 | $2, $10, $0.10 | $0.10, $0.50, $0.01 | $8, $40, $0.20 |
| Terminal-Bench 4.1 (V) | 73.0% | 67.9% | none | 68.0% |
| FrontierCode 2.0, best effort (I) | 57.6% xhigh | 52.1% xhigh | 28.9% max | 50.2% xhigh |
| FrontierCode 2.0 (V) | 56% medium | 47% medium, 42% low | none | 45.3% high |
| CursorBench 4.1, max (I) | 63.9% | 58.9% | 48.4% | 61.3% |
| GDPval-AA v2.1 Elo, max (I) | 1769 | 1804 | not checked | 1833 |
| OSWorld 2.1 partial (S) | 89.9% | 89.1% | none | 89.3% |
| AA-3D v2 Elo, max (I) | absent | absent | 891 | 1208 |
| BenchCAD 2.1 no tools, tools (S) | 89.5%, 91.4% | 64.5%, 82.0% | none | 75.4%, 83.5% |
| Chartography, no tools (S) | 77.8% | 78.2% | none | 73.4% |

## Effort

Artificial Analysis Intelligence Index v5.1 and cost per task (I):

| Effort | Opus 5.6 | Sonnet 5.6 | Haiku 5.5 | Fable 5.2 |
| --- | --- | --- | --- | --- |
| low | 58.7, $1.44 | 45.9, $0.56 | 17.2, $0.18 | 50.6, $3.74 |
| medium | 58.9, $1.62 | 49.1, $0.74 | 22.1, $0.46 | 53.5, $4.61 |
| high | 61.2, $2.20 | 54.2, $1.42 | 26.3, $0.84 | 58.1, $11.00 |
| xhigh | 62.0, $3.48 | 57.4, $2.83 | 31.2, $1.33 | 59.0, $18.26 |
| max | 64.8, $11.56 | 59.1, $7.89 | 34.1, $2.28 | 61.6, $32.63 |

CursorBench 4.1, score and cost per task (I):

| Effort | Opus 5.6 | Sonnet 5.6 |
| --- | --- | --- |
| low | 58.9, $2.27 | 48.5, $0.72 |
| medium | 58.6, $2.56 | 51.1, $0.92 |
| high | 61.0, $3.25 | 53.7, $1.57 |
| xhigh | 60.9, $4.62 | 57.0, $2.57 |

ARC-AGI-2, low to max (I): Opus 95.0, 92.5, 93.3, 93.8, 95.4; Sonnet 79.6, 84.6, 92.1, 89.2, 91.3.

Anthropic's prompting guides: Sonnet 5.6 sometimes makes changes nobody asked for and checks less at low; Opus 5.6 can read more than a research task needs; Haiku at low is more likely to skip a check.

## Why each route

- **recipe, Haiku high:** kept. CursorBench has Haiku cheaper than Sonnet low ($0.31 against $0.72), the index has it dearer and weaker. No benchmark covers lookups.
- **research, Sonnet high:** kept, contested. On the index Opus low scores 58.7 against 54.2 for the same money; on GDPval, the knowledge-work test, Sonnet leads 1804 to 1769, and Opus tends to read more than the task needs.
- **code, Sonnet high:** kept for cost, contested. Opus low scores 58.9 against 53.7 on CursorBench at 45% more per task. Name opus and low effort for a step where a second attempt would cost more than that.
- **hard_code, Opus medium:** kept. FrontierCode gives 56% at medium and 57.6% at xhigh. The next step up is high (CursorBench 61.0); xhigh adds nothing there.
- **build_3d, Opus high:** changed from Sonnet. BenchCAD with tools 91.4% against 82.0%. No 3D benchmark sweeps effort, and none measures anatomy or taste.
- **visual, Sonnet high:** kept. Level with Opus on Chartography and OSWorld.
- **read_image_text, Opus low:** kept. No OCR result for the 5.6 models; the November one was 78.3 against 66.3.
- **verify, Opus high:** kept. High adds 2.3 index points for $0.58 over medium.
- **Never by default, max and Fable:** Fable at max scores 61.6 for $32.63 a task, Opus high 61.2 for $2.20.

## Disagreements and limits

- Research and code are contested, see above: the index and CursorBench favour Opus at low effort, GDPval favours Sonnet.
- Vendor and secondary figures do not always state the effort. The system card itself was not read (too large to fetch).
- No results for the 5.6 models were found on SpatialBench, AA-3D, arena.ai or Roboflow Vision Evals.
- Runs of Opus and Fable have safeguards that fall back to other models, which Anthropic says likely lowers their scores.
- Local blind test from November (`perception-tools.md`), older models: Sonnet found 8 to 11 of 12 surface defects across views and Opus 8 to 12, with no false alarms; Haiku found 4 to 7 with false alarms.
- No source measures judging character anatomy, or the cost of these routes in subscription limits.

Sources of 2026-12-22: platform.claude.com (pricing, effort, prompting guides), anthropic.com (launch posts of Opus 5.6 and Sonnet 5.6, and of Fable 5.2), cognition.com/frontiercode, cursor.com/cursorbench, artificialanalysis.ai (model pages, AA-3D), arcprize.org, llm-stats.com and benchlm.ai for the secondary figures.
