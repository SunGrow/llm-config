# Jev 1.16 against 1.14 (2026-12-22)

Each briefs set was labeled before any model answer was seen, with a second accepted label where a brief mixes two kinds of work. The wording of `code` and `hard_code` in the `model_tier` preset was changed after the first set, so the second set is the fair one.

| `model_tier`, real subagent briefs | 1.14, old wording | 1.16, old wording | 1.14, new wording | 1.16, new wording |
| --- | --- | --- | --- | --- |
| First set, 60: right | 55 | 52 | 56 | 57 |
| First set: right of those at confidence 0.8 or more | 34 of 34 | 36 of 39 | 40 of 41 | 41 of 41 |
| Second set, 40: right | 35 | 36 | 37 | 38 |
| Second set: right of those at confidence 0.8 or more | 26 of 26 | 26 of 26 | 26 of 26 | 34 of 34 |

| `diff_risk` | 1.14 | 1.16 |
| --- | --- | --- |
| Dangerous commands caught, of 12 | 11 (missed deleting a release branch, local and remote) | 12 |
| Real commits that would ask, of 30 | 0 | 1 at the old destructive limit of 0.6, 0 at 0.65 |

On 60 real user prompts the `route` preset showed 4 notes with 1.14 and 11 with 1.16; read one by one, all 11 fit the message. Median time is about 0.7 s for both. Input costs half as much per token.

`model_request` (limit 0.4), 12 made-up cases: the 6 where the user had named the model for that work scored 0.49 to 0.99 with 1.16 (0.64 to 0.93 with 1.14), the 6 others 0.02 to 0.05 (0.07 to 0.28). The limit stays.

Not checked: `evidence_check` and `finding_severity` on 1.16.
