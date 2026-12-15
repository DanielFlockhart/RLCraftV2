import { publishPhaseFile } from "../../../packages/runtime/src/phase-worker.js";
import { observationCoverage } from "../../../packages/core/src/observation-coverage.js";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import {
  benchmark,
  type Benchmark,
} from "../../../packages/runtime/src/phase-evaluations.js";
type Job = {
  benchmark?: Benchmark;
  stage?: string;
  epoch?: number;
  epochs?: number;
  width?: number;
  window?: number;
  parents?: string[];
  freeze?: boolean;
  storage?: string;
  schemaVersion?: number;
  rgbWidth?: number;
  worlds?: number;
  qualification?: {
    passed: boolean;
    thresholds: Record<string, number>;
    support?: Record<string, number>;
    decision_thresholds?: Record<string, number>;
    metrics: Record<string, number | null>;
  };
  generator?: "inventory" | "recordings";
  size?: number;
  seed?: number;
  completed?: number;
  coverage?: Record<string, number>;
  families?: Record<string, number>;
  items?: number;
  recipes?: number;
  duplicates?: number;
  counts?: Record<string, Record<string, number>>;
  profile?: string;
  testLoss?: number;
  validated?: boolean;
  id: string;
  kind: "dataset" | "model";
  status: "running" | "completed" | "failed" | "cancelled";
  createdAt: number;
  datasetId?: string;
  logs: string[];
  error?: string;
};
const uuid = z.uuid();
const datasetSchema = z
  .object({
    train: z.number().int().min(1).max(39158).default(200),
    validation: z.number().int().min(1).max(5120).default(50),
    test: z.number().int().min(1).max(5583).default(50),
  })
  .strict();
const modelSchema = z
  .object({
    datasetId: uuid,
    epochs: z.number().int().min(1).max(1000).default(5),
    batchSize: z.number().int().min(1).max(32).default(4),
    width: z.number().int().min(64).max(1024).default(256),
    height: z.number().int().min(64).max(1024).default(192),
    device: z.enum(["cpu", "cuda"]).default("cpu"),
  })
  .strict();

