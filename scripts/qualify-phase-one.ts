/** Isolated 1H comparison. All source SQLite databases are opened read-only.
 * Never start an application against a trainer's database or artifact directory.
 */
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { freemem } from "node:os";
import { copyFile, cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { publishPhaseFile } from "../packages/runtime/src/phase-worker.js";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { z } from "zod";
import type { Run } from "@mlcraft/core";
import { config, token } from "../apps/control/src/config.js";
import {
  lessons,
  type AgentComposition,
  type CurriculumRun,
} from "../packages/core/src/curriculum.js";
import { phaseGeneralist } from "../packages/core/src/phase3.js";
import { perceptionScenarios } from "../packages/core/src/perception-programme.js";
import {
  gameplayReports,
  matchedControllers,
} from "../packages/core/src/perception-gameplay.js";

const { values: args } = parseArgs({
  options: {
    model: { type: "string" },
    queue: { type: "string" },
    resume: { type: "string" },
    check: { type: "boolean" },
    selector: { type: "string" },
  },
});
if (
  [args.model, args.queue, args.resume].filter(Boolean).length !== 1 ||
  (args.resume && (args.selector || args.check))
)
  throw Error("Specify --model UUID, --queue UUID or --resume evaluation-UUID");
const main = { ...config };
const phase = join(main.artifactDir, "phase-one");
const id = args.resume ? z.uuid().parse(args.resume) : randomUUID();
const dir = join(phase, "evaluations", id);
const output = join(dir, "runs");
const serverDir = join(dir, "server");
const json = async (path: string) => JSON.parse(await readFile(path, "utf8"));
const modelDir = (model: string) =>
  join(main.artifactDir, "perception", z.uuid().parse(model));
const queue = args.queue && z.uuid().parse(args.queue);
let model = args.model && z.uuid().parse(args.model);
const runs: CurriculumRun[] = [];
if (args.resume) {
  const prior = await json(join(dir, "report.json"));
  if (
    prior.id !== id ||
    prior.status !== "failed" ||
    !existsSync(join(dir, "control.sqlite"))
  )
    throw Error("Resume requires a stopped comparison with saved compositions");
  model = z.uuid().parse(prior.model);
  runs.push(
    ...query(
      join(dir, "control.sqlite"),
      "SELECT body FROM curricula WHERE kind='run' AND json_extract(body,'$.status')='completed' ORDER BY rowid",
    ),
  );
}
await mkdir(output, { recursive: true });
async function publish(
  status: string,
  message: string,
  lesson?: string,
  trial?: number,
) {
  const file = join(dir, "report.json");
  await writeFile(
    file + ".tmp",
    JSON.stringify({
      id,
      model,
      queue,
      status,
      message,
      lesson,
      trial,
      pid: process.pid,
      updatedAt: Date.now(),
      reports: gameplayReports(runs),
    }),
  );
  publishPhaseFile(file + ".tmp", file);
  console.log(status, message, lesson ?? "", trial ?? "");
}

async function waitForFusion() {
  const path = join(phase, queue + ".json");
  let suspended = false;
  for (;;) {
    const state = await json(path);
    const step = state.steps.find(
      (s: { key: string }) => s.key === "fusion-32",
    );
    if (!step) throw Error("Missing joint 32-unit fusion step");
    if (step.status === "completed") return z.uuid().parse(step.jobId);
    const stopped = ["failed", "paused", "pausing"].includes(state.status);
    if (stopped !== suspended) {
      suspended = stopped;
      await publish(
        "waiting",
        stopped
          ? "Waiting for the training queue to resume"
          : "Waiting for the joint 32-unit fusion checkpoint",
      );
    }
    if (["cancelled", "completed"].includes(state.status))
      throw Error("Queue ended without a joint fusion checkpoint");
    await sleep(30000);
  }
}
function query(path: string, sql: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db
      .prepare(sql)
      .all()
      .map((r) => JSON.parse(String(r.body)));
  } finally {
    db.close();
  }
}
async function snapshotSkills(
  store: import("../apps/control/src/store.js").Store,
) {
  const sources: Record<string, string> = {};
  const required = new Set(
    perceptionScenarios.flatMap((id) =>
      lessons.find((l) => l.id === id)!.networks.map(phaseGeneralist),
    ),
  );
  const secondary = join(main.dataDir, "parallel-3c");
  const available = [
    { db: join(main.dataDir, "control.sqlite"), root: main.artifactDir },
    { db: join(secondary, "control.sqlite"), root: join(secondary, "runs") },
  ]
    .filter(({ db }) => existsSync(db))
    .flatMap(({ db, root }) =>
      query(
        db,
        "SELECT body FROM runs WHERE json_extract(body,'$.spec.component')='pipeline' AND json_extract(body,'$.spec.skill.generalist')=1 ORDER BY rowid DESC",
      ).map((r: Run) => ({ r, root })),
    )
    .sort((a, b) => Date.parse(b.r.updatedAt) - Date.parse(a.r.updatedAt));
  for (const network of required) {
    for (const { r, root } of available) {
      if (
        r.spec.skill?.network !== network ||
        r.spec.simulation ||
        r.spec.curriculum ||
        r.spec.preview
      )
        continue;
      const path = join(root, z.uuid().parse(r.id), "checkpoint.json");
      if (!existsSync(path)) continue;
      // Parse and save exactly the same committed bytes even if the source advances.
      const bytes = await readFile(path);
      if (!JSON.parse(bytes.toString()).resumeState?.hasChampion) continue;
      await mkdir(join(output, r.id), { recursive: true });
      await writeFile(join(output, r.id, "checkpoint.json"), bytes);
      store.saveRun({
        ...r,
        status: "interrupted",
        recovery: undefined,
        error: "Read-only evaluation snapshot",
      });
      sources[network] = r.id;
      console.log(network, r.id);
      break;
    }
    if (!sources[network]) throw Error("No champion saved for " + network);
  }
  const selector = query(
    join(main.dataDir, "control.sqlite"),
    "SELECT body FROM curricula WHERE kind='selector' ORDER BY rowid DESC",
  ).find(
    (j) =>
      j.status === "completed" &&
      j.kind === "skill-selector" &&
      (args.selector ? j.id === args.selector : j.method !== "reinforce"),
  );
  if (!selector) throw Error("No compatible 7A selector");
  const key = join("arbitration", z.uuid().parse(selector.id));
  await mkdir(join(output, key), { recursive: true });
  await copyFile(
    join(main.artifactDir, key, "model.json"),
    join(output, key, "model.json"),
  );
  store.saveCurriculum("selector", selector);
  return { sources, arbitration: { version: 1, model: selector.id } };
}

