"use client";

import { useEffect, useState } from "react";
import type { Run } from "@mlcraft/core";
import {
  locomotionSessions,
  type LocomotionFullRun,
} from "../../../packages/core/src/locomotion";
import { motorTrialPlan } from "../../../packages/core/src/motor";
import { PopulationFitnessChart } from "./neat-stage-fitness";
import { NeatTrainingCharts, neatChartSeries } from "./neat-training-charts";

type Trial = {
  episode: number;
  course: string;
  heldOut: boolean;
  successRate: number;
  generationBestFitness: number;
  species: number;
  meanCompletionMs: number | null;
  meanPathEfficiency: number | null;
  collisionTicks: number;
  falls: number;
  damage: number;
  exploredCells: number;
  failures: Record<string, number>;
};
type Evolution = {
  generationMeanFitness?: number;
  generation: number;
  generationBestFitness: number;
  species: number;
  populationMeanReward: number;
};
type Source = { id: string; session: string; phase: string; agents: number };
const active = new Set(["queued", "running", "paused", "pausing"]);
const jsonl = <T,>(body: string): T[] =>
  body
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as T];
      } catch {
        return [];
      }
    });

export function LocomotionTraining({
  runs,
  online,
  act,
  maxAgents,
}: {
  runs: Run[];
  online: boolean;
  act: (path: string, body?: unknown) => Promise<unknown>;
  maxAgents: number;
}) {
  const locomotionRuns = runs.filter((r) => !!r.spec.locomotion);
  const current = locomotionRuns.find((r) => active.has(r.status));
  const otherRun = runs.find(
    (r) =>
      r.spec.mode === "minecraft" && !r.spec.locomotion && active.has(r.status),
  );
  const [world, setWorld] = useState<{ ready: boolean; reason: string }>();
  const [plans, setPlans] = useState<LocomotionFullRun[]>([]);
  const [sources, setSources] = useState<Source[]>([]);
  const [serviceReady, setServiceReady] = useState(false);
  const [blocker, setBlocker] = useState("");
  const [agents, setAgents] = useState(Math.min(8, maxAgents));
  const [seed, setSeed] = useState(42);
  const [tickMs, setTickMs] = useState(100);
  const [sourceRunId, setSourceRunId] = useState("");
  const [generations, setGenerations] = useState<Record<string, number>>(() =>
    Object.fromEntries(locomotionSessions.map((s) => [s.id, 8])),
  );
  const [steps, setSteps] = useState<Record<string, number>>(() =>
    Object.fromEntries(locomotionSessions.map((s) => [s.id, s.ticks])),
  );
  const [allGenerations, setAllGenerations] = useState(8);
  const [minSuccessRate, setMinSuccessRate] = useState(60);
  const [maxAttempts, setMaxAttempts] = useState(3);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [trials, setTrials] = useState<Trial[]>([]);
  const [evolutions, setEvolutions] = useState<Evolution[]>([]);
  const selected =
    locomotionRuns.find((r) => r.id === selectedId) ??
    current ??
    locomotionRuns[0];
  const plan =
    plans.find((p) => ["running", "paused"].includes(p.status)) ?? plans[0];
  const activePlan = plans.find((p) =>
    ["running", "paused"].includes(p.status),
  );
  const source = sources.find((s) => s.id === sourceRunId);
  const settingsValid =
    Number.isInteger(agents) &&
    agents >= 1 &&
    agents <= Math.min(96, maxAgents) &&
    Number.isInteger(seed) &&
    seed >= 0 &&
    seed <= 2147483647 &&
    Number.isInteger(tickMs) &&
    tickMs >= 20 &&
    tickMs <= 5000 &&
    Number.isFinite(minSuccessRate) &&
    minSuccessRate >= 0 &&
    minSuccessRate <= 100 &&
    Number.isInteger(maxAttempts) &&
    maxAttempts >= 1 &&
    maxAttempts <= 100 &&
    locomotionSessions.every(
      (s) =>
        Number.isInteger(generations[s.id]) &&
        generations[s.id] >= 1 &&
        generations[s.id] <= 10000 &&
        Number.isInteger(steps[s.id]) &&
        steps[s.id] >= 1 &&
        steps[s.id] <= 100000,
    );
  const canStart =
    online &&
    serviceReady &&
    !busy &&
    !current &&
    !otherRun &&
    !blocker &&
    !activePlan &&
    settingsValid &&
    (!source || source.agents === agents);
  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const paths = [
          "phase3b/world",
          "phase3b/full-runs",
          "phase3b/saved-models",
          "phase3c/full-runs",
          "phase3d/full-runs",
          "phase3a/full-runs",
          "phase3a/terrain-runs",
        ];
        const responses = await Promise.all(
          paths.map((path) =>
            fetch(`/api/control/${path}`, {
              signal: controller.signal,
              cache: "no-store",
            }),
          ),
        );
        setServiceReady(responses.slice(0, 3).every((r) => r.ok));
        if (responses[0].ok) setWorld(await responses[0].json());
        if (responses[1].ok) setPlans(await responses[1].json());
        if (responses[2].ok) setSources((await responses[2].json()).sources);
        const others = await Promise.all(
          responses
            .slice(3)
            .map(async (r) =>
              r.ok ? ((await r.json()) as Array<{ status: string }>) : [],
            ),
        );
        const index = others.findIndex((list) =>
          list.some((p) => p.status === "running"),
        );
        setBlocker(
          index < 0
            ? ""
            : `${["Phase 3C mining", "Phase 3D combat", "Phase 3A motor", "Phase 3A terrain"][index]} training is running. Finish or stop it before starting locomotion.`,
        );
      } catch {
        if (!controller.signal.aborted) setServiceReady(false);
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 4000);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [online]);
  useEffect(() => {
    setTrials([]);
    setEvolutions([]);
    if (!online || !selected) return;
    const controller = new AbortController();
    async function load() {
      try {
        const base = `/api/control/runs/${selected!.id}/artifacts/`;
        const [a, b] = await Promise.all([
          fetch(base + "locomotion-trials.jsonl", {
            signal: controller.signal,
            cache: "no-store",
          }),
          fetch(base + "evolution.jsonl", {
            signal: controller.signal,
            cache: "no-store",
          }),
        ]);
        if (a.ok) setTrials(jsonl<Trial>(await a.text()));
        if (b.ok) setEvolutions(jsonl<Evolution>(await b.text()));
      } catch {}
    }
    void load();
    const timer = active.has(selected.status)
      ? setInterval(() => void load(), 5000)
      : undefined;
    return () => {
      controller.abort();
      if (timer) clearInterval(timer);
    };
  }, [online, selected?.id, selected?.status]);
  async function perform(path: string, body: unknown = {}) {
    setBusy(true);
    setError("");
    try {
      const result = (await act(path, body)) as
        { id?: string; spec?: unknown; stages?: unknown } | undefined;
      if (result?.spec && result.id) setSelectedId(result.id);
      if (result?.stages)
        setPlans((old) => [
          result as LocomotionFullRun,
          ...old.filter((p) => p.id !== result.id),
        ]);
      return result;
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const trialCount = motorTrialPlan(
    1,
    Math.max(1, agents),
  ).episodesPerEvolution;
  const latest = trials.at(-1);
  return (
    <div className="locomotion-training interaction-training">
      <section className="panel">
        <div className="eyebrow">PHASE 3B</div>
        <h3>Locomotion training</h3>
        <p>
          Learn coordinate travel and exploration through eleven substages.
          Movement uses normal player controls, local terrain rays, physics and
          the current waypoint. Full population checkpoints carry learning
          between stages.
        </p>
        <p>
          Each genome receives two training trials and one held-out trial per
          generation. L9 tests a frozen champion on unseen layouts. L10
          continues mixed training until paused or cancelled.
        </p>
        {!serviceReady && online && (
          <p role="status">
            Phase 3B is unavailable on the connected control service. Restart
            the service after updating.
          </p>
        )}
        {blocker && (
          <p role="status">
            {blocker} <a href="/?view=training">View current training</a>
          </p>
        )}
        {otherRun && (
          <p role="status">
            Minecraft run {otherRun.id.slice(0, 8)} is {otherRun.status}.
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <button
          type="button"
          disabled={!canStart || world?.ready}
          onClick={() => perform("phase3b/world")}
        >
          Prepare locomotion world
        </button>
        <span className="locomotion-world-status">
          {world?.ready
            ? "Locomotion world ready"
            : (world?.reason ?? "Checking world")}
        </span>
        <div className="form-grid">
          <label>
            Agents
            <input
              type="number"
              min={1}
              max={Math.min(96, maxAgents)}
              value={agents}
              onChange={(e) => setAgents(Number(e.target.value))}
            />
          </label>
          <label>
            Seed
            <input
              type="number"
              min={0}
              max={2147483647}
              value={seed}
              onChange={(e) => setSeed(Number(e.target.value))}
            />
          </label>
          <label>
            Step interval (ms)
            <input
              type="number"
              min={20}
              max={5000}
              value={tickMs}
              onChange={(e) => setTickMs(Number(e.target.value))}
            />
          </label>
          <label>
            Starting population
            <select
              value={sourceRunId}
              onChange={(e) => {
                setSourceRunId(e.target.value);
                const s = sources.find((s) => s.id === e.target.value);
                if (s) setAgents(s.agents);
              }}
            >
              <option value="">New population</option>
              {sources.map((s) => (
                <option key={s.id} value={s.id}>
                  Phase {s.phase} · {s.session} · {s.agents} agents ·{" "}
                  {s.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Required held-out success (%)
            <input
              type="number"
              min={0}
              max={100}
              value={minSuccessRate}
              onChange={(e) => setMinSuccessRate(Number(e.target.value))}
            />
          </label>
          <label>
            Attempts per substage
            <input
              type="number"
              min={1}
              max={100}
              value={maxAttempts}
              onChange={(e) => setMaxAttempts(Number(e.target.value))}
            />
          </label>
        </div>
        {source && source.agents !== agents && (
          <p role="alert">
            Population transfer requires {source.agents} agents.
          </p>
        )}
      </section>
      <section className="panel" id="locomotion-curriculum">
        <div className="panel-heading">
          <div>
            <h3>Training curriculum</h3>
            <p>
              Set generations per substage, run one stage, or train the full
              sequence with automatic progression.
            </p>
          </div>
          <label>
            Generations for all
            <input
              type="number"
              min={1}
              max={10000}
              value={allGenerations}
              onChange={(e) => setAllGenerations(Number(e.target.value))}
            />
            <button
              type="button"
              disabled={
                !Number.isInteger(allGenerations) ||
                allGenerations < 1 ||
                allGenerations > 10000
              }
              onClick={() =>
                setGenerations(
                  Object.fromEntries(
                    locomotionSessions.map((s) => [s.id, allGenerations]),
                  ),
                )
              }
            >
              Apply to all
            </button>
          </label>
        </div>
        <div className="locomotion-curriculum">
          {locomotionSessions.map((s) => (
            <article className="locomotion-stage" key={s.id}>
              <div>
                <strong>
                  {s.id} · {s.name}
                </strong>
                <p>{s.detail}</p>
                <small>
                  {steps[s.id]} steps per trial ·{" "}
                  {s.id === "L9" ? "evaluation" : "training"}
                </small>
              </div>
              <label>
                Generations
                <input
                  aria-label={`${s.id} generations`}
                  type="number"
                  min={1}
                  max={10000}
                  value={generations[s.id]}
                  onChange={(e) =>
                    setGenerations((old) => ({
                      ...old,
                      [s.id]: Number(e.target.value),
                    }))
                  }
                />
                <small>{generations[s.id] * trialCount} trials</small>
                <span>Steps per trial</span>
                <input
                  aria-label={`${s.id} steps per trial`}
                  type="number"
                  min={1}
                  max={100000}
                  value={steps[s.id]}
                  onChange={(e) =>
                    setSteps((old) => ({
                      ...old,
                      [s.id]: Number(e.target.value),
                    }))
                  }
                />
              </label>
              <button
                type="button"
                disabled={!canStart || (s.id === "L9" && !source)}
                onClick={() =>
                  perform("phase3b/sessions", {
                    session: s.id,
                    agents,
                    seed,
                    tickMs,
                    generations: generations[s.id],
                    ticksPerEpisode: steps[s.id],
                    ...(sourceRunId ? { sourceRunId } : {}),
                  })
                }
              >
                {s.id === "L9"
                  ? "Evaluate"
                  : s.id === "L10"
                    ? "Train continuously"
                    : "Train substage"}
              </button>
            </article>
          ))}
        </div>
        <button
          type="button"
          disabled={!canStart}
          onClick={() =>
            perform("phase3b/full-runs", {
              agents,
              seed,
              tickMs,
              minSuccessRate: minSuccessRate / 100,
              maxAttempts,
              ...(sourceRunId ? { sourceRunId } : {}),
              stages: locomotionSessions.map((s) => ({
                session: s.id,
                generations: generations[s.id],
                ticksPerEpisode: steps[s.id],
              })),
            })
          }
        >
          Start Full Run
        </button>
        <p>
          Advance when held-out success reaches {minSuccessRate}%. Training
          extends for up to {maxAttempts} attempts, then pauses for review.
          Evaluation failures pause before continuous training.
        </p>
      </section>
      {plan && (
        <section className="panel">
          <h3>Locomotion Full Run · {plan.status}</h3>
          <p>
            {plan.id.slice(0, 8)} · {plan.agents} agents · current{" "}
            {plan.stages[plan.stageIndex]?.session ?? "complete"}
            {plan.pendingStageIndex !== undefined
              ? ` · changing to ${plan.stages[plan.pendingStageIndex].session}`
              : ""}
          </p>
          {plan.error && <p role="status">{plan.error}</p>}
          {activePlan && (
            <div className="input-actions">
              {plan.status === "running" && (
                <button
                  type="button"
                  disabled={busy || !online || current?.status === "queued"}
                  onClick={() => perform(`phase3b/full-runs/${plan.id}/pause`)}
                >
                  Pause Full Run
                </button>
              )}
              {plan.status === "paused" && (
                <button
                  type="button"
                  disabled={busy || !online || current?.status === "pausing"}
                  onClick={() => perform(`phase3b/full-runs/${plan.id}/resume`)}
                >
                  Resume Full Run
                </button>
              )}
              <button
                type="button"
                disabled={busy || !online}
                onClick={() => perform(`phase3b/full-runs/${plan.id}/cancel`)}
              >
                Cancel Full Run
              </button>
              <button
                type="button"
                disabled={
                  busy ||
                  !online ||
                  plan.stageIndex === 0 ||
                  plan.pendingStageIndex !== undefined
                }
                onClick={() =>
                  perform(`phase3b/full-runs/${plan.id}/previous-stage`)
                }
              >
                Previous substage
              </button>
              <button
                type="button"
                disabled={
                  busy ||
                  !online ||
                  plan.stageIndex >= plan.stages.length - 1 ||
                  plan.pendingStageIndex !== undefined
                }
                onClick={() =>
                  perform(`phase3b/full-runs/${plan.id}/next-stage`)
                }
              >
                Next substage
              </button>
            </div>
          )}
          <div className="locomotion-plan-stages">
            {plan.stages.map((s, i) => (
              <div
                key={s.session}
                className={i === plan.stageIndex ? "active" : ""}
              >
                <strong>{s.session}</strong>
                <span>
                  {i === plan.stageIndex
                    ? "Current"
                    : i < plan.stageIndex
                      ? s.runIds.length
                        ? "Finished"
                        : "Skipped"
                      : "Pending"}
                </span>
                {s.runIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedId(s.runIds.at(-1)!)}
                  >
                    View trials
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
      <section className="panel">
        <h3>Trial performance and checkpoints</h3>
        {selected ? (
          <>
            <label>
              Locomotion run
              <select
                value={selected.id}
                onChange={(e) => setSelectedId(e.target.value)}
              >
                {locomotionRuns.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.spec.locomotion} · {r.status} · {r.id.slice(0, 8)}
                  </option>
                ))}
              </select>
            </label>
            <p>
              {selected.spec.locomotion} · {selected.status} · trial{" "}
              {selected.episode}/{selected.spec.episodes}
              {selected.error ? ` · ${selected.error}` : ""}
            </p>
            {!activePlan && current && (
              <div className="input-actions">
                {current.status === "running" && (
                  <button
                    disabled={busy}
                    onClick={() => perform(`runs/${current.id}/pause`)}
                  >
                    Pause
                  </button>
                )}
                {current.status === "paused" && (
                  <button
                    disabled={busy}
                    onClick={() => perform(`runs/${current.id}/resume`)}
                  >
                    Resume
                  </button>
                )}
                <button
                  disabled={busy}
                  onClick={() => perform(`runs/${current.id}/cancel`)}
                >
                  Cancel
                </button>
              </div>
            )}
            {canStart &&
              selected.spec.component === "pipeline" &&
              sources.some((s) => s.id === selected.id) && (
                <button
                  type="button"
                  onClick={() =>
                    perform("phase3b/resume", {
                      runId: selected.id,
                      additionalGenerations: allGenerations,
                    })
                  }
                >
                  Continue checkpoint for {allGenerations} generations
                </button>
              )}
            {selected.spec.component === "pipeline" && (
              <PopulationFitnessChart generations={evolutions} complete={!active.has(selected.status)} />
            )}
            <NeatTrainingCharts
              outcome={{
                name: "success",
                description:
                  "Completed routes or exploration requests per trial",
                series: neatChartSeries(
                  trials,
                  "Trial",
                  (r) => r.episode,
                  (r) => r.successRate * 100,
                ),
              }}
              reward={neatChartSeries(
                evolutions,
                "Generation",
                (r) => r.generation,
                (r) => r.populationMeanReward,
              )}
              fitness={neatChartSeries(
                evolutions,
                "Generation",
                (r) => r.generation,
                (r) => r.generationBestFitness,
              )}
              species={neatChartSeries(
                evolutions,
                "Generation",
                (r) => r.generation,
                (r) => r.species,
              )}
              extras={[
                {
                  title: "Held-out success",
                  description: "Trials excluded from fitness selection",
                  label: "Success",
                  color: "#72e0ac",
                  suffix: "%",
                  series: neatChartSeries(
                    trials.filter((r) => r.heldOut),
                    "Trial",
                    (r) => r.episode,
                    (r) => r.successRate * 100,
                  ),
                },
                {
                  title: "Completion time",
                  description: "Mean active time for successful routes",
                  label: "Time",
                  color: "#79c9ef",
                  suffix: " s",
                  series: neatChartSeries(
                    trials,
                    "Trial",
                    (r) => r.episode,
                    (r) =>
                      r.meanCompletionMs === null
                        ? null
                        : r.meanCompletionMs / 1000,
                  ),
                },
                {
                  title: "Path efficiency",
                  description:
                    "Straight route distance divided by distance travelled for successes",
                  label: "Efficiency",
                  color: "#b4a0f5",
                  suffix: "%",
                  series: neatChartSeries(
                    trials,
                    "Trial",
                    (r) => r.episode,
                    (r) =>
                      r.meanPathEfficiency === null
                        ? null
                        : r.meanPathEfficiency * 100,
                  ),
                },
                {
                  title: "Collisions",
                  description:
                    "Mean movement steps with a horizontal collision",
                  label: "Steps",
                  color: "#e8b875",
                  series: neatChartSeries(
                    trials,
                    "Trial",
                    (r) => r.episode,
                    (r) => r.collisionTicks,
                  ),
                },
                {
                  title: "Falls",
                  description: "Mean unprotected descents per agent",
                  label: "Falls",
                  color: "#f09d83",
                  series: neatChartSeries(
                    trials,
                    "Trial",
                    (r) => r.episode,
                    (r) => r.falls,
                  ),
                },
                {
                  title: "Exploration coverage",
                  description: "Mean distinct local 3 × 3 regions visited",
                  label: "Regions",
                  color: "#79c9ef",
                  series: neatChartSeries(
                    trials,
                    "Trial",
                    (r) => r.episode,
                    (r) => r.exploredCells,
                  ),
                },
              ]}
            />
            {latest && (
              <p>
                Latest: {Math.round(latest.successRate * 100)}% success ·{" "}
                {latest.course} · {latest.heldOut ? "held-out" : "training"} ·
                failures:{" "}
                {Object.entries(latest.failures)
                  .map(([k, v]) => `${k.toLowerCase()} ${v}`)
                  .join(", ") || "none"}
              </p>
            )}
            <div className="input-actions">
              <a
                href={`/api/control/runs/${selected.id}/artifacts/locomotion-trials.jsonl`}
              >
                Download trial outcomes
              </a>
              <a
                href={`/api/control/runs/${selected.id}/artifacts/checkpoint.json`}
              >
                Download checkpoint
              </a>
            </div>
          </>
        ) : (
          <p>
            Start a substage or Full Run to see trials, fitness, safety
            measurements and checkpoint controls.
          </p>
        )}
      </section>
    </div>
  );
}
