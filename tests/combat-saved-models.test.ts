import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clearCombatSavedModels } from "../apps/control/src/combat-saved-models.js";

test("clearing combat models removes checkpoints and model snapshots but keeps training history", async () => {
  const root = mkdtempSync(join(tmpdir(), "combat-saved-models-"));
  const id = "00000000-0000-4000-8000-000000000123";
  try {
    const dir = join(root, id);
    mkdirSync(dir);
    for (const file of ["checkpoint.json", "models.json", "models-detail.json", "evolution.jsonl", "combat-backup-0.json","combat-commit.json"])
      writeFileSync(join(dir, file), "{}");
    assert.deepEqual(await clearCombatSavedModels(root, [id]), { runs: 1, removedFiles: 5 });
    for (const file of ["checkpoint.json", "models.json", "models-detail.json"])
      assert.equal(existsSync(join(dir, file)), false);
    assert.equal(existsSync(join(dir, "evolution.jsonl")), true);
    assert.deepEqual(await clearCombatSavedModels(root, [id]), { runs: 1, removedFiles: 0 });
    await assert.rejects(clearCombatSavedModels(root, ["../not-a-run"]));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
