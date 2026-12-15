import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
export type CollectionJob = {
  id: string;
  status:
    | "starting"
    | "collecting"
    | "completed"
    | "paused"
    | "pausing"
    | "failed"
    | "interrupted";
  target: number;
  frames: number;
  masks: number;
  worlds: number;
  sources: string[];
  families: Record<string, number>;
  updatedAt: number;
  startedAt?: number;
  message: string;
};
export function readCollections(artifacts: string) {
  const folder = join(artifacts, "collection");
  if (!existsSync(folder)) return [];
  const jobs: CollectionJob[] = [];
  for (const id of readdirSync(folder)) {
    if (!/^[a-f0-9-]{36}$/.test(id)) continue;
    try {
      const { pid, ...job } = JSON.parse(
        readFileSync(join(folder, id, "progress.json"), "utf8"),
      );
      if (job.id !== id || !Array.isArray(job.sources)) continue;
      const plan = join(folder, id, "plan.json");
      if (existsSync(plan)) job.startedAt = statSync(plan).mtimeMs;
      if (["starting", "collecting"].includes(job.status)) {
        if (existsSync(join(folder, id, "pause"))) job.status = "pausing";
        if (Number.isSafeInteger(pid) && pid > 0) {
          try {
            process.kill(pid, 0);
          } catch (e) {
            if ((e as NodeJS.ErrnoException).code === "ESRCH") {
              job.status = "interrupted";
              job.message =
                "Worker exited. Resume from the last complete scene.";
            }
          }
        }
      }
      jobs.push(job);
    } catch {
      /* Ignore unpublished batches. */
    }
  }
  return jobs.sort((a, b) => b.updatedAt - a.updatedAt);
}