export class SegmentationManager {
  private jobs = new Map<string, Job>();
  private active?: { child: ChildProcess; job: Job; done: Promise<void> };
  constructor(
    private directory: string,
    private root: string,
    private python: string,
  ) {
    mkdirSync(directory, { recursive: true });
    for (const id of readdirSync(directory)) {
      if (!uuid.safeParse(id).success) continue;
      try {
        const job = JSON.parse(
          readFileSync(join(directory, id, "job.json"), "utf8"),
        ) as Job;
        if (job.status === "running") {
          job.status = "failed";
          job.error = "Control service restarted during job";
          this.save(job);
        }
        this.loadEvidence(job);
        this.jobs.set(id, job);
      } catch {
        /* Preserve unrecognised directories. */
      }
    }
  }
  private loadEvidence(job: Job) {
    if (job.status !== "completed") return;
    const file = join(
      this.directory,
      job.id,
      "output",
      job.kind === "dataset" ? "dataset.json" : "evaluation.json",
    );
    try {
      const report = JSON.parse(readFileSync(file, "utf8"));
      if (report.counts && report.profile) {
        job.counts = report.counts;
        job.profile = report.profile;
        job.generator = report.generator ?? "recordings";
        job.storage = report.storage;
        if (job.generator === "recordings") {
          job.schemaVersion = report.version;
          job.rgbWidth = report.rgb_width ?? 64;
          job.worlds = Object.keys(report.worlds ?? {}).length;
        }
        job.duplicates = report.duplicates;
        job.completed = Object.values(job.counts ?? {}).reduce(
          (n, s) => n + (s.frames ?? 0),
          0,
        );
      }
      if (report.generator === "inventory") this.inventoryProgress(job, report);
      if (Number.isFinite(report.loss)) job.testLoss = report.loss;
      if (report.comparison) job.benchmark = benchmark(report);
      if (report.comparison) job.validated = report.comparison.passed === true;
      if (report.qualification) job.qualification = report.qualification;
    } catch {
      /* Older jobs may lack evaluation metadata. */
    }
  }
  private inventoryProgress(job: Job, report: Record<string, any>) {
    for (const key of [
      "size",
      "completed",
      "coverage",
      "families",
      "items",
      "recipes",
      "duplicates",
      "counts",
      "seed",
    ] as const)
      if (report[key] != null) Object.assign(job, { [key]: report[key] });
  }
  startInventory(body: unknown) {
    if (this.active) throw Error("A perception job is already running");
    const options = z
      .object({
        size: z.number().int().min(100).max(2000000).default(500000),
        seed: z.number().int().min(0).max(2147483647).default(42),
        resume: z.uuid().optional(),
      })
      .strict()
      .parse(body);
    const id = options.resume ?? randomUUID();
    const previous = this.jobs.get(id);
    if (
      options.resume &&
      (!previous ||
        previous.generator !== "inventory" ||
        !["cancelled", "failed"].includes(previous.status) ||
        previous.size !== options.size ||
        previous.seed !== options.seed)
    )
      throw Error(
        "Resume the original interrupted dataset with matching seed and size",
      );
    return this.launch(
      id,
      "dataset",
      undefined,
      "inventory_data.py",
      [join(this.directory, id, "output"), JSON.stringify(options)],
      undefined,
      {
        generator: "inventory",
        size: options.size,
        seed: options.seed,
        completed: previous?.completed ?? 0,
        createdAt: previous?.createdAt ?? Date.now(),
      },
    );
  }
  private save(job: Job) {
    const file = join(this.directory, job.id, "job.json");
    writeFileSync(file + ".tmp", JSON.stringify(job, null, 2));
    publishPhaseFile(file + ".tmp", file);
  }
  snapshot() {
    return {
      jobs: [...this.jobs.values()].sort((a, b) => b.createdAt - a.createdAt),
    };
  }
  start(kind: "dataset" | "model", body: unknown) {
    if (this.active) throw new Error("A segmentation job is already running");
    const id = randomUUID();
    const dir = join(this.directory, id);
    const output = join(dir, "output");
    let args: string[];
    let datasetId: string | undefined;
    if (kind === "dataset") {
      const p = datasetSchema.parse(body);
      args = [
        "prepare",
        "--output-dir",
        output,
        "--train",
        String(p.train),
        "--validation",
        String(p.validation),
        "--test",
        String(p.test),
      ];
    } else {
      const p = modelSchema.parse(body);
      datasetId = p.datasetId;
      const dataset = this.jobs.get(datasetId);
      if (
        !dataset ||
        dataset.kind !== "dataset" ||
        dataset.status !== "completed"
      )
        throw new Error("Select a completed segmentation dataset");
      args = [
        "train",
        "--dataset-dir",
        join(this.directory, datasetId, "output"),
        "--output-dir",
        output,
        "--epochs",
        String(p.epochs),
        "--batch-size",
        String(p.batchSize),
        "--width",
        String(p.width),
        "--height",
        String(p.height),
        "--device",
        p.device,
      ];
    }
    return this.launch(id, kind, datasetId, "segmentation.py", args);
  }

