import { createHash, randomUUID } from "node:crypto";
import {
  appendFile,
  copyFile,
  link,
  open,
  readFile,
  stat,
  writeFile,
} from "node:fs/promises";
import { resolve } from "node:path";
import type { Metric, Run } from "@mlcraft/core";
import type { Store } from "./store.js";
import { publishPhase3Checkpoint } from "./phase3-checkpoint.js";

const files = [
  "combat-trials.jsonl",
  "interaction-trials.jsonl",
  "skill-results.jsonl",
  "metrics.jsonl",
  "evolution.jsonl",
  "episodes.jsonl",
] as const;
type FileName = (typeof files)[number];
type Entry = { offset: number; text: string };
type Commit = {
  runId: string;
  episode: number;
  digest: string;
  temporary: string;
  logs: Partial<Record<FileName, Entry>>;
};
const digest = (data: Buffer | string) =>
  createHash("sha256").update(data).digest("hex");
async function length(path: string) {
  try {
    return (await stat(path)).size;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return 0;
  }
}

// A worker is the sole writer until it exits. Publish the small intent before
// replacing the checkpoint, so a failed rename cannot orphan a scored batch.
export async function stageCombatCommit(
  dir: string,
  checkpoint: Record<string, unknown>,
  metrics: Metric[],
  episodeRow: string,
) {
  const trial = metrics.find((m) => m.kind === "combat-trial")!;
  const evolution = metrics.find((m) => m.kind === "evolution");
  const { runId, episode } = trial;
  if (!trial.combat || JSON.parse(episodeRow).episode !== episode)
    throw Error("Inconsistent combat episode");
  const lines: Partial<Record<FileName, string>> = {
    "combat-trials.jsonl":
      JSON.stringify({ episode, at: trial.at, ...trial.combat }) + "\n",
    "metrics.jsonl": metrics.map((m) => JSON.stringify(m) + "\n").join(""),
    "episodes.jsonl": episodeRow,
  };
  if (evolution)
    lines["evolution.jsonl"] =
      JSON.stringify({ runId, episode, at: evolution.at, ...evolution.neat }) +
      "\n";
  return stageNeatCommit(dir, checkpoint, runId, episode, lines);
}

export function stageSkillCommit(
  dir: string,
  checkpoint: Record<string, unknown>,
  metric: Metric,
  trial: string,
  results: string,
  evolution?: string,
  timing?: { serializationMs: number },
) {
  const { runId, episode } = metric;
  if (
    !metric.interaction ||
    metric.kind !== "interaction-trial" ||
    JSON.parse(trial).episode !== episode ||
    !results.trim()
  )
    throw Error("Inconsistent skill episode");
  return stageNeatCommit(dir, checkpoint, runId, episode, {
    "interaction-trials.jsonl": trial,
    "skill-results.jsonl": results,
    "metrics.jsonl": JSON.stringify(metric) + "\n",
    "evolution.jsonl": evolution,
    "episodes.jsonl":
      JSON.stringify({ runId, episode, at: metric.at, ...metric.interaction }) +
      "\n",
  }, timing);
}

async function stageNeatCommit(
  dir: string,
  checkpoint: Record<string, unknown>,
  runId: string,
  episode: number,
  lines: Partial<Record<FileName, string>>,
  timing?: { serializationMs: number },
) {
  if (
    checkpoint.runId !== runId ||
    checkpoint.episode !== episode ||
    checkpoint.kind !== "neat-rl" ||
    !checkpoint.resumeState ||
    !Array.isArray(checkpoint.population) ||
    !checkpoint.population.length
  )
    throw Error(
      lines["combat-trials.jsonl"]
        ? "Inconsistent combat episode"
        : "Inconsistent skill episode",
    );
  const logs: Commit["logs"] = {};
  for (const file of files)
    if (lines[file])
      logs[file] = {
        offset: await length(resolve(dir, file)),
        text: lines[file],
      };
  const temporary = "checkpoint." + randomUUID() + ".tmp";
  const started = timing && performance.now();
  const data = JSON.stringify(checkpoint);
  if (timing && started !== undefined) timing.serializationMs = performance.now() - started;
  const commit: Commit = {
    runId,
    episode,
    temporary,
    digest: digest(data),
    logs,
  };
  await writeFile(resolve(dir, temporary), data, { flag: "wx", flush: true });
  const pending = resolve(dir, temporary + ".intent");
  await writeFile(pending, JSON.stringify(commit), { flag: "wx", flush: true });
  await publishPhase3Checkpoint(pending, resolve(dir, "combat-commit.json"));
  return commit;
}

