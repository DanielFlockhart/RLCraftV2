# Phase 8 NEAT training changes

The dashboard labels 8A–8L correspond to the internal 3A–3L networks. The new controller marks eligible skill training runs with `skill.neatRevision = 2` and combat runs with `combatNeatRevision = 2`. The existing NEAT checkpoint format remains at evolution version 3.

## Using existing populations

Leave an active controller and its workers running. After the controller next starts normally, a new training segment at a completed generation can adopt the changes. A partial generation keeps its scoring rules for that continuation. Recovery uses the original run specification. Existing frozen models load their own input schema. Shared screens are chosen when the plan starts a new review. Saved reviews keep their previous format.

During migration the loader remaps input IDs, outputs, hidden nodes and innovation records in memory. The old motor lateral input is retained under `legacy_lateral`. New inputs start disconnected in inherited genomes. Historical results remain in the checkpoint. The old archive scores and stagnation counters are reset when crossing the scoring boundary. A fresh population is unnecessary.

Check the next training run's `config.json` for the marker, then check `checkpoint.json` for `resumeState.neatRevision`. A running controller can keep launching unmarked segments until its next restart.

## Changes by phase

| Phase | What changed | What to check |
| --- | --- | --- |
| 8A Motor | Corrected the right axis, seeded separate gaze and movement links, and bounded the reward for aligned walking. | Compare moving and aligned ticks, stopping error and earlier lesson scores. |
| 8B Travel | Exposed arrival radius, speed limit, final waypoint and precision instructions. B01 pairs with A07 when available. | Check braking on A07 and progress through the intermediate waypoint on B01. |
| 8C Mining | Paired T11 training spans both heights in both scenario positions over four generations. Ignored slot requests no longer cost reward. | Compare T10 and T11 by target height, first sight, acquisition, alignment, actual switches and confirmed blocks. A first-sight or reacquisition value of −1 means the event was absent. |
| 8D Combat | Added a bounded health advantage on surviving scored draws, kept mirrored fights and rotated older league opponents by encounter. Two confirmed prior-encounter drops protect the pre-duel transfer at the next catalog stage. | Check draws, observed health changes, damage and the previous encounter's paired results. Health lost and gained are sampled net changes between observations. |
| 8E Crafting | Added approach and alignment credit and recorded recipe and completion milestones. | Compare table approach, first valid recipe request and verified inventory gain. |
| 8F Building | Repeated placement failures back off for up to 16 decisions. A change of position cell, support, face, target or held stack can clear the delay. | Compare attempts, suppressed retries, overlap, error category and verified placements per hour. |
| 8G Inventory | A minority of new genomes get matching requested-slot links. Explicit correct choices can confirm a held item without repeating a switch. | Compare first choice and actual switches over all nine requested positions. |
| 8H Interaction | Confirmed losses retain multiple weak exercises and rotate them with the current lesson. | Check each exercise independently, including held, consume request and verified completion. |
| 8I Survival | Added left, forward and right clearance, a one-time opening reward and oxygen diagnostics. | Check exits without damage, minimum oxygen and best clearance. |
| 8J Pickup | Added search and reacquisition credit and diversity among review candidates. | Check first sight, reacquisition and verified pickup separately. |
| 8K Animals | Recorded sight, selection, interaction and inventory stages. | Review failure stages per training layout and retain the module exam. |
| 8L Boats | Added a short stationary launch hold and duplicate suppression. | Compare launch readiness, boat spawn and inventory debit with full replication. |

## Selection and review

The trainer keeps all 43 outputs and follows enabled paths backwards from the actions a phase can use, including recurrent paths. Standard weight mutations direct three quarters of the expected edit budget towards those paths. The remaining quarter can touch any gene. The budget is capped by the old mutation rate and a size-dependent limit of 4–12 edits. Structural splits also favour reachable edges. A quarter of fresh initializations use sparse networks. Existing broad exploration remains available.

Slot zero remains the elite. Other nominees must have distinct reachable connections. For matched current and rehearsal trials, rankings favour verified wins and compare progress within each exercise. Separate archive cells record the four possible win patterns for that generation. Only scored trials contribute. Inspect `resumeState.scoredExercises` during a generation and the completed diversity history's `points[].trials` afterwards.

For ordinary 8B, 8E, 8H and 8K lessons with three finalists and at least 30 agents, eight shared batches replace twelve separate screen batches. A 32-agent configuration uses 30 cells with ten per candidate on each of eight layouts. The assignment rotates by episode. This gives 80 trials per candidate instead of 128. The lower replication may change the ordering of close candidates. Each slot's totals are validated before selection. Confirmations, paired retention comparisons, exams and pass thresholds keep their original rules.

After the lesson budget, two flat failed screens can space reviews two generations apart only if the last three scored training rates also stay flat below the gate. The flatness tolerance is two percentage points. Missing training history, confirmed retention repairs and improved performance keep reviews frequent.

## Measuring the result

Use `skill-results.jsonl` for per-agent outcomes and `interaction-trials.jsonl` for batch timing and candidate counts. `skill-timing.jsonl` is optional diagnostic output written after a committed revised training batch. It separates checkpoint construction, serialization and remaining commit time. The journal remains authoritative. A recorded `stalledAt` marks 100 decisions without new measured progress. Trials still run to completion, so late wins can be counted.

Compare matched seeds from a common completed generation on isolated servers after the current run. Track wall time and scored trials to first confirmed pass, earlier-exercise retention, p95 batch duration, and the fraction that never qualify. For a pilot use at least three training seeds, then evaluate on independent layouts that never guide scheduling. Check whether shared and separate screens select the same winner. Keep setup sequential and full-length evaluations until measurements justify changing either.
