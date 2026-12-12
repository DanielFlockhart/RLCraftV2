"use client";

import { useState } from "react";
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

export function SkillTraining({
  stage,
  runs,
  act,
  online,
  maxAgents,
  metrics,
  available,
}: {
  stage: string;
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
  const [name, ...steps] = phase3Networks[network];
  const history = runs.filter((r) => r.spec.skill?.network === network);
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
    : history
        .filter(
          (r) =>
            !active(r.status) &&
            r.spec.component === "pipeline" &&
            r.episode > 0,
        )
        .map((r) => ({
          id: r.id,
          skill: r.spec.skill,
          population: r.spec.skill!.population,
          seed: r.spec.seed,
          agents: r.spec.agents,
          ticksPerEpisode: r.spec.ticksPerEpisode,
          tickMs: r.spec.tickMs,
          label:
            "Step " +
            (r.spec.skill!.step + 1) +
            " \u00b7 " +
            r.id.slice(0, 8) +
            " \u00b7 " +
            r.episode +
            " trials \u00b7 " +
            r.status,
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
    agents <= population &&
    (combat
      ? lineage.supported && !!prior && agents <= maxAgents
      : !source || !!prior);
  const batches = Math.ceil(population / agents);
  function select(id: NetworkId) {
    choose(id);
    setStep(0);
    setSource("");
    setTicks(id === "3G.2" ? 360 : id.startsWith("3D") ? 240 : 150);
  }
  const canEvaluate =
    !!prior &&
    (!combat ||
      lineage.records.some(
        (r) => r.id === source && combatSourceAllowed(r, network, step, true),
      ));
  async function start(evaluate: boolean) {
    if (!ready || (evaluate && !canEvaluate)) return;
    setBusy(true);
    try {
      await act("phase3/skills", {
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
        evaluate,
      });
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
              {combat ? "Choose a saved PvP population" : "New population"}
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
            {combat && !prior?.skill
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
          {current && ["running", "paused"].includes(current.status) && (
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
          {current && (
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