  startPerception(
    kind: "dataset" | "model",
    body: unknown,
    worldFor: (
      id: string,
    ) => string | { world: string; capture: true } | undefined,
  ) {
    if (this.active) throw new Error("A perception job is already running");
    const id =
      kind === "model"
        ? (z.object({ resume: z.uuid().optional() }).parse(body).resume ??
          randomUUID())
        : randomUUID();
    const output = join(this.directory, id, "output");
    if (kind === "dataset") {
      const { runs, ...options } = z
        .object({
          runs: z.array(uuid).min(3).max(2000),
          profile: z.enum(["human", "structured", "instrumented"]),
          limit: z.number().int().min(1).max(2000000).default(500),
        })
        .strict()
        .parse(body);
      const sources = [...new Set(runs)].map((id) => {
        const source = worldFor(id);
        const capture = typeof source === "object";
        if (
          !source ||
          !existsSync(
            join(
              this.directory,
              "..",
              capture ? "observations" : "",
              id,
              "inputs.jsonl",
            ),
          )
        )
          throw new Error("Recording unavailable");
        return { id, world: capture ? source.world : source, capture };
      });
      if (new Set(sources.map((s) => s.world)).size < 3)
        throw new Error("Select at least three different world generations");
      return this.launch(id, kind, undefined, "perception.py", [
        output,
        JSON.stringify({ ...options, sources }),
      ]);
    }
    const options = z
      .object({
        datasetId: uuid,
        stage: z.enum(["2a", "2b", "2c", "2d", "2e", "2f", "2g"]),
        resume: z.uuid().optional(),
        parents: z.array(uuid).max(6).default([]),
        width: z
          .union([z.literal(32), z.literal(64), z.literal(128), z.literal(256)])
          .default(32),
        window: z
          .union([z.literal(3), z.literal(8), z.literal(16), z.literal(32)])
          .default(3),
        freeze: z.boolean().default(false),
        epochs: z.number().int().min(1).max(1000).default(5),
      })
      .strict()
      .parse(body);
    const previous = this.jobs.get(id);
    if (
      options.resume &&
      (!previous ||
        previous.kind !== "model" ||
        !["failed", "cancelled"].includes(previous.status) ||
        previous.stage !== options.stage ||
        previous.epochs !== options.epochs ||
        previous.width !== options.width ||
        previous.window !== options.window ||
        previous.freeze !== options.freeze ||
        previous.datasetId !== options.datasetId ||
        JSON.stringify(previous.parents) !== JSON.stringify(options.parents))
    )
      throw Error("Resume with the exact saved training configuration");
    const dataset = this.jobs.get(options.datasetId);
    if (dataset?.kind !== "dataset" || dataset.status !== "completed")
      throw new Error("Select a completed perception dataset");
    if (
      dataset.generator === "inventory" &&
      (options.stage !== "2f" || options.parents.length)
    )
      throw Error("Choose 1E with no parent for synthetic inventories");
    const coverage = observationCoverage(options.stage, dataset.counts);
    if (dataset.counts && !coverage.ready)
      throw Error(
        "Missing " + coverage.channel + " examples in one or more world splits",
      );
    const inputs = new Set<string>();
    for (const parent of options.parents) {
      const job = this.jobs.get(parent);
      if (
        job?.kind !== "model" ||
        job.status !== "completed" ||
        (job.datasetId !== dataset.id &&
          !(
            job.stage === "2f" &&
            job.datasetId &&
            this.jobs.get(job.datasetId)?.generator === "inventory" &&
            ["2f", "2d", "2g"].includes(options.stage)
          ))
      )
        throw new Error(
          "Select trained encoders on the same dataset or a synthetic inventory encoder",
        );
      for (const k of ["2d", "2g"].includes(job.stage ?? "")
        ? ["2a", "2b", "2c", "2e", "2f"]
        : [job.stage!]) {
        if (inputs.has(k))
          throw Error("Select one checkpoint per input branch");
        inputs.add(k);
      }
      if (
        ["2d", "2g"].includes(job.stage ?? "") &&
        (job.width ?? 32) !== options.width
      )
        throw Error("Fusion parent must match the selected width");
    }
    return this.launch(
      id,
      kind,
      dataset.id,
      "perception.py",
      [output, JSON.stringify(options)],
      options.stage,
      {
        epochs: options.epochs,
        createdAt: previous?.createdAt ?? Date.now(),
        epoch: previous?.epoch ?? 0,
        width: options.width,
        window: options.window,
        parents: options.parents,
        freeze: options.freeze,
      },
    );
  }

