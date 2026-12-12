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

type Job = {
  stage?: string;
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
        this.jobs.set(id, job);
      } catch {
        /* Preserve unrecognised directories. */
      }
    }
  }
  private save(job: Job) {
    writeFileSync(
      join(this.directory, job.id, "job.json"),
      JSON.stringify(job, null, 2),
    );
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
    worldFor: (id: string) => string | undefined,
  ) {
    if (this.active) throw new Error("A perception job is already running");
    const id = randomUUID();
    const output = join(this.directory, id, "output");
    if (kind === "dataset") {
      const { runs, ...options } = z
        .object({
          runs: z.array(uuid).min(3).max(64),
          profile: z.enum(["human", "structured", "instrumented"]),
          limit: z.number().int().min(1).max(10000).default(500),
        })
        .strict()
        .parse(body);
      const sources = [...new Set(runs)].map((id) => {
        const world = worldFor(id);
        if (
          !world ||
          !existsSync(join(this.directory, "..", id, "inputs.jsonl"))
        )
          throw new Error("Recording unavailable");
        return { id, world };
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
        parents: z.array(uuid).max(6).default([]),
        freeze: z.boolean().default(false),
        epochs: z.number().int().min(1).max(1000).default(5),
      })
      .strict()
      .parse(body);
    const dataset = this.jobs.get(options.datasetId);
    if (dataset?.kind !== "dataset" || dataset.status !== "completed")
      throw new Error("Select a completed perception dataset");
    for (const parent of options.parents) {
      const job = this.jobs.get(parent);
      if (
        job?.kind !== "model" ||
        job.status !== "completed" ||
        job.datasetId !== dataset.id
      )
        throw new Error("Select trained encoders on the same dataset");
    }
    return this.launch(
      id,
      kind,
      dataset.id,
      "perception.py",
      [output, JSON.stringify(options)],
      options.stage,
    );
  }

  startMemory(options:{datasetId?:string;stage?:string;[key:string]:unknown},data:unknown[]){
    if(this.active)throw Error("A memory job is already running");
    if(options.datasetId){
      const dataset=this.jobs.get(options.datasetId);
      if(dataset?.kind!=="dataset"||dataset.status!=="completed")throw Error("Choose a completed memory dataset");
    }
    const id=randomUUID();
    const job=this.launch(id,options.datasetId?"model":"dataset",options.datasetId,"memory.py",[join(this.directory,id,"output"),JSON.stringify(options)],options.stage);
    (this.active as {child:ChildProcess}|undefined)?.child.stdin?.on("error",()=>{}).end(JSON.stringify(data));
    return job;
  }
  private launch(
    id: string,
    kind: Job["kind"],
    datasetId: string | undefined,
    script: string,
    args: string[],
    stage?: string,
  ) {
    const dir = join(this.directory, id);
    mkdirSync(dir, { recursive: false });
    const job: Job = {
      id,
      kind,
      stage,
      datasetId,
      status: "running",
      createdAt: Date.now(),
      logs: [],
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
      this.save(job);
      this.active = undefined;
      finish();
    });
    return job;
  }
  private probe?: ChildProcess;
  async predict(id: string, frames: unknown[],memory=false) {
    uuid.parse(id);
    const job = this.jobs.get(id);
    if (!job?.stage || job.status !== "completed")
      throw new Error(memory?"Choose a completed memory model":"Choose a completed perception model");
    if (this.probe) throw new Error("A prediction is already running");
    const child = spawn(
      this.python,
      [
        "-u",
        join(this.root, memory?"scripts/learning/memory.py":"scripts/learning/perception.py"),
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
      ].includes(file)
    )
      throw new Error("Artifact not found");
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
