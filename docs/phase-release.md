# Training phases 4 and 9–12

## Activation

The combined source includes the earlier planning and curriculum changes. Do not apply those patches again. A running controller retains its existing handlers. At a saved break in the rotation, restart the primary controller, Paper and the dashboard. Paper installs the staged Viewer Guard from its configured plugin update directory at startup. On other machines build the plugin with `npm run viewer:build` while Paper is stopped. Leave the separate mining server on its own configuration.

Verify that `GET /arbitration/catalog` reports version 3, `fullGame` and `diagnostics`. Check that Paper loaded Viewer Guard and that the dashboard shows the full-game option. Older saved runs stay in history. Version 3 requires fresh qualification evidence. No training job or checkpoint promotion starts automatically.

## Workflows

- [Phase 4](memory-planning.md) executes supported steps after one explicit start in a Mineflayer preview. Choose **Multiple skills**, generate a plan and start the preview. It observes each outcome, replans and stops at completion, missing evidence, unsupported work, exhausted retries or 32 dispatches. This can change the preview world.
- [Phase 9](curriculum.md) evaluates frozen compositions across 56 lessons. Managed expedition fixtures use controlled arenas and server transitions. Only qualifying evaluations count. Practice, selector training and simulations are separate.
- [Phase 10](arbitration.md) samples a selector with frozen player skills. Choose **Full game** to train on fresh survival worlds. Each batch saves one candidate. The same dedicated server also serves Simulate, so the controller reserves it for one job at a time.
- **Phase 11** refreshes while the training dashboard is open. The control endpoint `GET /curriculum/diagnostics` uses current-version results and recent verified planner experience. The dashboard adds specialist reviews from the connected controllers, combat failures and perception qualification results. Recommendations link to the training stage. They never enqueue a job.
- **Phase 12** trains a new selector candidate from a single timed survival attempt. Select the saved composition that earned the wins. Open the resulting candidate in agent configuration to save and evaluate it separately. The parent stays unchanged.

## Interpreting findings

Lesson checks compare the latest five results for each agent, mode, difficulty and lesson. A passing result clears earlier failures. Two failures at the same step trigger a recommendation. An explicit regression or missed interruption gate can be flagged immediately. Skill checks compare two consecutive reviews for the current lesson with its own threshold. Planner checks use the latest 32 outcomes per session across up to 12 sessions.

For full games, the detector groups up to ten worlds by agent and objective. It uses the last verified milestone to recommend the next exercise. It flags a split that exceeds the median of at least three prior comparable finishes by more than 25% and at least ten seconds. These are investigation leads. Check the underlying records and retest after a targeted change.

## Speed objective

`GET /speedruns` lists eligible compositions and separate histories. A saved agent needs nine verified finishes in its most recent ten distinct world generations. A failed or cancelled attempt after launch can close the gate. Ordinary simulations, assisted lessons and other agents cannot qualify it. A new candidate has to establish its own record.

The dashboard posts to `/curriculum/runs` with the following fields.

```json
{
  "composition": "<saved agent UUID>",
  "lesson": "12.speedrun",
  "mode": "End-to-end",
  "difficulty": 4,
  "agents": 1,
  "trials": 1,
  "ticks": 100000,
  "seed": 42
}
```

The clock starts at the first playable tick. Ordered live End entry, a credited dragon kill and credits verify the finish. Only a verified finish earns `3600000 / (3600000 + elapsed_ms)`. Unfinished attempts earn zero. The policy gradient uses the mean reward of the preceding ten attempts as its baseline. It receives no milestone bonuses, death penalty or per-decision costs. The trainer checks the recorded timings and behavior probabilities before saving a separate Phase 12 model. A checkpoint records training completion. Use fresh runs to measure whether the agent became faster.
