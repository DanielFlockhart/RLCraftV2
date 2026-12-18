import {
  launchGame,
  verifyGame,
  speedHistory,
  type GameHost,
} from "./full-game.js";
import {
  fullGameLesson,
  speedGameLesson,
} from "../../../packages/core/src/curriculum.js";
import { diagnose } from "../../../packages/core/src/diagnostics.js";
import { matchedSeeds } from "../../../packages/core/src/perception-gameplay.js";
import {
  phaseGeneralist,
  type NetworkId,
} from "../../../packages/core/src/phase3.js";
import { createHash, randomUUID } from "node:crypto";
import { readFile, stat, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Run } from "@mlcraft/core";
import {
  qualification,
  curriculum,
  curriculumVersion,
  fullCurriculumQueue,
  evaluate,
  gates,
  allLessons as lessons,
  modes,
  curriculumTasks,
  curriculumGeneralists,
  skillScenarios,
  type Assignment,
  type CurriculumRun,
  type AgentComposition,
  type Episode,
} from "../../../packages/core/src/curriculum.js";
import { training } from "./arbitration-training.js";
import { readSelector } from "./arbitration-runner.js";
import { defaults, summarise } from "../../../packages/core/src/arbitration.js";
import { arbitrationStages } from "../../../packages/core/src/curriculum.js";
import { loadCombatSkill } from "../../../packages/agents/src/combat-neat.js";
import { MotorNeat } from "../../../packages/agents/src/motor-neat.js";
import type { Store } from "./store.js";
import type { Scheduler } from "./scheduler.js";

type LaunchLesson = (
  job: Assignment,
  settings: Pick<CurriculumRun, "agents" | "seed" | "ticks" | "trials">,
) => Promise<Run>;

const uuid = z.uuid();
const choice = z.object({
  name: z.string().trim().min(1).max(64),
  arbitration: z
    .object({
      version: z.literal(1),
      model: uuid.optional(),
      rules: z
        .object({
          criticalHealth: z.int().min(1).max(19),
          hunger: z.int().min(10).max(14),
          air: z.int().min(5).max(19),
          stableTicks: z.int().min(1).max(20),
          commit: z.int().min(1).max(20),
        })
        .default(defaults),
    })
    .optional(),
  sources: z.record(
    z.string().regex(/^(?:3[A-L]\.\d|goal|memory|perception)$/),
    uuid,
  ),
});
const start = z.object({
  fineTuneSelector: z.boolean().optional(),
  composition: uuid,
  compare: uuid.optional(),
  lesson: z.string(),
  mode: z.enum([...modes, "End-to-end", "Skill scenarios"]),
  scenarios: z.array(z.string()).min(1).max(skillScenarios.length).optional(),
  difficulty: z.int().min(1).max(4),
  trials: z.int().min(1).max(200),
  ticks: z.int().min(20).max(100000),
  seed: z.int().min(0).max(2147483647),
  agents: z.int().min(1).max(8),
  threshold: z.int().min(1).max(100).default(85),
  survival: z.int().min(1).max(100).default(90),
  regression: z.int().min(0).max(100).default(5),
});
const active = (s: string) =>
  ["running", "queued", "paused", "pausing"].includes(s);
