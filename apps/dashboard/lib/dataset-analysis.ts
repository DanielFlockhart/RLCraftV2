import { Worker } from "node:worker_threads";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { resolve } from "node:path";
import type { DatasetSnapshot } from "@mlcraft/core";
import { storagePaths } from "../../../packages/runtime/src/settings";
import { dashboardControlConnection } from "./control";
import { dashboardDeletedDatasets } from "./deleted-datasets";
import type { AnalysisReport, AnalysisState } from "./dataset-analysis-types";

const root = resolve(/* turbopackIgnore: true */ process.cwd(), "../..");
const version = 1;
type Task = { state: AnalysisState; worker?: Worker; key: string };
const globalStore = globalThis as typeof globalThis & {
  datasetAnalysisTasks?: Map<string, Task>;
};
const tasks = (globalStore.datasetAnalysisTasks ??= new Map());
export async function datasetAnalysis(
  id: string,
  start: boolean,
): Promise<AnalysisState> {
  if (
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id)
  )
    throw new Error("Invalid dataset ID");
  const { origin, token } = dashboardControlConnection();
  if ((await dashboardDeletedDatasets(origin)).has(id)) {
    tasks.delete(id);
    throw new Error("This dataset has been deleted");
  }
  async function fetchJson(path: string) {
    const res = await fetch(`${origin}/${path}`, {
      headers: { authorization: `Bearer ${token}` },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`Dataset unavailable (${res.status})`);
    return res.json();
  }
  const snapshot: DatasetSnapshot = await fetchJson("datasets");
  const job = snapshot.jobs.find((entry) => entry.id === id);
  if (!job) throw new Error("Dataset not found");
  const { logs: _logs, ...publicJob } = job;
  if (job.status !== "completed")
    return {
      status: "idle",
      job: publicJob,
      scanned: 0,
      total: 0,
      error: "Analysis is available once this dataset finishes successfully.",
    };
  const metadata = await fetchJson(`datasets/${id}/artifacts/metadata.json`);
  const key = createHash("sha256")
    .update(
      JSON.stringify({
        version,
        origin,
        id,
        hash: job.sourceHash,
        splits: metadata.split_hashes,
        finished: job.finishedAt,
      }),
    )
    .digest("hex");
  const existing = tasks.get(id);
  if (existing?.key === key && (!start || existing.state.status !== "failed"))
    return existing.state;
  const directory = resolve(
    storagePaths(process.env, root).dataDir,
    "dataset-analytics",
  );
  const cachePath = resolve(directory, `${key}.json`);
  const total = Object.values(metadata.split_sizes ?? {}).reduce<number>(
    (sum, count) => sum + Number(count),
    0,
  );
  const state: AnalysisState = {
    status: "idle",
    job: publicJob,
    scanned: 0,
    total,
  };
  try {
    const report: AnalysisReport = JSON.parse(
      await readFile(cachePath, "utf8"),
    );
    if (report.version === version && report.dataset_id === id) {
      state.status = "completed";
      state.scanned = total;
      state.report = report;
      tasks.set(id, { key, state });
      return state;
    }
  } catch {}
  if (!start) return state;
  if ([...tasks.values()].some((task) => task.state.status === "running"))
    throw new Error(
      "Another dataset is being analysed. Wait for it to finish before starting this one.",
    );
  state.status = "running";
  const task: Task = { key, state };
  tasks.set(id, task);
  try {
    const worker = new Worker(
      resolve(/* turbopackIgnore: true */ root, "scripts/datasets/analyse.mjs"),
      { workerData: { origin, token, job, metadata }, execArgv: [] },
    );
    task.worker = worker;
    worker.on("message", async (message) => {
      if (message.type === "progress")
        Object.assign(state, {
          scanned: message.scanned,
          split: message.split,
          split_rows: message.split_rows,
        });
      if (message.type === "failed") {
        state.status = "failed";
        state.error = message.error;
      }
      if (message.type === "complete") {
        state.report = message.report;
        state.status = "completed";
        try {
          await mkdir(directory, { recursive: true });
          await writeFile(`${cachePath}.tmp`, JSON.stringify(message.report));
          await rename(`${cachePath}.tmp`, cachePath);
        } catch {
          /* The in-memory report remains available if the disk cache is unavailable. */
        }
      }
    });
    worker.on("error", (error) => {
      state.status = "failed";
      state.error = error.message;
    });
    worker.on("exit", () => {
      task.worker = undefined;
      if (state.status === "running") {
        state.status = "failed";
        state.error = "Analysis worker stopped before completing the report.";
      }
    });
  } catch (error) {
    state.status = "failed";
    state.error = (error as Error).message;
  }
  return state;
}