async function evaluate(selected: string) {
  const source = modelDir(selected);
  const job = await json(join(source, "job.json"));
  if (job.id !== selected || job.stage !== "2d" || job.status !== "completed")
    throw Error("Select a completed 1H model");
  if (!args.check && !job.validated) {
    await publish("ineligible", "Fusion did not beat the held-out baseline");
    return;
  }
  const net = createServer();
  await new Promise<void>((ok, fail) =>
    net.on("error", fail).listen(0, "127.0.0.1", ok),
  );
  const addr = net.address();
  if (!addr || typeof addr === "string") throw Error("No available trial port");
  await new Promise<void>((ok) => net.close(() => ok()));
  Object.assign(config, {
    dataDir: dir,
    artifactDir: output,
    serverDir,
    ARCHIVE_PROVIDER: "local",
    MC_HOST: "127.0.0.1",
    MC_BIND_HOST: "127.0.0.1",
    MC_PORT: addr.port,
    MC_AUTH: "offline",
    MC_MIN_MEMORY: "512M",
    MC_MAX_MEMORY: "1G",
    MC_AUTOSTART: false,
    RUN_RECOVERY: "manual",
  });
  await publish("preparing", "Verifying frozen skill checkpoints and selector");
  const target = join(output, "perception", selected);
  if (!args.resume) {
    await mkdir(join(target, "output"), { recursive: true });
    for (const file of [
      "job.json",
      "output/config.json",
      "output/checkpoint.pt",
    ])
      await copyFile(join(source, file), join(target, file));
  }
  const { Store } = await import("../apps/control/src/store.js");
  const store = new Store(join(dir, "control.sqlite"));
  const { createApp } = await import("../apps/control/src/app.js");
  const { app } = createApp(store);
  async function post<T>(path: string, payload: object) {
    const res = await app.inject({
      url: "/curriculum/" + path,
      method: "POST",
      headers: { authorization: "Bearer " + token },
      payload,
    });
    if (res.statusCode >= 400) throw Error(path + " " + res.body.slice(0, 480));
    return res.json<T>();
  }
  try {
    let a: AgentComposition, b: AgentComposition;
    if (args.resume) {
      const snapshots =
        store.curriculumRecords<AgentComposition>("composition");
      const first = snapshots.find((c) => !c.sources.perception);
      const second = snapshots.find((c) => c.sources.perception === selected);
      if (!first || !second) throw Error("Missing frozen evaluation pair");
      a = first;
      b = second;
      for (const agent of [a, b]) {
        const checked = await post<AgentComposition>(
          "compositions/validate",
          agent,
        );
        if (JSON.stringify(checked.hashes) !== JSON.stringify(agent.hashes))
          throw Error("Frozen composition changed");
      }
    } else {
      const base = await snapshotSkills(store);
      a = await post<AgentComposition>("compositions", {
        name: "Frozen skills",
        ...base,
      });
      b = await post<AgentComposition>("compositions", {
        name: "Frozen skills with 1H",
        ...base,
        sources: { ...base.sources, perception: selected },
      });
    }
    if (!matchedControllers(a, b)) throw Error("Composition mismatch");
    if (args.check) {
      await publish(
        "verified",
        "Both compositions verified. No trials started.",
      );
      return;
    }
    if (freemem() < 2.5 * 2 ** 30) {
      await publish(
        "waiting",
        "Waiting for available memory to start the trial server",
      );
      while (freemem() < 2.5 * 2 ** 30) await sleep(30000);
    }
    await publish("preparing", "Preparing isolated gameplay world");
    if (args.resume && existsSync(join(serverDir, "server.properties"))) {
      const props = join(serverDir, "server.properties");
      const old = await readFile(props, "utf8");
      if (
        !/^server-ip=127\.0\.0\.1$/m.test(old) ||
        !/^server-port=\d+$/m.test(old)
      )
        throw Error("Expected isolated evaluation server");
      await writeFile(
        props,
        old.replace(/^server-port=\d+$/m, "server-port=" + addr.port),
      );
    } else {
      await mkdir(join(serverDir, "plugins"), { recursive: true });
      for (const f of [
        "server.jar",
        "eula.txt",
        "plugins/RLCraftViewerGuard.jar",
      ])
        await copyFile(join(main.serverDir, f), join(serverDir, f));
      for (const d of ["cache", "libraries", "versions"])
        await cp(join(main.serverDir, d), join(serverDir, d), {
          recursive: true,
        });
      await writeFile(
        join(serverDir, "server.properties"),
        [
          "server-ip=127.0.0.1",
          "server-port=" + addr.port,
          "online-mode=false",
          "level-name=world",
          "view-distance=3",
          "simulation-distance=3",
          "spawn-protection=0",
          "max-tick-time=120000",
          "",
        ].join("\n"),
      );
    }
    if (!(await post<{ ready: boolean }>("world", {})).ready)
      throw Error("World unavailable");
    for (const lesson of perceptionScenarios) {
      if (
        gameplayReports(runs).some(
          (group) =>
            group.group.endsWith("/" + a.id + "/" + b.id) &&
            group.rows.some((row) => row.lesson === lesson),
        )
      )
        continue;
      let run = await post<CurriculumRun>("compare", {
        composition: a.id,
        compare: b.id,
        mode: "Comparison",
        lesson,
        difficulty: 4,
        trials: 40,
        agents: 1,
        ticks: 600,
        seed: 715921,
      });
      let last = "";
      while (run.status === "running") {
        const trial = run.child ? store.getRun(run.child)?.episode : 0;
        const label = run.cursor === 0 ? "Baseline" : "With 1H";
        if (last !== label + trial) {
          await publish("running", label, lesson, trial);
          last = label + trial;
        }
        await sleep(3000);
        run = store
          .curriculumRecords<CurriculumRun>("run")
          .find((r) => r.id === run.id)!;
      }
      if (run.status !== "completed") {
        const child = run.child ?? run.children.at(-1);
        const error = child && store.getRun(child)?.error;
        throw Error(error || run.reason || run.status);
      }
      runs.push(run);
      if (
        !gameplayReports(runs).some((r) =>
          r.rows.some((row) => row.lesson === lesson),
        )
      )
        throw Error("Incomplete matched seed evidence for " + lesson);
    }
    await publish(
      "completed",
      gameplayReports(runs).some((r) => r.passed)
        ? "Gameplay targets met"
        : "Gameplay targets missed",
    );
  } finally {
    await app.close();
  }
}
try {
  if (queue) {
    await publish("waiting", "Waiting for the joint 32-unit fusion checkpoint");
    model = await waitForFusion();
  }
  await evaluate(z.uuid().parse(model));
} catch (e) {
  await writeFile(
    join(dir, "error.log"),
    e instanceof Error ? (e.stack ?? e.message) : String(e),
  );
  const deadline =
    e instanceof Error &&
    /^Skill action [a-z]+ at tick \d+ exceeded \d+ms deadline$/.test(e.message);
  await publish(
    "failed",
    deadline ? e.message : "Evaluation stopped. See the local evaluation log.",
  );
  throw e;
}
