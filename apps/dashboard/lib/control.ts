import {
  phaseWorker,
  pairedResults,
} from "../../../packages/runtime/src/phase-worker";
import {
  benchmark,
  type Benchmark,
  evaluationResults,
  withGameplay,
} from "../../../packages/runtime/src/phase-evaluations";
import { readCollections } from "../../../packages/runtime/src/collection";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  controlConnection,
  isLoopback,
  storagePaths,
} from "../../../packages/runtime/src/settings";

// Both Next launchers run with apps/dashboard as their working directory.
// Secrets and storage are supplied at runtime, never traced into build output.
const root = resolve(/* turbopackIgnore: true */ process.cwd(), "../..");
// Only the local dashboard can opt into the second trainer. Never accept an
// upstream address or a path to credentials from the browser.
export function miningDirectory() {
  const dir = resolve(storagePaths(process.env, root).dataDir, "parallel-3c");
  if (!existsSync(resolve(dir, "control.sqlite"))) return;
  const primary = new URL(process.env.CONTROL_URL ?? "http://127.0.0.1");
  if (isLoopback(primary.hostname)) return dir;
}

export function dashboardControlConnection(route = "", mining = false) {
  const dir = miningDirectory();
  // Agent pages, artifact links and run controls all carry the run UUID.
  // Copied historical runs belong to the live 3C controller as well.
  const run = /^(?:runs|models\/run)\/([a-f0-9-]{36})(?:\/|$)/i.exec(
    route,
  )?.[1];
  if (
    mining ||
    (dir && run && existsSync(resolve(dir, "runs", run, "config.json")))
  ) {
    if (!dir) throw Error("3C controller is not configured");
    return controlConnection({ CONTROL_PORT: "4101", DATA_DIR: dir }, root);
  }
  const main = controlConnection(process.env, root);
  if (
    isLoopback(new URL(main.origin).hostname) &&
    /^perception(?:\/|$)/.test(route) &&
    !route.endsWith("/predict") &&
    route !== "perception/recordings"
  ) {
    return phaseWorker(storagePaths(process.env, root).artifactDir) ?? main;
  }
  return main;
}

/** Local batch jobs can be published while an older control process is running.
 * Only read its own artifact store and leave all mutations to the controller. */
export function localPerceptionJobs(origin: string, known: Set<string>) {
  if (!isLoopback(new URL(origin).hostname) || new URL(origin).port !== "4100")
    return [];
  const dir = resolve(
    storagePaths(process.env, root).artifactDir,
    "perception",
  );
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((id) => {
    if (!/^[a-f0-9-]{36}$/.test(id) || known.has(id)) return [];
    try {
      const job = JSON.parse(
        readFileSync(resolve(dir, id, "job.json"), "utf8"),
      );
      if (job.id !== id || !["dataset", "model"].includes(job.kind)) return [];
      return [{ ...job, external: true }];
    } catch {
      return [];
    }
  });
}

export function localCollections(origin: string) {
  const artifacts = storagePaths(process.env, root).artifactDir;
  if (origin === phaseWorker(artifacts)?.origin)
    return readCollections(artifacts);
  if (!isLoopback(new URL(origin).hostname) || new URL(origin).port !== "4100")
    return [];
  return readCollections(storagePaths(process.env, root).artifactDir);
}

export function localProgramme(origin: string) {
  if (!isLoopback(new URL(origin).hostname) || new URL(origin).port !== "4100")
    return;
  const file = resolve(
    storagePaths(process.env, root).artifactDir,
    "phase-one",
    "queue.json",
  );
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
}

export function localPairs(
  origin: string,
  jobs: Parameters<typeof pairedResults>[1],
) {
  const dir = storagePaths(process.env, root).artifactDir;
  if (origin !== phaseWorker(dir)?.origin) return [];
  return pairedResults(dir, jobs);
}

export function localRecordings(origin: string, known: Set<string>) {
  const artifacts = storagePaths(process.env, root).artifactDir;
  if (
    !isLoopback(new URL(origin).hostname) ||
    new URL(origin).port !== "4100" ||
    !phaseWorker(artifacts)
  )
    return [];
  const rootDir = resolve(artifacts, "observations");
  return readCollections(artifacts).flatMap((c) =>
    c.sources.flatMap((id) => {
      if (!/^[0-9a-f-]{36}$/.test(id) || known.has(id)) return [];
      try {
        const r = JSON.parse(
          readFileSync(resolve(rootDir, id, "recording.json"), "utf8"),
        );
        if (
          r.id !== id ||
          r.source !== c.id ||
          !r.frames ||
          !existsSync(resolve(rootDir, id, "inputs.jsonl"))
        )
          return [];
        known.add(id);
        return [r];
      } catch {
        return [];
      }
    }),
  );
}
export function localEvaluations(
  origin: string,
  jobs: Parameters<typeof evaluationResults>[1],
  reports: Parameters<typeof evaluationResults>[2],
) {
  const dir = storagePaths(process.env, root).artifactDir;
  if (origin !== phaseWorker(dir)?.origin) return;
  const results = evaluationResults(dir, jobs, reports);
  return { ...results, jobs: withGameplay(jobs, results.gameplay) };
}
export function localFrameStores(
  origin: string,
  jobs: {
    kind: string;
    status: string;
    id: string;
    storage?: string;
    benchmark?: Benchmark;
    stage?: string;
    qualification?: { decision_thresholds?: Record<string, number> };
    schemaVersion?: number;
    rgbWidth?: number;
    worlds?: number;
  }[],
) {
  const artifacts = storagePaths(process.env, root).artifactDir;
  if (phaseWorker(artifacts)?.origin !== origin) return;
  for (const j of jobs) {
    if (
      j.stage === "2a" &&
      j.status === "completed" &&
      j.qualification &&
      !j.qualification.decision_thresholds &&
      /^[0-9a-f-]{36}$/.test(j.id)
    ) {
      try {
        // Early calibrated checkpoints stored the cutoffs only in their config.
        const config = JSON.parse(
          readFileSync(
            resolve(artifacts, "perception", j.id, "output", "config.json"),
            "utf8",
          ),
        );
        j.qualification.decision_thresholds = config.presence_thresholds;
      } catch {
        /* No saved cutoffs on older runs. */
      }
    }
    if (
      j.kind === "model" &&
      j.status === "completed" &&
      !j.benchmark &&
      /^[0-9a-f-]{36}$/.test(j.id)
    ) {
      try {
        j.benchmark = benchmark(
          JSON.parse(
            readFileSync(
              resolve(
                artifacts,
                "perception",
                j.id,
                "output",
                "evaluation.json",
              ),
              "utf8",
            ),
          ),
        );
      } catch {
        /* Older runs can lack a comparison report. */
      }
    }
    if (
      j.kind === "dataset" &&
      j.status === "completed" &&
      /^[0-9a-f-]{36}$/.test(j.id) &&
      existsSync(
        resolve(artifacts, "perception", j.id, "output", "frames.sqlite"),
      )
    ) {
      j.storage = "sqlite";
      try {
        const info = JSON.parse(
          readFileSync(
            resolve(artifacts, "perception", j.id, "output", "dataset.json"),
            "utf8",
          ),
        );
        j.schemaVersion = info.version;
        j.rgbWidth = info.rgb_width ?? 64;
        j.worlds = Object.keys(info.worlds ?? {}).length;
      } catch {
        /* The controller will publish metadata after import. */
      }
    }
  }
}
