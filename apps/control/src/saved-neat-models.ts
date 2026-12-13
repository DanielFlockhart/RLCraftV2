import { rm } from "node:fs/promises";
import { resolve } from "node:path";

const savedFiles = ["combat-commit.json", "combat-backup-0.json", "combat-backup-1.json",
  "combat-backup-2.json", "checkpoint.json", "models.json", "models-detail.json"] as const;

export async function clearSavedNeatModels(artifactDir: string, runIds: string[]) {
  let removedFiles = 0;
  for (const runId of runIds) {
    if (!/^[a-f0-9-]{36}$/i.test(runId)) throw new Error("Invalid training run ID");
    for (const file of savedFiles) {
      try {
        await rm(resolve(artifactDir, runId, file));
        removedFiles++;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
  }
  return { runs: runIds.length, removedFiles };
}
