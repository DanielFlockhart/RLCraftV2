"use client";

import type { SkillPlan } from "../../../packages/core/src/skill-plan";
import { useEffect, useState } from "react";
import type { Run, Metric } from "@mlcraft/core";
import {
  networkIds,
  networkPhase,
  phase3Networks,
  type NetworkId,
} from "../../../packages/core/src/phase3";
import {
  combatSourceAllowed,
  combatRecord,
} from "../../../packages/core/src/combat-lineage";
import { combatTrainingState } from "../lib/combat-training-state";
import { useCombatLineage } from "./use-combat-lineage";
import { active } from "../lib/training-progress";
import styles from "./skill-training.module.css";

export type SavedSkill = Pick<
  Run,
  "id" | "status" | "episode" | "updatedAt"
> & {
  run: Run;
  skill: NonNullable<Run["spec"]["skill"]>;
  agents: number;
  seed: number;
  tickMs: number;
  ticksPerEpisode: number;
  saved: boolean;
  generation: number;
};
export function SkillTraining({
  saved = [],
  stage,
  runs,
  act,
  online,
  maxAgents,
  metrics,
  available,
}: {
  stage: string;
  saved?: SavedSkill[];
  available: boolean;
  runs: Run[];
  act: (path: string, body?: unknown) => Promise<unknown>;
  online: boolean;
  maxAgents: number;
  metrics: Metric[];
}) {
  const ids = networkIds.filter((id) => networkPhase(id) === stage);
  const [network, choose] = useState<NetworkId>(ids[0]);
  const [step, setStep] = useState(0);
  const [generations, setGenerations] = useState(4);
  const [agents, setAgents] = useState(Math.min(8, maxAgents));
  const [population, setPopulation] = useState(32);
  const [seed, setSeed] = useState(42);
  const [ticks, setTicks] = useState(
    network === "3G.2" ? 360 : network.startsWith("3D") ? 240 : 150,
  );
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);
  const [threshold, setThreshold] = useState(70);
  const [plans, setPlans] = useState<SkillPlan[]>();
  const [revision, refresh] = useState(0);
  useEffect(() => {
    if (!online || !available) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function update() {
      try {
        const response = await fetch("/api/control/phase3/skills/full-runs", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw Error();
        const data: SkillPlan[] = await response.json();
        if (!controller.signal.aborted) setPlans(data);
      } catch {
        if (!controller.signal.aborted) setPlans(undefined);
      }
      if (!controller.signal.aborted) timer = setTimeout(update, 5000);
    }
    void update();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [online, available, revision]);
  const owner = plans?.find((p) => ["running", "paused"].includes(p.status));
  const plan = plans?.find(
    (p) => !p.settings.generalist && p.settings.network === network,
  );
  async function changePlan(action: string) {
    if (!plan) return;
    setBusy(true);
    try {
      await act("phase3/skills/full-runs/" + plan.id + "/" + action, {});
    } finally {
      setBusy(false);
      refresh((v) => v + 1);
    }
  }
  const [name, ...steps] = phase3Networks[network];
  const history = [
    ...runs,
    ...saved.filter((s) => !runs.some((r) => r.id === s.id)).map((s) => s.run),
  ].filter(
    (r) =>
      !r.spec.skill?.generalist &&
      r.spec.skill?.network === network &&
      !r.spec.simulation &&
      !r.spec.curriculum,
  );
  const current = history.find((r) => active(r.status));
  const occupied = runs.some(
    (r) => r.spec.mode === "minecraft" && active(r.status),
  );
  const combat = stage === "phase3d";
  const lineage = useCombatLineage(runs, online && combat);
  const choices = combat
    ? lineage.records
        .filter(
          (r) =>
            lineage.saved?.has(r.id) &&
            combatSourceAllowed(r, network, step, false),
        )
        .map((r) => ({
          ...r,
          label:
            (r.skill
              ? network + " step " + (r.skill.step + 1)
              : "General PvP " + r.session) +
            " \u00b7 Gen " +
            r.generation +
            " \u00b7 " +
            r.id.slice(0, 8) +
            " \u00b7 " +
            r.status,
        }))
    : saved
        .filter(
          (r) =>
            r.saved &&
            !active(r.status) &&
            (r.skill.generalist
              ? r.generation > 0
              : !!r.skill.foundationRunId &&
                r.skill.network === network &&
                r.episode > 0),
        )
        .map((r) => ({
          ...r,
          population: r.skill.population,
          label:
            (r.skill.generalist
              ? "Generalist"
              : "Branch step " + (r.skill.step + 1)) +
            " / generation " +
            r.generation +
            " / " +
            r.id.slice(0, 8),
        }));
  const prior = choices.find((r) => r.id === source);
  const latest = current ?? history[0];
  const training = latest && combat ? combatRecord(latest) : undefined;
  const offset = training ? training.episode - training.localEpisodes : 0;
  const results = metrics
    .filter((m) => m.runId === latest?.id)
    .findLast((m) => m.interaction || m.combat);
  const trial = results?.interaction ?? results?.combat;
  const ready =
    available &&
    online &&
    !busy &&
    !occupied &&
    !owner &&
    agents <= population &&
    (combat ? lineage.supported && !!prior && agents <= maxAgents : !!prior);
  const batches = Math.ceil(population / agents);
  function select(id: NetworkId) {
    choose(id);
    setStep(0);
    setSource("");
    setTicks(id === "3G.2" ? 360 : id.startsWith("3D") ? 240 : 150);
  }
  const canEvaluate =
    !!prior &&
    ((!combat && !prior.skill?.generalist) ||
      (combat &&
        lineage.records.some(
          (r) => r.id === source && combatSourceAllowed(r, network, step, true),
        )));
  async function start(evaluate: boolean, full = false) {
    if (!ready || (evaluate && !canEvaluate)) return;
    setBusy(true);
    try {
      await act(full ? "phase3/skills/full-runs" : "phase3/skills", {
        network,
        step,
        generations,
        agents,
        population,
        seed,
        ticksPerEpisode: ticks,
        tickMs:
          combat && prior?.skill?.step !== step ? 100 : (prior?.tickMs ?? 100),
        sourceRunId: prior?.id,
        ...(full ? { threshold: threshold / 100 } : { evaluate }),
      });
      if (full) refresh((v) => v + 1);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      id="specialists"
      className={"panel " + styles.panel}
      aria-label="Specialist training"
    >
      <header>
        <div>
          <small>PHASE 3 · SPECIALISTS</small>
          <h3>
            {network} · {name}
          </h3>
        </div>
        <span>
          NEAT · {ids.length} {ids.length === 1 ? "network" : "networks"}
        </span>
      </header>
      {!combat && (
        <p>
          Start from a saved generalist with an evolved champion. Fine-tuning
          creates a separate population and preserves its parent.
        </p>
      )}
      {combat && (
        <p>
          Each fine-tune copies a saved general PvP population. Select a general
          checkpoint to start a branch or a checkpoint from this branch to
          continue. The original population stays unchanged.
        </p>
      )}
      {ids.length > 1 && (
        <div className={styles.tabs}>
          {ids.map((id) => (
            <button
              key={id}
              aria-pressed={network === id}
              onClick={() => select(id)}
            >
              {id} · {phase3Networks[id][0]}
            </button>
          ))}
        </div>
      )}
      <div className={styles.steps}>
        {steps.map((label, i) => {
          const last = history.find((r) => r.spec.skill?.step === i);
          return (
            <button
              key={i}
              aria-pressed={step === i}
              onClick={() => {
                if (combat && step !== i && prior?.skill) setSource("");
                setStep(i);
              }}
            >
              <small>STEP 0{i + 1}</small>
              <strong>{label}</strong>
              <span>
                {combat
                  ? combatTrainingState(lineage, network, i).label
                  : last
                    ? (last.spec.component === "evaluation"
                        ? "Evaluation · "
                        : "") + last.status
                    : "Untrained"}
              </span>
            </button>
          );
        })}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void start(false);
        }}
      >
        <div className={styles.options}>
          <label>
            Population
            <input
              type="number"
              min={8}
              max={512}
              value={population}
              required
              disabled={!!prior}
              onChange={(e) => setPopulation(+e.target.value)}
            />
          </label>
          <label>
            Agents per batch
            <input
              type="number"
              min={1}
              max={Math.min(128, maxAgents, population)}
              value={agents}
              required
              disabled={!!prior}
              onChange={(e) => setAgents(+e.target.value)}
            />
          </label>
          <label>
            Generations
            <input
              type="number"
              min={1}
              max={10000}
              value={generations}
              required
              onChange={(e) => setGenerations(+e.target.value)}
            />
          </label>
          <label>
            Steps per trial
            <input
              type="number"
              min={1}
              max={2000}
              value={ticks}
              required
              disabled={!!prior}
              onChange={(e) => setTicks(+e.target.value)}
            />
          </label>
          <label>
            Seed
            <input
              required
              type="number"
              min={0}
              max={2147483647}
              value={seed}
              disabled={!!prior}
              onChange={(e) => setSeed(+e.target.value)}
            />
          </label>
        </div>
        <label>
          Starting population
          <select
            value={source}
            onChange={(e) => {
              const r = choices.find((r) => r.id === e.target.value);
              setSource(e.target.value);
              if (r) {
                setAgents(r.agents);
                setSeed(r.seed);
                setPopulation(r.population);
                setTicks(
                  combat && r.skill?.step !== step ? 240 : r.ticksPerEpisode,
                );
              }
            }}
          >
            <option value="">
              {combat
                ? "Choose a saved PvP population"
                : "Choose a saved generalist or branch"}
            </option>
            {choices.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        <p>
          Each generation runs two scored scenarios and one held-out scenario.{" "}
          {agents > 0 ? batches * 3 * generations : 0} training trials across
          all batches. Frozen evaluation runs {Math.min(40, generations)} trials
          without updating weights.
        </p>
        {combat && available && lineage.supported && !choices.length && (
          <p role="status">
            A saved PvP checkpoint with a complete generation is required.
            Active runs cannot be used.
          </p>
        )}
        {online && (!available || (combat && !lineage.supported)) && (
          <p role="status">
            The controller will load specialist sessions on its next restart.
            Let current training finish first.
          </p>
        )}
        {occupied && !current && (
          <p role="status">
            Minecraft is in use. You can review all steps while training
            continues.
          </p>
        )}
        <div className={styles.actions}>
          <button className="primary" disabled={!ready}>
            {prior?.skill?.generalist
              ? "Fine-tune generalist"
              : combat && !prior?.skill
                ? "Fine-tune general PvP"
                : !prior
                  ? "Train step"
                  : prior.skill?.step === step
                    ? "Continue training"
                    : "Transfer and train"}
          </button>
          <button
            className="secondary"
            type="button"
            disabled={!ready || !canEvaluate || generations < 1}
            onClick={() => void start(true)}
          >
            Evaluate frozen champion
          </button>
        </div>
        {plans && (
          <details open={!!plan}>
            <summary>Specialist Full Run</summary>
            <p>
              Train from step {step + 1} through step 4 with up to {generations}{" "}
              generations each. Screen up to three candidates, then confirm the
              leader on two independent panels. Each later step also checks
              retention of the previous lesson.
            </p>
            <div className={styles.actions}>
              <label>
                Promotion threshold (%)
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={threshold}
                  onChange={(e) => setThreshold(+e.target.value)}
                />
              </label>
              <button
                type="button"
                className="primary"
                disabled={!ready || threshold < 1 || threshold > 100}
                onClick={(e) => {
                  if (e.currentTarget.form?.reportValidity())
                    void start(false, true);
                }}
              >
                Start Full Run
              </button>
            </div>
            {owner && owner !== plan && (
              <p>Full Run active on {owner.settings.network}</p>
            )}
            {plan && (
              <>
                <p role="status">
                  Step {plan.step + 1} · {plan.status} · {plan.phase} ·{" "}
                  {plan.trained}/{plan.settings.generations} generations ·{" "}
                  {Math.round(plan.threshold * 100)}% gate
                </p>
                {plan.error && <p role="alert">{plan.error}</p>}
                {plan.champions.map((c) => (
                  <p key={c.step}>
                    <a href={"/?view=training&run=" + c.runId}>
                      Step {c.step + 1} qualified · slot {c.slot}
                    </a>
                    {" · " + (c.rate * 100).toFixed(1) + "% confirmed"}
                    {c.regressionDelta !== undefined &&
                      " · previous step change " +
                        (c.regressionDelta * 100).toFixed(1) +
                        " pp"}
                  </p>
                ))}
                {(plan.scores.length
                  ? plan.scores
                  : (plan.history.at(-1)?.scores ?? [])
                ).map((s) => (
                  <p key={s.runId}>
                    <a href={"/?view=training&run=" + s.runId}>
                      {s.panel} · slot {s.slot}
                    </a>{" "}
                    · {s.wins}/{s.trials} successes
                  </p>
                ))}
                {owner === plan && (
                  <div className={styles.actions}>
                    <button
                      className="secondary"
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void changePlan(
                          plan.status === "paused" ? "resume" : "pause",
                        )
                      }
                    >
                      {plan.status === "paused" ? "Resume" : "Pause"} Full Run
                    </button>
                    <button
                      className="secondary"
                      type="button"
                      disabled={busy}
                      onClick={() => void changePlan("cancel")}
                    >
                      Cancel Full Run
                    </button>
                  </div>
                )}
              </>
            )}
          </details>
        )}
      </form>
      {latest && (
        <footer>
          <strong>
            {latest.id.slice(0, 8)} · Step {latest.spec.skill!.step + 1} ·{" "}
            {latest.status}
          </strong>
          <span>
            {Math.max(0, latest.episode - offset)} /{" "}
            {latest.spec.episodes - offset} trials
          </span>
          {trial && (
            <span>
              {trial.heldOut ? "Held out" : "Latest batch"} ·{" "}
              {"successes" in trial ? trial.successes : trial.wins} /{" "}
              {trial.trials} successes
            </span>
          )}
          <a href={"/?view=training&run=" + latest.id}>Run details</a>
          {current &&
            !current.spec.skill?.planId &&
            ["running", "paused"].includes(current.status) && (
              <button
                className="secondary"
                onClick={() =>
                  act(
                    "runs/" +
                      current.id +
                      (current.status === "paused" ? "/resume" : "/pause"),
                  )
                }
              >
                {current.status === "paused" ? "Resume" : "Pause"}
              </button>
            )}
          {current && !current.spec.skill?.planId && (
            <button
              className="secondary"
              onClick={() => act("runs/" + current.id + "/cancel")}
            >
              Cancel session
            </button>
          )}
        </footer>
      )}
    </section>
  );
}
