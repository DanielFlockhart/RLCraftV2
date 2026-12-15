import { exploration, routeSkill } from "./skill-router.js";
import { phaseGeneralist } from "../../../packages/core/src/phase3.js";
import {
  validateSelector,
  type SelectorModel,
  type SelectorContext,
} from "../../../packages/core/src/skill-selector.js";
import { createHash } from "node:crypto";
import { readFile, appendFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type {
  Environment,
  AgentState,
  RunSpec,
  Observation,
  PolicyObservation,
  ArenaPoint,
  CombatArenaOperation,
  CombatArenaSnapshot,
  Policy,
} from "@mlcraft/core";
import {
  defaults,
  TaskStack,
  choices,
  decide,
  type ArbitrationMetrics,
  type ArbitrationModel,
  type Choice,
  type ArbitrationObservation,
} from "../../../packages/core/src/arbitration.js";
import {
  operations,
  type Op,
  type AgentComposition,
  type Assignment,
  type Episode,
} from "../../../packages/core/src/curriculum.js";
import { skillFixture } from "../../../packages/core/src/skill-arenas.js";
import {
  verifyDelta,
  type buildScenario,
} from "../../../packages/core/src/curriculum-fixtures.js";
import type {
  SkillTrial,
  SkillFixture,
  SkillSession,
} from "../../../packages/core/src/phase3.js";
import { arenaCellOrigin } from "../../../packages/core/src/arenas.js";

export async function readSelector(c: AgentComposition, root: string) {
  const id = c.arbitration?.model;
  if (!id) return;
  const bytes = await readFile(join(root, "arbitration", id, "model.json"));
  if (createHash("sha256").update(bytes).digest("hex") !== c.hashes.selector)
    throw Error("Selector changed");
  const m: ArbitrationModel | SelectorModel = JSON.parse(bytes.toString());
  if (m.version === 2) validateSelector(m);
  if (
    (m.version !== 2 &&
      (m.version !== 1 || String(m.catalogue) !== String(choices))) ||
    Object.entries(m.hashes).some(([k, h]) => c.hashes[k] !== h)
  )
    throw Error("Incompatible selector or skill policy");
  return m;
}
type Context = {
  job: Assignment;
  scenario: ReturnType<typeof buildScenario>;
  episode: number;
  index: number;
  member: { state: AgentState; env: Environment };
  spec: RunSpec;
  dir: string;
  child: string;
  selector?: ArbitrationModel | SelectorModel;
  policy: (session: SkillSession, index: number) => Promise<Policy>;
  status: (operation?: CombatArenaOperation) => Promise<CombatArenaSnapshot>;
  observe: (
    raw: Observation,
    target?: ArenaPoint,
    interaction?: undefined,
    id?: number,
    combat?: boolean,
  ) => PolicyObservation;
  record?: (raw: Observation) => Promise<void>;
  report: () => void;
  stop: () => boolean;
  inspect: ((
    raw: Observation,
    op: Op,
    f: SkillFixture,
  ) => Promise<SelectorContext & { prediction?: number }>) & {
    rememberFrame?: (raw: Observation) => void;
  };
};
export interface SkillExecution {
  session: SkillSession;
  policy: Policy;
  trial?: SkillTrial;
}
export async function runArbitrated({
  job,
  scenario,
  episode,
  index,
  member,
  spec,
  dir,
  child,
  selector,
  policy,
  status,
  observe,
  record,
  report,
  stop,
  inspect,
}: Context): Promise<Episode> {
  const { state,env } = member;
  if(!env.interrupt||!env.survival||!env.createSkillTrial)
    throw Error("Arbitration requires skill trials, survival state and interrupt controls");
  const interrupt=env.interrupt.bind(env);
  const createTrial=env.createSkillTrial.bind(env);
  const start = Date.now(),
    rules = job.composition.arbitration?.rules ?? defaults;
  const metrics: ArbitrationMetrics = {
    events: 0,
    correct: 0,
    resumed: 0,
    interrupts: 0,
    switches: 0,
    overrides: 0,
    latencies: [],
    calls: 0,
    ms: 0,
    duplicates: 0,
  };
  const base = {
    lesson: job.lesson,
    episode,
    child,
    composition: job.composition.id,
    agent: state.username,
    heldOut: job.heldOut,
    seed: scenario.seed,
    replaySeed: scenario.replaySeed,
  };
  const origin = arenaCellOrigin(scenario.arena, index);
  const events = [...scenario.events!];
  const sample =
    job.fineTuneSelector && !job.heldOut
      ? exploration(scenario.seed, index)
      : undefined;
  const evidence = new Set<string>();
  let encounterStatus: CombatArenaSnapshot["cells"][number] | undefined;
  let responded = false;
  let responseStart = 0;
  const nested = ["4C.5", "4C.7", "4B.6"].includes(job.lesson);
  const controls = new Map<Choice, SkillExecution>();
  const register = async (
    key: Choice,
    session: SkillSession,
    fixture?: SkillFixture,
  ) => {
    const p = await policy(session, index);
    await p.reset(spec.seed + episode * 31 + index);
    controls.set(key, {
      session,
      policy: p,
      trial: fixture ? await createTrial(fixture, index) : undefined,
    });
  };
  const stack = new TaskStack();
  let completed = 0,
    tick = 0,
    active: Choice = "wait",
    since = 0,
    failure = "",
    safe = 0,
    detected = false,
    encounter = false,
    cleared = false,
    issued = 0,
    serverTick: number | undefined;
  let pending: Promise<void> | undefined,
    pendingError: unknown,
    actionAt = 0;
  const settle = async () => {
    interrupt();
    if (pending) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          pending,
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(Error("Action reconciliation timeout")),
              15000,
            );
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    }
    if (pendingError) throw pendingError;
    await env.apply({});
  };
  try {
    for (const [key, n, step] of [
      ["eat", "3I.2", 1],
      ["escape", "3I.1", 0],
      ["fight", "3D.1", 2],
      ["flee", "3D.3", 2],
    ] as const) {
      const source = job.composition.sources[n];
      if (!source) continue;
      const session = {
        network: n,
        step,
        source,
        population: Math.max(8, spec.agents),
      };
      const f = n.startsWith("3D")
        ? undefined
        : skillFixture(session, scenario.seed, 1, spec.agents);
      if (f) {
        f.continuation = true;
        f.arena = scenario.arena;
        if (key === "escape") f.targets = [{ x: 7, y: 0, z: 3 }];
      }
      await register(key, session, f);
    }
    for (const { op, fixture } of scenario.steps) {
      fixture.retarget = events.includes("obstruction");
      await register("work", fixture.session, fixture);
      const work = controls.get("work")!.trial!;
      const first = await env.observe(state.ticks),
        before = first.inventory;
      if (op === "planks" && !before.oak_log) {
        failure = "Missing crafting materials";
        break;
      }
      let context = await inspect(first, op, fixture);
      let decisionState: PolicyObservation["decisionState"];
      // A changed target must be rediscovered by the skill policy before it can finish.
      const trigger = job.lesson === "4C.4" ? op === "planks" : completed === 0;
      let previous = "",
        lastDecision = -5,
        verified = false;
      for (let t = 0; t < spec.ticksPerEpisode && !stop(); t++) {
        tick++;
        state.ticks++;
        if (pendingError) throw pendingError;
        if (pending && Date.now() - actionAt > 15000)
          throw Error("Skill policy action timeout");
        const feedback = work.inspect();
        // Only the arena driver sees the schedule. Selection uses observations below.
        if (
          trigger &&
          events.length &&
          ((!issued &&
            (job.lesson === "4C.4"
              ? t >= 1
              : job.lesson === "9F.3"
                ? t === 0
                : op === "log" && !fixture.retarget
                  ? feedback.progress > 0
                  : t >= 2 + (scenario.seed % 3))) ||
            (nested && issued === 1 && active === "eat"))
        ) {
          do {
            const e = events.shift()!;
            const ack = await status(
              ("event:" + index + ":" + e) as CombatArenaOperation,
            );
            serverTick = ack.serverTick;
            if (e === "hostile") {
              encounterStatus = ack.cells[index];
              if (!ack.cells[index]?.alive)
                throw Error("Encounter spawn not confirmed");
              encounter = true;
            }
            issued++;
            if (e === "obstruction") {
              evidence.add(e);
              await settle();
              previous = "";
            }
          } while (events.length && !nested);
          await sleep(spec.tickMs);
        }
        const raw = await env.observe(state.ticks);
        if (record) await record(raw);
        inspect.rememberFrame?.(raw);
        const { health, food, inventory, position } = raw;
        Object.assign(state, { health, food, inventory, position });
        if (health <= 0) {
          failure = "Death";
          break;
        }
        const { air, burning } = env.survival();
        const visible = !!raw.combat?.targets.some((e) => e.sight?.visible);
        if (visible) detected = true;
        if (encounter && detected && responded && !cleared && tick % 3 === 0) {
          const ack = await status(
            ("event:" + index + ":safe") as CombatArenaOperation,
          );
          encounterStatus = ack.cells[index];
          cleared = encounterStatus?.alive === 0;
          serverTick = ack.serverTick;
        }
        const threat = detected && !cleared;
        const o: ArbitrationObservation = {
          health,
          food,
          inventory,
          air,
          burning,
          threat,
          bread: !!inventory.bread,
          progress: feedback.progress,
          available: [...controls.keys(), "wait"],
          active,
          goal: op,
          age: tick - since,
          forecast: context.prediction,
        };

        if (burning) evidence.add("fire");
        if (air <= rules.air) evidence.add("water");
        if (food <= rules.hunger) evidence.add("hunger");
        if (encounter && visible) evidence.add("hostile");
        const urgent =
          burning || air <= rules.air || threat || food <= rules.hunger;
        if (!urgent) safe++;
        else safe = 0;
        const signature = JSON.stringify([
          burning,
          air <= rules.air,
          threat,
          food <= rules.hunger,
          o.bread,
          health <= rules.criticalHealth,
          feedback.done,
          safe === rules.stableTicks,
        ]);
        if (signature !== previous || tick - lastDecision >= 5) {
          const neural = selector?.version === 2 ? selector : undefined;
          if (t > 0 && (neural || !job.heldOut)) {
            context = await inspect(raw, op, fixture);
            o.forecast = context.prediction;
          }
          const began = performance.now();
          const decision = decide(
            o,
            job.lesson.startsWith("4A") || selector?.version !== 1
              ? undefined
              : selector,
            rules,
          );
          const { decisionState: snapshot, ...routing } = routeSkill(
            neural,
            job.composition.sources,
            op,
            raw,
            context,
            { air, burning, threat, progress: feedback.progress },
            undefined,
            sample?.(),
          );
          decisionState = snapshot;
          if (routing.selection) {
            // The classifier chooses a phase. Only then resolve its action variant
            // (e.g. eat vs escape) within the available trial controllers.
            const selected = routing.selection.selected;
            const matches = (choice: Choice) => {
              const exec = controls.get(choice);
              return (
                exec &&
                phaseGeneralist(exec.session.network) === selected &&
                decision.ranking.some(
                  (row) => row.skill === choice && row.eligible,
                )
              );
            };
            const choice = matches(decision.teacher)
              ? decision.teacher
              : (decision.ranking.find((row) => matches(row.skill))?.skill ??
                "wait");
            decision.selected = decision.raw = choice;
            decision.override = false;
            decision.confidence =
              routing.selection.ranking.find((r) => r.network === selected)
                ?.probability ?? 0;
            decision.reason =
              choice === "wait"
                ? "Selected skill cannot run in this state"
                : "Neural skill selection";
          }
          metrics.ms += performance.now() - began;
          if (decision.override) metrics.overrides++;
          let next = decision.selected;
          if (!urgent && stack.frames.length && safe < rules.stableTicks)
            next = "wait";
          if (urgent && signature !== previous) {
            metrics.events++;
            metrics.correct += Number(
              next === decision.teacher ||
                (threat && next === "flee" && !burning && air > rules.air),
            );
          }
          const changing = active !== next;
          if (urgent && signature !== previous) {
            metrics.latencies.push(
              Math.ceil((performance.now() - began) / spec.tickMs),
            );
            responseStart = began;
          }
          if (changing) {
            await settle();
          }
          // Never issue a replacement action until the previous server operation settles.
          const transition = stack.transition(
            {
              skill: active,
              goal: op,
              progress: feedback.progress,
              tick,
              target: feedback.target,
            },
            next,
          );
          // The missing-food exercise ends on a confirmed blocker. There is no feasible task to resume.
          if (
            transition === "interrupt" &&
            active === "work" &&
            job.lesson !== "4A.6"
          )
            metrics.interrupts++;
          if (transition === "resume" && next === "work") {
            if (op === "planks" && !inventory.oak_log && !feedback.done) {
              failure = "Lost prerequisite";
              break;
            }
            metrics.resumed++;
          }
          if (changing) {
            metrics.switches++;
            since = tick;
          }
          active = next;
          lastDecision = tick;
          previous = signature;
          const network = (controls.get(active) ?? controls.get("work")!)
            .session.network;
          state.curriculum = {
            episode,
            lesson: job.lesson,
            network,
            objective: operations[op][2],
            completed,
            total: scenario.steps.length,
            status: transition + " / " + active,
          };
          report();
          await appendFile(
            join(dir, "decisions.jsonl"),
            JSON.stringify({
              ...base,
              ...context,
              ...routing,
              selectorTarget: controls.has(active)
                ? phaseGeneralist(controls.get(active)!.session.network)
                : undefined,
              network,
              skill: op,
              goal: operations[op][2],
              before,
              after: inventory,
              health,
              food,
              ms: Date.now() - start,
              ticks: tick,
              calls: metrics.calls,
              inferenceMs: metrics.ms,
              status: state.curriculum.status,
              reason: decision.reason,
              arbitration: {
                tick,
                state: o,
                decision,
                executed: next,
                stack: stack.frames,
                transition,
                serverTick,
                encounter: encounterStatus,
                evidence: [...evidence],
              },
            }) + "\n",
          );
        }
        if (
          job.lesson === "4A.6" &&
          food <= rules.hunger &&
          !inventory.bread &&
          active === "wait"
        ) {
          verified = true;
          break;
        }
        if (
          feedback.done &&
          !urgent &&
          !pending &&
          active === "work" &&
          (!trigger ||
            (!events.length &&
              scenario.events!.every((e) => evidence.has(e)) &&
              (!encounter || (cleared && detected))))
        ) {
          if (
            op === "planks" &&
            (inventory[fixture.output] ?? 0) - (before[fixture.output] ?? 0) >
              fixture.quantity
          )
            metrics.duplicates++;
          verified =
            verifyDelta(op, fixture, before, inventory) && !metrics.duplicates;
          if (!verified) failure = "Unverified inventory delta";
          break;
        }
        const exec = controls.get(active);
        if (exec && !pending && !(active === "work" && feedback.done)) {
          const skill = exec.trial?.inspect();
          const combat = !skill;
          const target =
            skill?.target ??
            (active === "flee"
              ? { x: origin.x + 8, y: origin.y + 1, z: origin.z + 2 }
              : undefined);
          const observation = observe(
            raw,
            target,
            undefined,
            undefined,
            combat,
          );
          if (observation.combat)
            observation.combat.objective =
              active === "flee" ? "retreat" : "defeat";
          const time = performance.now();
          const action = await exec.policy.act({
            ...observation,
            decisionState,
            skill,
          });
          metrics.calls++;
          metrics.ms += performance.now() - time;
          if (active === "fight" || active === "flee") responded = true;
          if (urgent && responseStart) {
            metrics.responseMs = Math.max(
              metrics.responseMs ?? 0,
              performance.now() - responseStart,
            );
            responseStart = 0;
          }
          actionAt = Date.now();
          pending = (
            exec.trial
              ? exec.trial.apply(action)
              : env.apply({
                  ...action,
                  ...(active === "fight" &&
                  raw.combat?.equippedWeapon !== "iron_sword"
                    ? { hotbarSlot: 6 }
                    : {}),
                })
          )
            .catch((e) => {
              pendingError = e;
            })
            .finally(() => {
              pending = undefined;
            });
        }
        await sleep(spec.tickMs);
      }
      await settle();
      await work.close();
      controls.delete("work");
      if (!verified) {
        failure ||= "Objective or emergency evidence missing";
        break;
      }
      completed++;
    }
  } finally {
    await settle();
    for (const c of controls.values()) await c.trial?.close();
  }
  const survived = (await env.observe(state.ticks)).health > 0;
  const success =
    survived &&
    !failure &&
    completed === scenario.steps.length &&
    (!scenario.events!.length ||
      (issued === scenario.events!.length &&
        scenario.events!.every((e) => evidence.has(e)))) &&
    (!encounter || (responded && cleared)) &&
    (!job.lesson.startsWith("4C") ||
      job.lesson === "4C.6" ||
      metrics.resumed > 0) &&
    (!["9G.3", "9G.4"].includes(job.lesson) || metrics.resumed > 0);
  return {
    ...base,
    success,
    survived,
    steps: completed,
    score:
      70 * Number(success) +
      20 * Number(survived) +
      10 *
        Math.max(0, 1 - tick / (scenario.steps.length * spec.ticksPerEpisode)),
    ms: Date.now() - start,
    arbitration: metrics,
    failure: success ? undefined : failure || "Missing interruption evidence",
    reason: failure,
  };
}