export function registerCurriculum(
  app: FastifyInstance,
  store: Store,
  scheduler: Scheduler,
  root: string,
  launch: LaunchLesson,
  world: (prepare: boolean) => Promise<{ ready: boolean; reason: string }>,
  game?: GameHost & { reserve: (busy: boolean) => void },
) {
  const runs = () => store.curriculumRecords<CurriculumRun>("run");
  const selectorJobs = training(app, store, root, runs);
  function generalist(run: Run) {
    const { spec } = run;
    if (
      spec.component !== "pipeline" ||
      active(run.status) ||
      spec.simulation ||
      spec.curriculum ||
      spec.preview
    )
      return;
    if (spec.stage === "pvp" && spec.combat && !spec.skill) return "3D.1";
    if (
      spec.stage === "skill" &&
      spec.skill?.generalist &&
      curriculumGeneralists.includes(spec.skill.network)
    )
      return spec.skill.network;
  }
  app.get("/arbitration/readiness", async () => {
    const state = await world(false);
    return {
      world: state,
      agents: configs().map((c) => ({
        id: c.id,
        lessons: arbitrationStages
          .flatMap((s) => s.lessons)
          .map((l) => ({
            lesson: l.id,
            missing: [
              ...l.networks.filter((n) => !c.sources[n]),
              ...(l.stage === "phase4b" && !c.arbitration?.model
                ? ["selector"]
                : []),
            ],
          })),
      })),
    };
  });
  const configs = () =>
    store.curriculumRecords<AgentComposition>("composition");
  app.get("/curriculum/diagnostics", async () => {
    const previews = store
      .memorySessions()
      .slice(0, 12)
      .map((s) => {
        const m = store.memory(String(s.id));
        return m ? store.experiences(m.id, m.episode, 32) : [];
      });
    return diagnose(runs(), [], previews);
  });
  function baseline(c: AgentComposition) {
    const history = speedHistory(runs(), c, (id) => store.getRun(id));
    if (!history.ready)
      throw Error(
        "Consistent full-game finishes are required for this agent (9 wins in 10 attempts)",
      );
    return (
      history.recent.reduce((sum, a) => sum + a.reward, 0) /
      history.recent.length
    );
  }
  app.get("/speedruns", async () => {
    const batches = runs(),
      models = selectorJobs.list();
    const agents = configs()
      .filter(
        (c) =>
          c.hashes.selector &&
          curriculumGeneralists.filter((n) => c.sources[n]).length >= 2 &&
          models.some(
            (m) =>
              m.kind === "skill-selector" &&
              m.status === "completed" &&
              m.id === c.arbitration?.model &&
              m.hash === c.hashes.selector,
          ),
      )
      .map((c) => ({
        id: c.id,
        name: c.name,
        report: speedHistory(batches, c, (id) => store.getRun(id)),
      }))
      .sort(
        (a, b) =>
          Number(b.report.ready) - Number(a.report.ready) ||
          b.report.wins - a.report.wins,
      );
    const current = batches.find((b) => b.speedrun && active(b.status));
    const latest = current ?? batches.find((b) => b.speedrun);
    const model = models.find((m) => m.id === latest?.selectorUpdate);
    return {
      ...(agents[0]?.report ?? store.speedrunHistory()),
      trainerAvailable: !!game,
      ready: !!agents[0]?.report.ready,
      agents,
      busy:
        !game ||
        game.busy() ||
        batches.some((r) => active(r.status)) ||
        models.some((m) => m.status === "running"),
      latest: latest && {
        id: latest.id,
        agent: latest.compositions[0].name,
        status: latest.status,
        reason: latest.reason,
        splits: latest.child
          ? store.getRun(latest.child)?.timing?.speedrun?.splits
          : undefined,
        model,
      },
    };
  });
  const save = (r: CurriculumRun) => {
    r.updated = Date.now();
    store.saveCurriculum("run", r);
  };
  const get = (params: unknown) => {
    const id = z.object({ id: uuid }).parse(params).id;
    const r = runs().find((r) => r.id === id);
    if (!r) throw Error("Unknown curriculum run");
    return r;
  };
  const families: Record<string, string> = {
    goal: "goal-models",
    memory: "memory-models",
    perception: "perception",
  };
  async function metadata(network: string, id: string) {
    const dir = join(root, families[network], id);
    const job = JSON.parse(await readFile(join(dir, "job.json"), "utf8"));
    if (job.status !== "completed") throw Error("Choose a completed model");
    const config = JSON.parse(
      await readFile(join(dir, "output", "config.json"), "utf8"),
    );
    if (network === "goal" && !config.model_version?.startsWith("progression-"))
      throw Error("Choose a progression model");
    if (
      network === "perception" &&
      (!["2c", "2d", "2e", "2f", "2g"].includes(config.stage) ||
        config.profile === "human")
    )
      throw Error("Select a structured or instrumented Mineflayer encoder");
    return config;
  }
  const checkpoint = (id: string) => join(root, id, "checkpoint.json");
  async function validate(data: unknown) {
    const c = choice.parse(data),
      hashes: Record<string, string> = {};
    if (!Object.keys(c.sources).some((k) => k.startsWith("3")))
      throw Error("Choose at least one frozen champion");
    for (const [network, id] of Object.entries(c.sources)) {
      if (families[network]) {
        const config = await metadata(network, id);
        if (network === "goal")
          for (const k of ["perception", "memory"])
            if (config[k + "_model"] && config[k + "_model"] !== c.sources[k])
              throw Error("Goal model requires its frozen " + k + " encoder");
        const hash = createHash("sha256");
        for (const file of [
          "config.json",
          "checkpoint.pt",
          ...(network === "goal" ? ["teacher.py"] : []),
        ])
          hash.update(
            await readFile(join(root, families[network], id, "output", file)),
          );
        hashes[network] = hash.digest("hex");
        continue;
      }
      const r = store.getRun(id);
      if (
        !r ||
        !curriculumTasks.includes(network as NetworkId) ||
        generalist(r) !== phaseGeneralist(network as NetworkId)
      )
        throw Error("Choose the phase generalist for " + network);
      // A stored composition contains one alias per task. Verify each file just once.
      const key = phaseGeneralist(network as NetworkId);
      if (c.sources[key] !== id) throw Error("Choose one checkpoint per phase");
      if (hashes[key]) {
        hashes[network] = hashes[key];
        continue;
      }
      const bytes = await readFile(checkpoint(id));
      if (!JSON.parse(bytes.toString()).resumeState?.hasChampion)
        throw Error("No evolved champion for " + network);
      if (network.startsWith("3D"))
        loadCombatSkill(id, root, network === "3D.1" ? "C3" : "C5");
      else
        new MotorNeat(
          {
            ...r.spec,
            component: "evaluation",
            motorSource: id,
            motorResume: undefined,
          },
          root,
        );
      hashes[network] = createHash("sha256").update(bytes).digest("hex");
    }
    for (const task of curriculumTasks) {
      const key = phaseGeneralist(task);
      if (c.sources[key]) {
        c.sources[task] = c.sources[key];
        hashes[task] = hashes[key];
      }
    }
    if (c.arbitration?.model) {
      const model = selectorJobs
        .list()
        .find((m) => m.id === c.arbitration?.model && m.status === "completed");
      if (!model?.hash) throw Error("Unknown selector");
      hashes.selector = model.hash;
      await readSelector({ ...c, id: "", created: 0, hashes }, root);
    }
    return { ...c, hashes };
  }
  async function read<T>(child: string, file: string) {
    let raw: string;
    try {
      raw = await readFile(join(root, child, file + ".jsonl"), "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
    return raw
      .split("\n")
      .slice(0, -1)
      .filter(Boolean)
      .map((s) => JSON.parse(s) as T);
  }
  for (const r of runs())
    if (active(r.status)) {
      r.status = "interrupted";
      r.reason = "Service restarted. Repeat the unfinished lesson.";
      delete r.child;
      save(r);
    }
  let closing = false,
    working = false;
  let preparing: AbortController | undefined;
  let usingServer = false;
  async function releaseGame() {
    if (!usingServer) return;
    await game!.adapter.release?.();
    usingServer = false;
    game!.reserve(false);
  }
  async function tick() {
    if (closing || working) return;
    const r = runs().find((r) => r.status === "running");
    if (!r) return;
    // The selector trainer owns the run after the last episode.
    if (r.fineTuneSelector && r.cursor >= r.queue.length) return;
    working = true;
    try {
      const i = r.cursor,
        lesson = r.fullGame
          ? {
              id: r.queue[i],
              networks: [],
              stage: r.speedrun ? "phase12" : "phase10",
              blocked: undefined,
              events: undefined,
            }
          : lessons.find(
              (l) => l.id === r.queue[Math.floor(i / r.compositions.length)],
            )!,
        composition = r.compositions[i % r.compositions.length];
      const heldOut = ![
        "Practice",
        "Diagnostic",
        "End-to-end",
        "Skill scenarios",
      ].includes(r.mode);
      if (!r.child) {
        const missing = lesson.networks.filter((n) => !composition.sources[n]);
        if (
          lesson.id.startsWith("4B") &&
          !composition.arbitration?.model &&
          r.mode !== "Comparison"
        )
          throw Error("Select a trained selector for 4B");
        if (lesson.blocked || missing.length)
          throw Error(
            lesson.blocked ?? "Missing champions: " + missing.join(", "),
          );
        if (!r.fullGame && !(await world(false)).ready)
          throw Error("Prepare the dedicated curriculum world");
        const checked = await validate(composition);
        if (
          JSON.stringify(checked.hashes) !== JSON.stringify(composition.hashes)
        )
          throw Error("Checkpoint changed. Save a new composition.");
        if (closing) return;
        const job = {
          parent: r.id,
          fineTuneSelector: r.fineTuneSelector,
          selectorStage: r.fineTuneSelector
            ? r.mode === "Skill scenarios"
              ? ("7B" as const)
              : ("10" as const)
            : undefined,
          composition,
          lesson: lesson.id,
          heldOut,
          difficulty: r.difficulty,
          offset:
            (r.mode === "Skill scenarios" ? r.cursor : r.attempt) * r.trials,
        };
        if (r.fullGame) {
          if (!game || game.busy()) throw Error("Survival server unavailable");
          if (r.speedrun) r.speedBaseline = baseline(composition);
          game.reserve(true);
          usingServer = true;
          preparing = new AbortController();
        }
        const child = r.fullGame
          ? await launchGame(game!, store, r, preparing!.signal)
          : await launch(job, r);
        if (closing && r.fullGame) {
          game!.scheduler.action(child.id, "cancel");
          return;
        }
        preparing = undefined;
        r.child = child.id;
        r.children.push(child.id);
        save(r);
        return;
      }
      const child = store.getRun(r.child);
      if (child && active(child.status)) return;
      if (child?.status !== "completed")
        throw Error(
          "Minecraft trial " +
            (child?.status ?? "missing") +
            ". Inspect the worker logs.",
        );
      const rows = await read<Episode>(r.child, "curriculum");
      if (closing) return;
      if (
        rows.length !== r.trials * r.agents ||
        new Set(rows.map((e) => e.agent + "#" + e.episode)).size !==
          rows.length ||
        new Set(rows.map((e) => e.agent)).size !== r.agents ||
        rows.some(
          (e) =>
            !e.agent ||
            !Number.isInteger(e.episode) ||
            e.episode < 1 ||
            e.episode > r.trials ||
            !Number.isFinite(e.ms) ||
            !Number.isFinite(e.score) ||
            typeof e.success !== "boolean" ||
            typeof e.survived !== "boolean" ||
            e.child !== r.child ||
            e.composition !== composition.id ||
            e.lesson !== lesson.id ||
            e.heldOut !== heldOut,
        )
      )
        throw Error("Incomplete or mismatched trial evidence");
      let timing: ReturnType<typeof verifyGame>["timing"] | undefined;
      let progress: ReturnType<typeof verifyGame>["progress"] | undefined;
      if (r.fullGame) {
        const trial = JSON.parse(
          await readFile(join(root, child.id, "survival.json"), "utf8"),
        );
        const proof = verifyGame(r, child, trial);
        timing = proof.timing;
        progress = proof.progress;
        if (
          rows[0].ms !== trial.ms ||
          rows[0].seed !== proof.seed ||
          rows[0].success !== proof.success ||
          rows[0].survived !== proof.survived ||
          r.rollouts?.some(
            (id) =>
              store.getRun(id)?.world?.generationId ===
              child.world?.generationId,
          )
        )
          throw Error("Mismatched survival evidence or reused world");
        await releaseGame();
      }
      if (
        r.mode === "Comparison" &&
        i % 2 === 1 &&
        r.compositions.length === 2
      ) {
        const previousChild = r.children.at(-2);
        if (
          previousChild &&
          matchedSeeds(await read<Episode>(previousChild, "curriculum"), rows)
        )
          (r.matchedSeeds ??= []).push(lesson.id);
      }
      const previous = qualification(runs(), composition.id).results.find(
        (t) => t.lesson === lesson.id,
      );
      const result = evaluate(
        rows,
        lesson.stage === "phase9n" && r.threshold === 85 ? 80 : r.threshold,
        r.survival,
        r.regression,
        previous?.success,
      );
      if (timing) result.timing = timing;
      if (progress) result.progress = progress;
      if (
        lesson.events ||
        (composition.arbitration && ["9F.3", "9F.4"].includes(lesson.id))
      ) {
        if (rows.some((e) => !e.arbitration))
          throw Error("Missing arbitration evidence");
        result.arbitration = summarise(rows.map((e) => e.arbitration!));
        for (const name of new Set(rows.map((row) => row.agent))) {
          const individual = rows.filter((row) => row.agent === name);
          const gate = evaluate(
            individual,
            r.threshold,
            r.survival,
            r.regression,
          );
          const m = summarise(individual.map((row) => row.arbitration!));
          result.passed &&=
            gate.passed &&
            m.precedence >= 95 &&
            m.resumption >= 90 &&
            m.p95 <= 2 &&
            !m.duplicates;
        }
        const a = result.arbitration;
        result.passed &&=
          a.precedence >= 95 &&
          a.resumption >= 90 &&
          a.p95 <= 2 &&
          !a.duplicates;
      }
      if (r.fineTuneSelector) (r.rollouts ??= []).push(r.child);
      r.results.push(result);
      delete r.child;
      if (
        !result.passed &&
        r.mode === "Practice" &&
        !r.fineTuneSelector &&
        r.attempt < 3
      ) {
        r.attempt++;
        save(r);
        return;
      }
      if (!result.passed && r.mode === "Full Curriculum") {
        r.status = "failed";
        r.reason = "Qualification gate missed at " + lesson.id;
      } else if (++r.cursor >= r.queue.length * r.compositions.length) {
        if (r.fineTuneSelector) {
          save(r);
          await selectorJobs.fineTune(r.id);
          return;
        }
        r.status = "completed";
      }
      save(r);
    } catch (e) {
      if (r.fullGame) {
        preparing = undefined;
        await releaseGame().catch(() => {});
      }
      if (!closing) {
        r.status = r.child ? "failed" : "blocked";
        r.reason = (e as Error).message;
        save(r);
      }
    } finally {
      working = false;
    }
  }
  const timer = setInterval(() => void tick(), 1200);
  timer.unref();
  app.get("/curriculum/catalog", async () => ({
    version: curriculumVersion,
    stages: curriculum,
    gates,
  }));
  for (const prefix of ["/curriculum", "/arbitration"]) {
    app.get(prefix + "/components", async () => {
      const choices = [];
      for (const r of store.simulationCheckpoints()) {
        const network = generalist(r);
        if (!network) continue;
        if (
          (await stat(checkpoint(r.id)).catch(() => null)) &&
          (await readFile(checkpoint(r.id), "utf8")
            .then(
              (bytes) => JSON.parse(bytes).resumeState?.hasChampion === true,
            )
            .catch(() => false))
        )
          choices.push({
            id: r.id,
            network,
            step: r.spec.skill?.step,
            session: r.spec.combat,
            status: r.status,
          });
      }
      const models = [];
      for (const [network, folder] of Object.entries(families)) {
        for (const id of await readdir(join(root, folder)).catch(() => [])) {
          if (!uuid.safeParse(id).success) continue;
          const cfg = await metadata(network, id).catch(() => null);
          if (cfg)
            models.push({
              network,
              id,
              label: cfg.stage ?? cfg.network ?? "Outcome model",
            });
        }
      }
      return { choices, models, world: await world(false) };
    });
    app.post(prefix + "/world", async () => {
      if (runs().some((r) => active(r.status)))
        throw Error("Evaluation world in use");
      return world(true);
    });
    app.post(prefix + "/compositions/validate", (req) => validate(req.body));
    app.post(prefix + "/compositions", async (req) => {
      const c = {
        ...(await validate(req.body)),
        created: Date.now(),
        id: randomUUID(),
      };
      store.saveCurriculum("composition", c);
      return c;
    });
    app.get(prefix + "/compositions", async () => configs());
    app.get(prefix + "/runs", async () => runs());
    function create(body: unknown, compare = false) {
      const p = start.parse(body);
      // Older dashboards submitted Phase 10 as flagged Practice.
      if (p.mode === "Practice" && p.fineTuneSelector) p.mode = "End-to-end";
      const physical = p.mode === "Skill scenarios";
      const speedrun = p.lesson === speedGameLesson;
      const fullGame = speedrun || p.lesson === fullGameLesson;
      if (speedrun && (p.trials !== 1 || p.ticks !== 100000))
        throw Error(
          "Speed training requires a single full-length survival attempt",
        );
      if (
        fullGame &&
        (!game ||
          game.busy() ||
          p.mode !== "End-to-end" ||
          p.agents !== 1 ||
          p.scenarios)
      )
        throw Error(
          "Full game requires one agent, End-to-end mode and an idle simulation server",
        );
      if (!fullGame && p.ticks > 2000)
        throw Error("Scenario tick limit exceeded");
      if (p.scenarios && !physical)
        throw Error("Scenario sets require Phase 7B");
      if (physical || p.mode === "End-to-end") {
        if (p.fineTuneSelector === false)
          throw Error(
            (physical ? "Phase 7B" : "Phase 10") +
              " requires selector reinforcement learning",
          );
        p.fineTuneSelector = true;
      }
      if ((p.mode === "Comparison") !== compare)
        throw Error("Use comparison mode with two configurations");
      const compositions = (
        compare ? [p.composition, p.compare] : [p.composition]
      ).map((id) => {
        const c = configs().find((c) => c.id === id);
        if (!c) throw Error("Choose a saved agent");
        return c;
      });
      if (compare && p.compare === p.composition)
        throw Error("Choose two different agents");
      if (runs().some((r) => active(r.status)))
        throw Error("A curriculum is already active");
      if (p.fineTuneSelector) {
        if (selectorJobs.list().some((j) => j.status === "running"))
          throw Error("Selector training already active");
        const agent = compositions[0];
        const scenario = lessons.find((l) => l.id === p.lesson);
        if (physical) {
          const ids = p.scenarios ?? [p.lesson];
          if (
            ids[0] !== p.lesson ||
            new Set(ids).size !== ids.length ||
            ids.some(
              (id) =>
                !skillScenarios.some(
                  (l) =>
                    l.id === id && l.networks.every((n) => agent.sources[n]),
                ),
            )
          )
            throw Error(
              "Choose compatible Phase 7B scenarios with all required checkpoints",
            );
          if (
            !selectorJobs
              .list()
              .some(
                (m) =>
                  m.id === agent.arbitration?.model &&
                  (m.method !== "reinforce" || m.stage === "7B"),
              )
          )
            throw Error("Start with a Phase 7A or 7B checkpoint");
        } else if (
          !fullGame &&
          (p.mode !== "End-to-end" ||
            !scenario ||
            scenario.blocked ||
            !scenario.id.startsWith("9") ||
            scenario.steps.length < 2)
        )
          throw Error("Phase 10 requires a multi-step integration scenario");
        if (
          !selectorJobs
            .list()
            .some(
              (m) =>
                m.kind === "skill-selector" &&
                m.id === agent.arbitration?.model &&
                m.status === "completed",
            ) ||
          new Set(curriculumGeneralists.filter((n) => agent.sources[n])).size <
            2
        )
          throw Error(
            "Choose a trained Phase 7 selector and at least two skills",
          );
      }
      const passed = qualification(runs(), p.composition).passed;
      if (compare && p.lesson.startsWith("4B")) {
        const [a, b] = compositions;
        if (
          !!a.arbitration?.model === !!b.arbitration?.model ||
          JSON.stringify(a.arbitration?.rules ?? defaults) !==
            JSON.stringify(b.arbitration?.rules ?? defaults) ||
          [...Object.keys(a.sources), ...Object.keys(b.sources)].some(
            (k) => a.hashes[k] !== b.hashes[k],
          )
        )
          throw Error(
            "Compare a rules agent and a learned agent with identical champions and thresholds",
          );
      }
      const queue = fullGame
        ? Array<string>(p.trials).fill(p.lesson)
        : physical
          ? (p.scenarios ?? [p.lesson])
          : p.mode === "Full Curriculum"
            ? fullCurriculumQueue()
            : p.mode === "Regression"
              ? passed.filter((k) => k.startsWith(p.lesson[0]))
              : [p.lesson];
      if (
        !queue.length ||
        (!fullGame && queue.some((id) => !lessons.some((l) => l.id === id)))
      )
        throw Error("No eligible lessons");
      if (
        p.mode === "Full Curriculum" &&
        (p.trials < 40 ||
          p.difficulty !== 4 ||
          p.threshold < 85 ||
          p.survival < 90 ||
          p.regression > 5)
      )
        throw Error(
          "Full curriculum requires D4, 40+ trials and qualification thresholds",
        );
      const r: CurriculumRun = {
        ...p,
        ...(fullGame ? { fullGame: true, trials: 1 } : {}),
        ...(speedrun
          ? { speedrun: true, speedBaseline: baseline(compositions[0]) }
          : {}),
        version: curriculumVersion,
        id: randomUUID(),
        created: Date.now(),
        updated: Date.now(),
        status: "running",
        queue,
        compositions,
        cursor: 0,
        children: [],
        results: [],
        attempt: 0,
      };
      save(r);
      return r;
    }
    app.post(prefix + "/runs", async (req) => create(req.body));
    app.post(prefix + "/compare", async (req) => create(req.body, true));
    app.get(prefix + "/runs/:id", async (req) => get(req.params));
    app.get(prefix + "/runs/:id/report", async (req) => {
      const r = get(req.params);
      return {
        version: r.version,
        run: r,
        qualification: qualification(runs(), r.compositions[0].id),
      };
    });
    for (const kind of ["episodes", "decisions"])
      app.get(prefix + "/runs/:id/" + kind, async (req) => {
        const { offset, limit, practice } = z
          .object({
            offset: z.coerce.number().int().nonnegative().default(0),
            limit: z.coerce.number().int().min(1).max(500).default(100),
            practice: z.enum(["1"]).optional(),
          })
          .parse(req.query);
        const r = get(req.params);
        if (practice && r.mode !== "Practice")
          throw Error("Only practice evidence can be exported for training");
        const rows: unknown[] = [];
        for (const id of [...r.children].reverse()) {
          rows.push(
            ...(
              await read(id, kind === "episodes" ? "curriculum" : "decisions")
            ).reverse(),
          );
          if (rows.length > offset + limit) break;
        }
        return {
          items: rows.slice(offset, offset + limit),
          more: rows.length > offset + limit,
        };
      });
    app.post(prefix + "/runs/:id/:action", async (req) => {
      const r = get(req.params),
        { action } = z
          .object({ action: z.enum(["pause", "resume", "cancel", "retry"]) })
          .parse(req.params);
      if (r.fineTuneSelector && r.cursor >= r.queue.length)
        throw Error("Use the selector controls to cancel or retry the update");
      const owner = r.fullGame ? game!.scheduler : scheduler;
      if (working && r.status === "running")
        throw Error("Changing lessons. Retry shortly.");
      if (action === "pause" || action === "cancel") {
        if (!active(r.status)) throw Error("Run is inactive");
        if (r.child) {
          const child = store.getRun(r.child);
          if (child && active(child.status)) owner.action(r.child, action);
        }
        if (r.fullGame && action === "cancel") await releaseGame();
        r.status = action === "pause" ? "paused" : "cancelled";
      } else {
        if (
          r.version !== curriculumVersion ||
          !["paused", "failed", "blocked", "interrupted"].includes(r.status) ||
          runs().some((x) => x.id !== r.id && active(x.status))
        )
          throw Error("Run cannot resume");
        if (r.status === "paused" && r.child) {
          const child = store.getRun(r.child);
          if (child && active(child.status)) owner.action(r.child, "resume");
        } else delete r.child;
        r.status = "running";
        delete r.reason;
      }
      save(r);
      return r;
    });
  }
  app.get("/arbitration/catalog", async () => ({
    version: curriculumVersion,
    stages: arbitrationStages,
    skillSelectorVersion: 2,
    selectorContextVersion: 2,
    selectorReinforcement: true,
    requiredSelectorUpdate: true,
    fullGame: !!game,
    diagnostics: true,
    skillScenarios: true,
    gates,
    defaults,
  }));
  return async () => {
    preparing?.abort();
    selectorJobs.close();
    closing = true;
    clearInterval(timer);
    while (working) await new Promise((resolve) => setTimeout(resolve, 25));
    await releaseGame();
  };
}