async function snapshot(source: string, destination: string) {
  const tmp = destination + "." + randomUUID() + ".tmp";
  try {
    await link(source, tmp);
  } catch (error) {
    if (
      !["ENOTSUP", "EPERM", "EXDEV", "ENOSYS"].includes(
        (error as NodeJS.ErrnoException).code ?? "",
      )
    )
      throw error;
    await copyFile(source, tmp);
  }
  await publishPhase3Checkpoint(tmp, destination);
}

export async function finishCombatCommit(
  dir: string,
  commit: Commit,
  recovering = false,
) {
  const { episode, temporary, logs } = commit;
  if (
    !Number.isSafeInteger(episode) ||
    episode < 1 ||
    !/^checkpoint\.[a-f0-9-]{36}\.tmp$/.test(temporary)
  )
    throw Error("Invalid combat commit");
  const path = resolve(dir, "checkpoint.json"),
    staged = resolve(dir, temporary);
  const backup = resolve(dir, "combat-backup-" + (episode % 3) + ".json");
  if (!recovering) {
    await publishPhase3Checkpoint(staged, path);
    await snapshot(path, backup);
  } else {
    const matches = async (p: string) =>
      (await length(p)) > 0 && digest(await readFile(p)) === commit.digest;
    if (!(await matches(path))) {
      if (await matches(staged)) await publishPhase3Checkpoint(staged, path);
      else if (await matches(backup)) await snapshot(backup, path);
      else
        throw Error(
          "No intact copy of combat checkpoint " +
            episode +
            ". Preserved the earlier snapshots.",
        );
    }
    if (!(await matches(backup))) await snapshot(path, backup);
  }
  for (const file of files) {
    const entry = logs[file];
    if (!entry) continue;
    const dest = resolve(dir, file),
      bytes = Buffer.from(entry.text);
    const written = (await length(dest)) - entry.offset;
    if (written < 0 || (written > bytes.length && file !== "metrics.jsonl"))
      throw Error("Unexpected combat log length for " + file);
    if (written) {
      const handle = await open(dest, "r");
      try {
        const actual = Buffer.alloc(Math.min(written, bytes.length));
        const read = await handle.read(actual, 0, actual.length, entry.offset);
        if (
          read.bytesRead !== actual.length ||
          !bytes.subarray(0, actual.length).equals(actual)
        )
          throw Error(
            "Conflicting combat log at episode " + episode + " in " + file,
          );
      } finally {
        await handle.close();
      }
    }
    if (written < bytes.length)
      await appendFile(dest, bytes.subarray(written), { flush: true });
  }
}

// Call only after the worker is gone. Replay is also safe after a crash
// between two appends, or between disk publication and the final IPC event.
export async function reconcileCombat(
  root: string,
  run: Run,
  store: Pick<Store, "metrics" | "metric" | "saveRun">,
) {
  if (
    !["pvp", "skill"].includes(run.spec.stage) ||
    run.spec.component !== "pipeline"
  )
    return;
  const dir = resolve(root, run.id),
    intent = resolve(dir, "combat-commit.json");
  if (!(await length(intent))) return;
  const commit: Commit = JSON.parse(await readFile(intent, "utf8"));
  if (
    commit.runId !== run.id ||
    commit.episode > run.spec.episodes ||
    !commit.logs["metrics.jsonl"] ||
    (run.spec.stage === "skill"
      ? !commit.logs["interaction-trials.jsonl"] ||
        !commit.logs["skill-results.jsonl"]
      : !commit.logs["combat-trials.jsonl"]) ||
    !commit.logs["episodes.jsonl"]
  )
    throw Error("Combat recovery identity mismatch");
  await finishCombatCommit(dir, commit, true);
  const saved = store.metrics(run.id, 512);
  for (const line of commit.logs["metrics.jsonl"]!.text.trim().split("\n")) {
    const metric: Metric = JSON.parse(line);
    if (metric.runId !== run.id || metric.episode !== commit.episode)
      throw Error("Combat metric identity mismatch");
    if (
      !saved.some((m) => m.episode === metric.episode && m.kind === metric.kind)
    )
      store.metric(metric);
  }
  run.episode = commit.episode;
  run.progress = run.episode / run.spec.episodes;
  store.saveRun(run);
  return commit.episode;
}
