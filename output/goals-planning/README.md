# Goals & Planning update

The implementation is in `goals-planning.patch`. It was built against the working files, including local changes, in the 15 December 2026 snapshot. The editable test copy is under `workspace/`. That copy uses the installation's Node dependencies and contains no live run data.

## Rollout after training

The Mineflayer backend revision changes. Both training rotations launch workers from the same source directory. Keep the current installation unchanged until both rotations have finished or have been intentionally stopped at a saved boundary. Close both control services before applying the patch. Avoid starting new workers from an old service after the files change.

From the original repository root, run the following in PowerShell during that maintenance window.

```powershell
git apply --check --whitespace=error output/goals-planning/goals-planning.patch
if ($LASTEXITCODE -eq 0) {
    git apply --whitespace=error output/goals-planning/goals-planning.patch
}
```

If the check detects a conflict, leave the running version intact and reconcile the listed files with newer local edits. No database migration, checkpoint rewrite, dependency installation or automatic training is required. Start fresh control services and dashboard processes after the update. Recreate any queued previews captured under the previous backend revision.

## Verification and limits

The patch was checked against the original working tree. Applying it to a disposable copy reproduced all 26 edited files. The changes cover item and operation identity, ranking, forecast inputs, uncertainty, training evidence, action verification, optional arbitration and dashboard result arrows. Follow [the workspace guide](workspace/docs/memory-planning.md) to use the preview and build linked datasets.

First test in an expendable preview world. Mining is the default pilot. Multiple skills require a separate opt-in. Movement is limited to short, level steps. The preview uses Mineflayer actions and can change the world. End-to-end Minecraft execution and gameplay improvement remain unverified. A stopped or interrupted action may have already changed inventory or a furnace.

Recorded or hybrid training requires four independent world generations with usable results. Review each split for coverage. Linked progression export needs recorded goal inputs from all four partitions. Perception links require frozen readings matching the original training observations. Existing synthetic examples cannot provide those live outcomes.

## Reverting the code

With the services stopped, use `git apply --reverse --check output/goals-planning/goals-planning.patch` before `git apply --reverse output/goals-planning/goals-planning.patch`. This only reverts source changes. Keep any new version 2 models separate from the older runtime.

SHA-256 of the patch is `430621f63f9aaaf7db7ff051ec7505324222b9fe51195a5c57ca2f431ee1ef8d`.
