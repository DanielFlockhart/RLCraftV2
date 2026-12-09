import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { storagePaths } from "../../../packages/runtime/src/settings";

// History is held in memory by the control service. Honour completed
// on-disk cleanup without restarting active training just to refresh that cache.
async function deletedHistory(
  origin: string,
  kind: "datasets" | "goal-models",
): Promise<Set<string>> {
  const root = resolve(/* turbopackIgnore: true */ process.cwd(), "../..");
  const path = resolve(
    storagePaths(process.env, root).dataDir,
    `deleted-${kind}.json`,
  );
  try {
    const record = JSON.parse(
      (await readFile(path, "utf8")).replace(/^\uFEFF/, ""),
    );
    if (record.controlOrigin !== origin || !Array.isArray(record.ids))
      return new Set();
    return new Set(
      record.ids.filter(
        (id: unknown) => typeof id === "string" && /^[a-f0-9-]{36}$/.test(id),
      ),
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Set();
    throw error;
  }
}
export const dashboardDeletedDatasets = (origin: string) =>
  deletedHistory(origin, "datasets");
export const dashboardDeletedGoalModels = (origin: string) =>
  deletedHistory(origin, "goal-models");
