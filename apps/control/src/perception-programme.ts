import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { publishPhaseFile } from "../../../packages/runtime/src/phase-worker.js";
import { join } from "node:path";
import { z } from "zod";
import {
  trainingOrder,
  type Programme,
  type ProgrammeStep,
} from "../../../packages/core/src/perception-programme.js";
import { observationCoverage } from "../../../packages/core/src/observation-coverage.js";
import { readCollections } from "../../../packages/runtime/src/collection.js";
import type { SegmentationManager } from "./segmentation.js";
import type { GoalModelManager } from "./goal-models.js";
import type { DatasetManager } from "./datasets.js";

const options = z
  .object({
    collectionId: z.uuid().optional(),
    datasetId: z.uuid().optional(),
    epochs: z.number().int().min(1).max(1000).default(5),
    compare: z.boolean().default(false),
  })
  .strict();
export class PerceptionProgramme {
  private state?: Programme;
  private directory: string;
  private file: string;
  constructor(
    private artifacts: string,
    private manager: SegmentationManager,
    private world: (
      id: string,
    ) => string | { world: string; capture: true } | undefined,
    private progression?: {
      goals: GoalModelManager;
      datasets: Pick<DatasetManager, "snapshot">;
    },
  ) {
    this.directory = join(artifacts, "phase-one");
    this.file = join(this.directory, "queue.json");
    if (existsSync(this.file))
      this.state = JSON.parse(readFileSync(this.file, "utf8"));
  }
  snapshot() {
    return this.state;
  }
  private save() {
    if (!this.state) return;
    this.state.updatedAt = Date.now();
    mkdirSync(this.directory, { recursive: true });
    const data = JSON.stringify(this.state);
    for (const file of [
      this.file,
      join(this.directory, this.state.id + ".json"),
    ]) {
      writeFileSync(file + ".tmp", data);
      publishPhaseFile(file + ".tmp", file);
    }
  }
  private message(status: Programme["status"], message: string) {
    if (
      this.state &&
      (this.state.message !== message || this.state.status !== status)
    ) {
      Object.assign(this.state, { status, message });
      this.save();
    }
  }
  start(body: unknown) {
    if (
      this.state &&
      ["running", "paused", "waiting", "pausing"].includes(this.state.status)
    )
      throw Error(
        "A queue already exists. Resume or finish the existing queue.",
      );
    const spec = options.parse(body);
    if (!!spec.datasetId === !!spec.collectionId)
      throw Error("Choose one recorded dataset or collection");
    const { jobs } = this.manager.snapshot();
    if (
      spec.datasetId &&
      !jobs.some(
        (j) =>
          j.kind === "dataset" &&
          j.id === spec.datasetId &&
          j.status === "completed" &&
          j.generator !== "inventory",
      )
    )
      throw Error("Choose a completed observation dataset");
    if (
      spec.collectionId &&
      !readCollections(this.artifacts).some((j) => j.id === spec.collectionId)
    )
      throw Error("Collection not found");
    const steps = trainingOrder(spec.compare);
    if (spec.collectionId)
      steps.unshift({
        key: "prepare",
        label: "Prepare world splits",
        status: "pending",
      });
    const inventory = jobs.find(
      (j) =>
        j.status === "completed" &&
        j.stage === "2f" &&
        j.qualification?.passed &&
        jobs.some((d) => d.generator === "inventory" && j.datasetId === d.id),
    );
    if (!inventory) {
      const data = jobs.find(
        (j) => j.generator === "inventory" && j.status === "completed",
      );
      if (!data)
        steps.unshift({
          key: "generate",
          label: "Generate inventories",
          status: "pending",
        });
      steps.splice(data ? 0 : 1, 0, {
        key: "synthetic",
        label: "1E · Synthetic pre-training",
        stage: "2f",
        status: "pending",
      });
    }
    let goalId: string | undefined;
    if (this.progression) {
      const { goals, datasets } = this.progression;
      const saved = goals
        .snapshot()
        .jobs.find(
          (j) =>
            j.stageId === "phase1b" &&
            ["running", "completed"].includes(j.status),
        );
      const available = datasets
        .snapshot()
        .jobs.find(
          (j) =>
            j.status === "completed" &&
            j.generatorId === "progression" &&
            j.artifacts.includes("train.jsonl"),
        );
      goalId = saved?.id;
      if (!goalId && available)
        goalId = goals.start({
          datasetId: available.id,
          parameters: {
            network: "state",
            epochs: 10,
            batchSize: 1024,
            seed: 42,
            balance: "off",
          },
        }).id;
    }
    this.state = {
      id: randomUUID(),
      status: "running",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      epochs: spec.epochs,
      collectionId: spec.collectionId,
      datasetId: spec.datasetId,
      steps,
      inventoryId: inventory?.id,
      goalId,
      message: "Starting training queue",
    };
    this.save();
    this.tick();
    return this.state;
  }
  pause() {
    const s = this.state;
    if (!s || !["running", "waiting"].includes(s.status))
      throw Error("No active queue");
    const step = s.steps.find((v) => v.status === "running");
    if (
      step?.jobId &&
      this.manager
        .snapshot()
        .jobs.some((j) => j.id === step.jobId && j.status === "running")
    ) {
      this.manager.cancel(step.jobId);
      step.status = "pending";
      if (step.key === "prepare") delete step.jobId;
    }
    this.message(
      "paused",
      "Paused. Resume from the last committed epoch or inventory batch.",
    );
    return s;
  }
  resume() {
    const s = this.state;
    if (!s || !["paused", "failed"].includes(s.status))
      throw Error("Choose a suspended queue");
    for (const step of s.steps)
      if (step.status === "failed") {
        step.status = "pending";
        delete step.message;
        if (step.key === "prepare") delete step.jobId;
      }
    this.message("running", "Resuming training");
    this.tick();
    return s;
  }
  tick() {
    const s = this.state;
    if (!s || !["running", "waiting"].includes(s.status)) return;
    const { jobs } = this.manager.snapshot();
    const lookup = (key: string) => s.steps.find((v) => v.key === key)?.jobId;
    let step: ProgrammeStep | undefined;
    try {
      for (step of s.steps) {
        if (["completed", "skipped"].includes(step.status)) continue;
        const job = jobs.find((j) => j.id === step!.jobId);
        if (job?.status === "completed") {
          step.status = "completed";
          if (step.key === "prepare") s.datasetId = job.id;
          if (step.key === "synthetic") s.inventoryId = job.id;
          this.save();
          continue;
        }
        if (job?.status === "running") return;
        if (job && step.status === "running") {
          if (
            job.error?.includes("restarted") ||
            job.error?.includes("service stopped")
          ) {
            step.status = "pending";
            if (step.key === "prepare") delete step.jobId;
          } else
            throw Error(job.logs.at(-1) ?? job.error ?? "Training interrupted");
        }
        if (jobs.some((j) => j.status === "running"))
          return this.message(
            "waiting",
            "Waiting for the current perception job",
          );
        let next;
        if (step.key === "generate") {
          next = this.manager.startInventory({ resume: step.jobId });
        } else if (step.key === "prepare") {
          const c = readCollections(this.artifacts).find(
            (v) => v.id === s.collectionId,
          );
          if (!c) throw Error("Collection unavailable");
          if (c.status !== "completed")
            return this.message(
              "waiting",
              "Collection " +
                c.status +
                " · " +
                c.frames +
                " / " +
                c.target +
                " frames",
            );
          next = this.manager.startPerception(
            "dataset",
            {
              profile: "instrumented",
              runs: c.sources,
              limit: Math.min(c.target, 2000000),
            },
            this.world,
          );
        } else {
          const synthetic = step.key === "synthetic";
          const d = synthetic
            ? (lookup("generate") ??
              jobs.find(
                (j) => j.generator === "inventory" && j.status === "completed",
              )?.id)
            : s.datasetId;
          const data = jobs.find((j) => j.id === d);
          if (!data || !step.stage) throw Error("Dataset unavailable");
          if (!observationCoverage(step.stage, data.counts).ready) {
            step.status = "skipped";
            step.message = "Required examples missing in at least one split";
            this.save();
            continue;
          }
          const parents = (step.parents ?? [])
            .map(lookup)
            .filter((v): v is string => !!v);
          if (step.key === "inventory" && s.inventoryId)
            parents.push(s.inventoryId);
          if (step.parents?.length && parents.length < step.parents.length) {
            step.status = "skipped";
            step.message = "Parent encoder unavailable";
            this.save();
            continue;
          }
          next = this.manager.startPerception(
            "model",
            {
              stage: step.stage,
              datasetId: d,
              parents,
              epochs: synthetic ? 12 : s.epochs,
              resume: step.jobId,
              freeze: !!step.freeze,
              width: step.width ?? 32,
              window: step.window ?? 3,
            },
            this.world,
          );
        }
        step.jobId = next.id;
        step.status = "running";
        s.message = step.label;
        s.status = "running";
        this.save();
        return;
      }
      const missing = s.steps.filter((v) => v.status === "skipped").length;
      this.message(
        "completed",
        missing
          ? missing +
              " steps skipped. Collect missing channels before qualification."
          : "Training jobs finished. Review qualification results.",
      );
    } catch (e) {
      if (step) {
        step.status = "failed";
        step.message = String(e);
      }
      this.message("failed", String(e));
    }
  }
}
