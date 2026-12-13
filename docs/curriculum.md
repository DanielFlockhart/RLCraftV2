# Phase 9 curriculum integration

Open [Curriculum integration](http://127.0.0.1:3000/?view=training&stage=phase9) from Training stages or Architecture. Each of the 14 stages has four lessons. The overview reports qualification for the selected saved agent. The manual training checklist is separate.

## Run a lesson

1. Train the Phase 3 generalists needed for the lesson. Select one checkpoint per phase. Each selected checkpoint needs an evolved champion. Stop training before saving the composition.
2. Open Configuration, select the checkpoints and save the agent. Start with 9A.1 and a 3C.1 champion. A composition freezes checkpoint identities and hashes. If a source changes, save a new composition.
3. Optionally attach compatible progression, perception and memory models. They require the project's Python learning environment. The decision timeline records recommendations, forecasts and candidate plans. Most lessons specify skill order. See [Phase 4 arbitration](arbitration.md) for dynamic 9F and 9G scenarios.
4. Prepare the dedicated **MLCraft Curriculum Superflat** world when the managed Minecraft server is idle. This switches worlds and restarts the server. For Nether or End arenas, first rebuild the updated viewer plugin with `npm.cmd run server:prepare` while the server is stopped. The corresponding dimensions must be enabled.
5. Start Practice. Agents run in separate cells. Each trial resets the scenario once, then carries position, inventory and world changes across the skill chain. Return and recall tasks require evidence from the agent's initial map.
6. Inspect Live for current actions, Results for failures and elapsed time, and Diagnostics for the per-step evidence. Open History to inspect older runs. A failed practice trial can populate a Diagnostic replay with its original scenario settings. Minecraft timing can vary.

## Modes and qualification

| Mode | Behaviour |
| --- | --- |
| Practice | Uses practice seeds and retries a missed gate up to three times with new scenarios. Frozen weights stay unchanged. |
| Diagnostic | Inspects a practice scenario without automatic retries. |
| Evaluation | Tests one lesson using held-out seeds. |
| Full Curriculum | Starts at 9A.1. After each subsequent stage, rechecks one earlier lesson. Repeats the earlier stages before 9N. Stops at a failed gate or unavailable capability. |
| Regression | Repeats previously qualified lessons for the same composition. |
| Comparison | Runs two saved agents separately on the same scenario seeds. |

Only Evaluation, Full Curriculum and Regression can qualify. The default gate requires difficulty 4, at least 40 trials per agent, 85% success (80% for 9N), 90% survival and a drop of at most five percentage points from the previous eligible result. Qualification uses the latest eligible result per lesson, composition and curriculum version. The displayed score combines objective completion, survival and action efficiency. Passing depends on the individual gates.

Run records and saved compositions live in SQLite. Child run directories contain `curriculum.jsonl` for episodes and `decisions.jsonl` for skill traces. Reports include configuration and scores. Only Practice supports the training export flag. After a service restart, retry an interrupted run to repeat the unfinished lesson.

## Coverage

42 lessons have executable scenarios. A runnable scenario still needs its required checkpoints and a ready world. The remaining 14 have explicit blockers.

| Lessons | Missing capability |
| --- | --- |
| 9H.4, 9I.2â€“3 | Changing terrain and alternative route or dependency execution |
| 9J.4, 9K.3â€“4, 9L.2â€“4 | Fortress and stronghold search, managed portal travel |
| 9M.3â€“4 | Dragon and exit portal events |
| 9N.2â€“4 | Continuous expeditions across dimensions |

Full qualification is unavailable while these blockers remain. Use individual evaluations to run supported lessons beyond the first blocker. Isolated Nether and End trials verify the active dimension and use controlled arena geometry.
