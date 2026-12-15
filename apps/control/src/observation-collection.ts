import { randomUUID } from "node:crypto";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  MOTOR_TRIALS_PER_EVOLUTION,
  playerTrialPlan,
} from "../../../packages/core/src/motor.js";
import type { AgentInputFrame, Run, RunSpec } from "@mlcraft/core";

const channels = [
  "vision.rgb",
  "world.blocks",
  "self.pose",
  "self.vitals",
  "self.inventory",
  "entities.visible",
  "audio.capture",
];
export type Recording = {
  id: string;
  world: string;
  backend: string;
  stage: string;
  frames?: number;
  channels?: string[];
  source?: string;
};
export function recordableEpisode(spec: RunSpec, episode: number) {
  if (spec.curriculum)
    return (
      spec.curriculum.heldOut === false && !spec.curriculum.fineTuneSelector
    );
  if (spec.component === "evaluation") return false;
  if (spec.stage !== "skill" && spec.stage !== "pvp") return true;
  return (
    playerTrialPlan(spec, episode).scenario !== MOTOR_TRIALS_PER_EVOLUTION - 1
  );
}
export function eligible(run?: Run) {
  return (
    !!run?.world?.generationId &&
    run.spec.mode === "minecraft" &&
    (run.spec.curriculum
      ? run.spec.curriculum.heldOut === false &&
        !run.spec.curriculum.fineTuneSelector
      : run.spec.component !== "evaluation")
  );
}
export function hasJournal(root: string, id: string) {
  try {
    return statSync(join(root, id, "inputs.jsonl")).size > 0;
  } catch {
    return false;
  }
}
export function observationCollection(root: string) {
  const folder = join(root, "observations");
  const saved = new Map<string, Recording>();
  if (existsSync(folder))
    for (const id of readdirSync(folder)) {
      if (!/^[0-9a-f-]{36}$/.test(id) || !hasJournal(folder, id)) continue;
      try {
        const info: Recording = JSON.parse(
          readFileSync(join(folder, id, "recording.json"), "utf8"),
        );
        if (info.id === id && info.frames && info.world) saved.set(id, info);
      } catch {
        /* Ignore unfinished recordings after a restart. */
      }
    }
  let busy = false;
  async function capture(
    run: Run,
    username: string,
    observe: () => Promise<AgentInputFrame>,
    valid: () => boolean,
    count = 20,
  ) {
    if (busy) throw Error("A recording is already in progress");
    if (
      !eligible(run) ||
      run.status !== "running" ||
      !valid() ||
      !recordableEpisode(run.spec, run.episode + 1)
    )
      throw Error(
        "Choose a live Minecraft practice or training run with a world generation",
      );
    busy = true;
    try {
      const id = randomUUID(),
        dir = join(folder, id);
      let frames = 0,
        bytes = 0,
        lastTick = -1,
        lastAt = -1;
      const ready = new Set<string>();
      for (let i = 0; i < count && valid(); i++) {
        if (i) await delay(200);
        if (!valid()) break;
        const sample = await observe();
        if (!valid()) break;
        if (sample.tick <= lastTick || sample.at <= lastAt) continue;
        const selected = Object.fromEntries(
          channels
            .filter((k) => sample.channels[k]?.status === "ready")
            .map((k) => [k, sample.channels[k]]),
        );
        if (!Object.keys(selected).some((k) => k !== "self.pose")) continue;
        const frame = {
          schemaVersion: sample.schemaVersion,
          sequence: sample.sequence,
          tick: sample.tick,
          at: sample.at,
          channels: selected,
        };
        const line =
          JSON.stringify({
            username,
            episode: run.episode,
            phase: "before",
            frame,
          }) + "\n";
        bytes += Buffer.byteLength(line);
        if (bytes > 32 * 1024 * 1024) break;
        if (!frames) await mkdir(dir, { recursive: true });
        await appendFile(join(dir, "inputs.jsonl"), line);
        frames++;
        lastTick = sample.tick;
        lastAt = sample.at;
        Object.keys(selected).forEach((k) => ready.add(k));
      }
      if (!frames)
        throw Error(
          "No compatible frames captured. Check enabled channels, active episode and frame size.",
        );
      const info: Recording = {
        id,
        world: run.world!.generationId,
        source: run.id,
        stage: run.spec.stage,
        backend: run.spec.backend ?? "minecraft",
        frames,
        channels: [...ready],
      };
      await writeFile(join(dir, "recording.json"), JSON.stringify(info));
      saved.set(id, info);
      return info;
    } finally {
      busy = false;
    }
  }
  function find(id: string) {
    if (!/^[a-f0-9-]{36}$/.test(id) || !hasJournal(folder, id)) return;
    try {
      const entry: Recording = JSON.parse(
        readFileSync(join(folder, id, "recording.json"), "utf8"),
      );
      if (entry.id === id && entry.frames && entry.world) {
        saved.set(id, entry);
        return entry;
      }
    } catch {
      /* A recording may still be in progress. */
    }
  }
  function list() {
    if (existsSync(folder))
      for (const id of readdirSync(folder)) if (!saved.has(id)) find(id);
    return [...saved.values()].reverse();
  }
  return { capture, saved, find, list };
}