  startMemory(
    options: { datasetId?: string; stage?: string; [key: string]: unknown },
    data: unknown[],
  ) {
    if (this.active) throw Error("A memory job is already running");
    if (options.datasetId) {
      const dataset = this.jobs.get(options.datasetId);
      if (dataset?.kind !== "dataset" || dataset.status !== "completed")
        throw Error("Choose a completed memory dataset");
    }
    const id = randomUUID();
    const job = this.launch(
      id,
      options.datasetId ? "model" : "dataset",
      options.datasetId,
      "memory.py",
      [join(this.directory, id, "output"), JSON.stringify(options)],
      options.stage,
    );
    (this.active as { child: ChildProcess } | undefined)?.child.stdin
      ?.on("error", () => {})
      .end(JSON.stringify(data));
    return job;
  }
  private launch(
    id: string,
    kind: Job["kind"],
    datasetId: string | undefined,
    script: string,
    args: string[],
    stage?: string,
    details: Partial<Job> = {},
  ) {
    const dir = join(this.directory, id);
    if (!this.jobs.has(id)) mkdirSync(dir, { recursive: false });
    if (script === "perception.py" && kind === "dataset") {
      writeFileSync(join(dir, "sources.json"), args[1]);
      args[1] = JSON.stringify({ manifest: true });
    }
    const job: Job = {
      id,
      kind,
      stage,
      datasetId,
      status: "running",
      createdAt: Date.now(),
      logs: [],
      ...details,
    };
    this.jobs.set(id, job);
    this.save(job);
    const child = spawn(
      this.python,
      ["-u", join(this.root, "scripts/learning", script), ...args],
      {
        cwd: this.root,
        windowsHide: true,
        env: { ...process.env, PYTHONUNBUFFERED: "1" },
      },
    );
    const append = (chunk: Buffer) => {
      if (script === "inventory_data.py") {
        try {
          this.inventoryProgress(
            job,
            JSON.parse(
              readFileSync(join(dir, "output", "progress.json"), "utf8"),
            ),
          );
        } catch {
          /* No committed batch yet. */
        }
      }
      if (script === "perception.py" && job.kind === "dataset") {
        try {
          const progress = JSON.parse(
            readFileSync(join(dir, "output", "progress.json"), "utf8"),
          );
          job.counts = progress.counts;
          job.completed = progress.completed;
          job.duplicates = progress.duplicates;
        } catch {
          /* The first source may still be loading. */
        }
      }
      if (script === "perception.py" && job.kind === "model") {
        for (const line of chunk.toString().split(/\r?\n/)) {
          try {
            const { epoch } = JSON.parse(line);
            if (Number.isInteger(epoch)) job.epoch = epoch;
          } catch {
            /* A log line isn't necessarily a metric. */
          }
        }
      }
      job.logs = [
        ...job.logs,
        ...chunk.toString().split(/\r?\n/).filter(Boolean),
      ].slice(-100);
      this.save(job);
    };
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    let finish!: () => void;
    const done = new Promise<void>((resolve) => {
      finish = resolve;
    });
    this.active = { child, job, done };
    child.on("error", (error) => {
      job.error = error.message;
    });
    child.on("close", (code) => {
      if (job.status === "running") {
        job.status = code === 0 ? "completed" : "failed";
        if (code !== 0) job.error ||= `Process exited with code ${code}`;
      }
      if (script === "perception.py" || script === "inventory_data.py")
        this.loadEvidence(job);
      this.save(job);
      this.active = undefined;
      finish();
    });
    return job;
  }
  private probe?: ChildProcess;
  async predict(id: string, frames: unknown[], memory = false) {
    uuid.parse(id);
    const job = this.jobs.get(id);
    if (!job?.stage || job.status !== "completed")
      throw new Error(
        memory
          ? "Choose a completed memory model"
          : "Choose a completed perception model",
      );
    if (this.probe) throw new Error("A prediction is already running");
    const child = spawn(
      this.python,
      [
        "-u",
        join(
          this.root,
          memory
            ? "scripts/learning/memory.py"
            : "scripts/learning/perception.py",
        ),
        join(this.directory, id, "output"),
        JSON.stringify({ predict: true }),
      ],
      { cwd: this.root, windowsHide: true, timeout: 12000 },
    );
    this.probe = child;
    try {
      return await new Promise<unknown>((accept, reject) => {
        let result = "",
          error = "";
        child.stdout.on("data", (chunk) => {
          result += chunk;
        });
        child.stderr.on("data", (chunk) => {
          error = (error + chunk).slice(-1000);
        });
        child.on("error", reject);
        child.stdin.on("error", reject);
        child.on("close", (code) => {
          if (code !== 0)
            return reject(
              new Error(
                error.trim().split("\n").at(-1) || "Prediction timed out",
              ),
            );
          try {
            accept(JSON.parse(result));
          } catch (err) {
            reject(err);
          }
        });
        child.stdin.end(JSON.stringify(frames));
      });
    } finally {
      this.probe = undefined;
    }
  }
  cancel(id: string) {
    uuid.parse(id);
    if (!this.active || this.active.job.id !== id)
      throw new Error("Job is not running");
    this.active.job.status = "cancelled";
    this.save(this.active.job);
    this.active.child.kill();
    return this.active.job;
  }
  artifact(id: string, file: string) {
    uuid.parse(id);
    if (
      !this.jobs.has(id) ||
      ![
        "config.json",
        "dataset.json",
        "evaluation.json",
        "history.jsonl",
        "checkpoint.pt",
        "inventory.sqlite",
        "frames.sqlite",
        "registry.json",
      ].includes(file)
    )
      throw new Error("Artifact not found");
    if (
      (file === "inventory.sqlite" || file === "frames.sqlite") &&
      this.jobs.get(id)?.status !== "completed"
    )
      throw Error("Wait for generation to finish");
    const path = join(this.directory, id, "output", file);
    if (!existsSync(path)) throw new Error("Artifact not found");
    return path;
  }
  async close() {
    this.probe?.kill();
    if (this.active) {
      this.active.job.status = "failed";
      this.active.job.error = "Control service stopped";
      this.active.child.kill();
      await this.active.done;
    }
  }
}
