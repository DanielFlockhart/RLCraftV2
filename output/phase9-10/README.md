# Phase 9 curriculum and Phase 10 reinforcement learning

The dashboard role labels and navigation are already in the shared repository. The display-only [dashboard patch](dashboard-roles.patch) is retained for reference and should not be applied again. The remaining trainer patch is based on the updated dashboard.

The implementation is in [phase9-10.patch](phase9-10.patch) and the editable [workspace](workspace/). It was built from the local 17 December 2026 working files, including local edits. The patch is restricted to source, tests and documentation. The isolated copy shares installed dependencies. It is for inspection and testing only.

## Install after the active rotations finish

Workers load code from the shared repository, so applying during a rotation could mix code revisions. Wait for a saved stopping point, let active workers finish and close both control services, the dashboard and managed Minecraft servers. Keep existing worlds, data directories and checkpoints. From the original repository root in PowerShell, run the following commands in order. Stop if any command fails. If the patch check fails, reconcile any intervening edits before applying.

```powershell
git apply --check --whitespace=error output/phase9-10/phase9-10.patch
git apply --whitespace=error output/phase9-10/phase9-10.patch
npm.cmd run typecheck
npm.cmd run viewer:build
```

The viewer build installs the new guard plugin into the configured server directory. Use the existing managed server configuration for the installation that will run Phase 9. Rebuild the dashboard with the usual production build if using a compiled deployment. Restart the normal services. The dashboard, controller, worker and plugin need to run the same revision.

## Start with short runs

1. In Configuration, select inactive, saved generalists and save an agent. Use the checkpoint requirements displayed for each lesson. The 14 new scenarios bring Phase 9 to 56 runnable lessons. Curriculum version 3 keeps earlier results in history and requires fresh qualifications. Phase 7A retains its original classifier training examples.
2. Prepare the dedicated curriculum world, then try a single Diagnostic episode. Start with 9I.2 for routing or 9J.4 for portal setup. Use Evaluation for held-out gates. The controlled exercises provide targets, materials and managed portal destinations. See [curriculum details](workspace/docs/curriculum.md).
3. For Phase 10, select a saved agent with a trained neural selector and at least two compatible generalists. Leave the simulation server idle. Choose **Full game · fresh survival worlds**. The default is one world with a 100,000-step limit. Use the [short API example](workspace/docs/arbitration.md#full-survival-training) for a smaller budget. A minimal agent can test the loop but may lack skills required to progress through the game.
4. Expand the full-game results to inspect progression bonuses per world. Stone tools and iron equipment earn +0.05 each. Nether entry, the first blaze rod and stronghold discovery earn +0.10 each. End entry earns +0.20. Each milestone pays once per world, with a maximum of +0.60. Only full survival training uses these rewards.
5. Check the new candidate and its parent ID before evaluating it separately. The trainer updates the selector once per batch and leaves skills and input models frozen. It never promotes the candidate automatically. A training update does not establish a survival win or qualify a speedrun.

## Verification

The isolated plugin compiled without installation. The controller and dashboard type checks passed. All 48 targeted TypeScript tests and six Python tests passed. The separate dashboard checks also passed all 12 architecture and navigation tests. Applying the remaining trainer patch to an isolated copy of the updated working files reproduced all 33 trainer files. A controlled training test also checked that all six milestone bonuses changed the selector update without changing the win count. The regression tests cover all 56 scenarios, deterministic layouts, negative evidence checks, selector updates and simulation isolation.

Four short Phase 9 diagnostic episodes (9H.4, 9I.2, 9K.3 and 9M.4) ran on a separate loopback Paper server with copied checkpoints. All survived and missed the objectives within the 25-step limits. A separate scripted integration probe used assisted positioning and completed the Nether round trip, eye cast, End portal activation, controlled dragon encounter and return to the Overworld. It is infrastructure testing and cannot qualify an agent.

A two-world Phase 10 smoke batch used seeds 18 and 7937, unique survival generations and 24 steps per attempt. Both attempts survived in the Overworld, neither won, and one separate selector candidate was saved. No production training, promotion, full qualification or long-horizon performance test was run.
