"use client";
import { useEffect, useMemo, useState } from "react";
import type { CombatFullRun, CombatSession, Metric, Run } from "@mlcraft/core";
import { combatSessions, combatSetup, combatTrialPlan, MAX_COMBAT_POPULATION } from "../../../packages/core/src/combat";
import { summarizeCombatFitness, type CombatFitnessSegment } from "../../../packages/core/src/combat-fitness";
import { CombatFullRunPanel, type CombatPlanFitness } from "./combat-full-run";
import { CombatArchitectures } from "./combat-architecture";
import { NeatStageFitnessChart, type StageFitnessPoint } from "./neat-stage-fitness";
import { NeatTrainingCharts, neatChartSeries } from "./neat-training-charts";

type WorldStatus = { ready: boolean; server: string; reason: string };
type CombatHistory = {
  trials: Array<NonNullable<Metric["combat"]> & { episode: number }>;
  evolutions: Array<CombatFitnessSegment["evolutions"][number] & {
    bestFitness: number; generationBestFitness?: number; species: number; generationBestWins?: number;
  }>;
  episodes: Array<CombatFitnessSegment["episodes"][number] & { reward: number }>;
};
const emptyHistory: CombatHistory = { trials: [], evolutions: [], episodes: [] };
const terminal = new Set(["completed", "interrupted", "failed", "cancelled"]);
function jsonl<T>(body: string): T[] {
  return body
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as T];
      } catch {
        return [];
      }
    });
}

async function readCombatHistory(runId: string, signal: AbortSignal): Promise<CombatHistory> {
  async function read<T>(name: string): Promise<T[]> {
    const response = await fetch(`/api/control/runs/${runId}/artifacts/${name}`, {
      cache: "no-store",
      signal,
    });
    if (response.status === 404) return [];
    if (!response.ok) throw new Error(`Could not load ${name}: ${response.status}`);
    return jsonl<T>(await response.text());
  }
  const [trials, evolutions, episodes] = await Promise.all([
    read<CombatHistory["trials"][number]>("combat-trials.jsonl"),
    read<CombatHistory["evolutions"][number]>("evolution.jsonl"),
    read<CombatFitnessSegment["episodes"][number]>("episodes.jsonl"),
  ]);
  return {
    trials,
    evolutions,
    episodes: episodes.map(({ episode, agents, combat }) => ({
      episode,
      agents: agents.map(({ reward }) => ({ reward })),
      combat: combat && { trials: combat.trials },
      reward: agents.reduce((sum, agent) => sum + agent.reward, 0) / Math.max(1, agents.length),
    })),
  };
}

function mergeHistoryRows<T>(rows: T[], index: (row: T) => number): T[] {
  return [...new Map(rows.map((row) => [index(row), row])).values()]
    .sort((a, b) => index(a) - index(b));
}

function useCombatPlanFitness(plan: CombatFullRun | undefined, runs: Run[], online: boolean) {
  const [fitness, setFitness] = useState<CombatPlanFitness>();
  const planId = plan?.id;
  const activeRun = runs.find((run) => run.id === plan?.stages[plan.stageIndex]?.runIds.at(-1));
  const activeEvolution = activeRun
    ? Math.floor(Math.max(0, activeRun.episode - 1) /
        combatTrialPlan(1, activeRun.spec.agents, activeRun.spec.combatPopulation).episodesPerEvolution)
    : 0;
  const revision = plan
    ? `${plan.status}:${plan.stageIndex}:${activeRun?.status}:${activeEvolution}:${plan.stages.map((stage) => stage.runIds.join(",")).join("|")}`
    : "";
  useEffect(() => {
    if (!online || !planId) return;
    const controller = new AbortController();
    fetch(`/api/control/phase3d/full-runs/${planId}/fitness`, {
      cache: "no-store", signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) return;
      const result: CombatPlanFitness = await response.json();
      if (!controller.signal.aborted) setFitness(result);
    }).catch(() => {});
    return () => controller.abort();
  }, [online, planId, revision]);
  return fitness?.id === planId ? fitness : undefined;
}

export function CombatTraining({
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
  const combatRuns = runs.filter((run) => run.spec.stage === "pvp" && !run.spec.skill);
  const current = combatRuns.find((run) =>
    ["running", "queued", "paused", "pausing"].includes(run.status),
  );
  const otherMinecraftActive = runs.some(
    (run) =>
      run.spec.mode === "minecraft" &&
      (run.spec.stage !== "pvp" || !!run.spec.skill) &&
      ["running", "queued", "paused", "pausing"].includes(run.status),
  );
  const [world, setWorld] = useState<WorldStatus>();
  const [busy, setBusy] = useState(false);
  const [clearArmed, setClearArmed] = useState(false);
  const [clearResult, setClearResult] = useState("");
  const [checkpointRunIds, setCheckpointRunIds] = useState<string[]>();
  const [agents, setAgents] = useState(Math.min(32, maxAgents));
  const [population, setPopulation] = useState(256);
  const [generations, setGenerations] = useState(40);
  const [ticksPerEpisode, setTicksPerEpisode] = useState(240);
  const [tickMs, setTickMs] = useState(100);
  const [seed, setSeed] = useState(43);
  const [sourceRunId, setSourceRunId] = useState("");
  const [evaluationSource, setEvaluationSource] = useState("baseline");
  const [combatObjective, setCombatObjective] = useState<NonNullable<Run["spec"]["combatObjective"]>>("defeat");
  const [evaluationSession, setEvaluationSession] = useState<CombatSession>("C0");
  const [resumeRunId, setResumeRunId] = useState("");
  const [additionalEpisodes, setAdditionalEpisodes] = useState(64);
  const [selectedRunId, setSelectedRunId] = useState("");
  const [plans, setPlans] = useState<CombatFullRun[]>([]);
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [history, setHistory] = useState<CombatHistory & { key: string; averageFitness: StageFitnessPoint[] }>();
  const selected =
    combatRuns.find((run) => run.id === selectedRunId) ?? combatRuns[0];
  const selectedPlan = plans.find((plan) => plan.id === selectedPlanId) ??
    plans.find((plan) => ["running", "paused"].includes(plan.status));
  const performancePlanId = selected?.spec.combatFullRunId;
  const performanceStage = selected?.spec.combatFullRunStage;
  const performancePlan = plans.find((plan) => plan.id === performancePlanId);
  const selectedPlanFitness = useCombatPlanFitness(selectedPlan, combatRuns, online);
  const otherPlanFitness = useCombatPlanFitness(
    performancePlan?.id === selectedPlan?.id ? undefined : performancePlan,
    combatRuns,
    online,
  );
  const performancePlanFitness = performancePlanId === selectedPlan?.id ? selectedPlanFitness : otherPlanFitness;
  const historyIds = new Set<string>();
  for (let run: Run | undefined = selected; run && !historyIds.has(run.id);) {
    historyIds.add(run.id);
    const { combatResume, combatTransfer, combatRebatch }: Run["spec"] = run.spec;
    if (!combatResume || combatTransfer || combatRebatch || run.spec.component !== "pipeline") break;
    run = combatRuns.find((candidate) => candidate.id === combatResume);
  }
  const historyKey = [...historyIds].reverse().join(",");
  const selectedHistory = history?.key === historyKey ? history : undefined;
  const { trials, evolutions, episodes: episodesHistory } = selectedHistory ?? emptyHistory;
  const trialWinRate = useMemo(() => neatChartSeries(
    trials, "Trial", (row) => row.episode, (row) => row.winRate * 100, undefined, (row) => row.trials,
  ), [trials]);
  const lastTimedTrial = trials.findLast((row) => row.timing);
  const combatTiming = lastTimedTrial?.timing;
  const stageFitness = performanceStage === undefined ? undefined : performancePlanFitness?.stages[performanceStage];
  const averageFitness = performancePlanId
    ? (stageFitness?.points ?? []).map(({ stageGeneration, meanFitness }) => ({ stageGeneration, fitness: meanFitness }))
    : selectedHistory?.averageFitness ?? [];
  const compatibleBatch = Number.isInteger(agents) && agents >= 1 && agents <= maxAgents &&
    Number.isInteger(population) && population >= Math.max(8, agents) && population <= MAX_COMBAT_POPULATION;
  const trialPlan = compatibleBatch ? combatTrialPlan(1, agents, population) : undefined;
  const episodes = generations * (trialPlan?.episodesPerEvolution ?? 0);
  const activeTrial = current?.spec.component === "pipeline" && current.episode > 0
    ? combatTrialPlan(current.episode, current.spec.agents, current.spec.combatPopulation)
    : undefined;
  const evaluationTrials = selected?.spec.component === "evaluation" ? trials.filter((row) => row.evaluation) : [];
  const evaluationWins = evaluationTrials.reduce((sum, row) => sum + row.wins, 0);
  const evaluationCount = evaluationTrials.reduce((sum, row) => sum + row.trials, 0);
  const evaluationDeaths = evaluationTrials.reduce((sum, row) => sum + (row.deaths ?? 0), 0);
  const combatRunKey = combatRuns.map((run) => `${run.id}:${run.status}`).join("|");
  const currentId = current?.id;
  const resumedFrom = current?.spec.component === "pipeline" &&
    !current.spec.combatTransfer && !current.spec.combatRebatch
    ? current.spec.combatResume
    : undefined;
  useEffect(() => {
    if (currentId && resumedFrom)
      setSelectedRunId((id) => id === resumedFrom ? currentId : id);
  }, [currentId, resumedFrom]);
  useEffect(() => {
    if (!online) return;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    async function poll() {
      try {
        const response = await fetch("/api/control/phase3d/full-runs", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (response.ok) setPlans(await response.json());
      } catch {}
      if (!controller.signal.aborted) timer = setTimeout(poll, 3000);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [online]);
  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    fetch("/api/control/phase3d/saved-models", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (response.ok) setCheckpointRunIds((await response.json()).checkpointRunIds);
      }).catch(() => {});
    return () => controller.abort();
  }, [online, combatRunKey]);
  useEffect(() => {
    if (!online) return;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    const runIds = historyKey ? historyKey.split(",") : [];
    const archived = new Map<string, CombatHistory>();
    async function poll() {
      try {
        const response = await fetch("/api/control/phase3d/world", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (response.ok) setWorld(await response.json());
        if (runIds.length) {
          const segments = await Promise.all(runIds.map(async (id) => {
            const segment = archived.get(id) ?? await readCombatHistory(id, controller.signal);
            if (id !== runIds.at(-1)) archived.set(id, segment);
            return segment;
          }));
          if (!controller.signal.aborted) setHistory({
            key: historyKey,
            trials: mergeHistoryRows(segments.flatMap((row) => row.trials), (row) => row.episode),
            evolutions: mergeHistoryRows(segments.flatMap((row) => row.evolutions), (row) => row.generation),
            episodes: mergeHistoryRows(segments.flatMap((row) => row.episodes), (row) => row.episode),
            averageFitness: summarizeCombatFitness(segments.flatMap((segment, index) => {
              const run = combatRuns.find((candidate) => candidate.id === runIds[index]);
              return run?.spec.component === "pipeline" && !run.spec.combatFullRunId
                ? [{ ...segment, runId: run.id, agents: run.spec.agents, population: run.spec.combatPopulation }]
                : [];
            })).map(({ stageGeneration, meanFitness }) => ({ stageGeneration, fitness: meanFitness })),
          });
        }
      } catch {}
      if (!controller.signal.aborted) timer = setTimeout(poll, 3000);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [online, historyKey]);
  const eligibleSources = combatRuns.filter(
    (run) =>
      run.status === "completed" && run.spec.component === "pipeline" &&
      combatTrialPlan(1, run.spec.agents, run.spec.combatPopulation).population === population &&
      run.spec.seed === seed &&
      (!checkpointRunIds || checkpointRunIds.includes(run.id)),
  );
  const source = eligibleSources.find((run) => run.id === sourceRunId);
  const resumable = combatRuns.filter((run) => {
    if (!terminal.has(run.status) || run.spec.component !== "pipeline") return false;
    if (!checkpointRunIds || checkpointRunIds.includes(run.id)) return true;
    if (!run.spec.combatFullRunId || run.episode !== 0 ||
      !["failed", "cancelled"].includes(run.status)) return false;
    const stageIndex = run.spec.combatFullRunStage ?? 0;
    return stageIndex === 0 || combatRuns.some((candidate) =>
      candidate.spec.combatFullRunId === run.spec.combatFullRunId &&
      candidate.spec.combatFullRunStage === stageIndex - 1 &&
      checkpointRunIds.includes(candidate.id));
  });
  const resume =
    resumable.find((run) => run.id === resumeRunId) ?? resumable[0];
  const retryFullRun = !!resume?.spec.combatFullRunId &&
    ["failed", "cancelled"].includes(resume.status) && resume.episode === 0;
  async function perform(path: string, body: unknown = {}) {
    setBusy(true);
    try {
      await act(path, body);
    } finally {
      setBusy(false);
    }
  }
  async function clearSavedModels() {
    setBusy(true);
    try {
      const result = await act("phase3d/saved-models/clear", {
        confirm: "CLEAR COMBAT CHECKPOINTS",
      }) as { runs: number; removedFiles: number } | undefined;
      if (result) {
        setClearResult(`Removed ${result.removedFiles} saved files across ${result.runs} combat runs.`);
        setCheckpointRunIds([]);
        setSourceRunId("");
        setResumeRunId("");
        setClearArmed(false);
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="motor-training combat-training">
      <div className="panel">
        <h3>Combat training · NEAT in Minecraft</h3>
        <p>
          Each agent fights separately in a 3D arena. {combatSessions.length}{" "}
          sessions change the opponent, weapon, armor and shield. Every genome
          receives three trials before NEAT evolves the population.
        </p>
        <p>
          <strong>Inputs:</strong> mob type and temperament, multiple opponents,
          movement and special status, player health, equipment, attack
          cooldown, pose and local geometry. <strong>Actions:</strong> movement,
          aim, melee attack, shield block and item use.
        </p>
        <div className="combat-clear-control">
          {!clearArmed ? (
            <button type="button" disabled={!online || busy || !!current}
              onClick={() => { setClearResult(""); setClearArmed(true); }}>
              Clear saved combat models/checkpoints
            </button>
          ) : (
            <div className="combat-clear-confirm">
              <p>This permanently removes local combat population checkpoints and model snapshots from all saved combat runs. Training history and graphs remain. Old runs cannot be continued afterward.</p>
              <div className="input-actions">
                <button type="button" disabled={busy || !online || !!current}
                  onClick={() => void clearSavedModels()}>Confirm clear</button>
                <button type="button" disabled={busy} onClick={() => setClearArmed(false)}>Cancel</button>
              </div>
            </div>
          )}
          {clearResult && <small role="status">{clearResult}</small>}
        </div>
        <button
          type="button"
          disabled={
            !online || busy || !!current || otherMinecraftActive || world?.ready
          }
          onClick={() => perform("phase3d/world")}
        >
          Prepare combat world
        </button>
        <span role="status">
          {" "}
          {world?.ready
            ? "Combat world ready"
            : (world?.reason ?? "Checking combat world…")}
        </span>
        {otherMinecraftActive && (
          <p role="status">
            Stop the active Minecraft training run before switching to the
            combat world.
          </p>
        )}
      </div>
      <CombatArchitectures runs={combatRuns} online={online} currentRunId={current?.id} />
      <div className="panel">
        <h3>Training settings</h3>
        {activeTrial && current && <p role="status">
          {activeTrial.population} genomes · {current.spec.agents} agents per batch · Generation {activeTrial.evolution + 1}, scenario {activeTrial.scenario + 1}, batch {activeTrial.batch + 1} of {activeTrial.batches}
        </p>}
        <div className="input-limit-grid">
          <label>
            <span>Agents per batch</span>
            <input
              type="number"
              min={1}
              max={maxAgents}
              value={agents}
              onChange={(event) => setAgents(Number(event.target.value))}
            />
          </label>
          <label>
            <span>Population size</span>
            <input type="number" min={Math.max(8, agents)} max={MAX_COMBAT_POPULATION}
              value={population} onChange={(event) => setPopulation(Number(event.target.value))} />
          </label>
          <label>
            <span>Generations</span>
            <input
              type="number"
              min={1}
              max={Math.floor(100000 / (trialPlan?.episodesPerEvolution ?? 1))}
              value={generations}
              onChange={(event) => setGenerations(Number(event.target.value))}
            />
          </label>
          <label>
            <span>Steps per trial</span>
            <input
              type="number"
              min={1}
              max={100000}
              value={ticksPerEpisode}
              onChange={(event) =>
                setTicksPerEpisode(Number(event.target.value))
              }
            />
          </label>
          <label>
            <span>Step interval (ms)</span>
            <input
              type="number"
              min={20}
              max={5000}
              value={tickMs}
              onChange={(event) => setTickMs(Number(event.target.value))}
            />
          </label>
          <label>
            <span>Training seed</span>
            <input
              type="number"
              min={0}
              max={2147483647}
              value={seed}
              onChange={(event) => setSeed(Number(event.target.value))}
            />
          </label>
          <label>
            <span>Transfer complete population from</span>
            <select
              value={sourceRunId}
              onChange={(event) => setSourceRunId(event.target.value)}
            >
              <option value="">Start a new population</option>
              {eligibleSources.map((run) => (
                <option key={run.id} value={run.id}>
                  {run.spec.combat} · {run.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
        </div>
        {trialPlan && <p>{trialPlan.batches} batches per scenario, {trialPlan.episodesPerEvolution} trial episodes per generation.</p>}
        {source && (
          <p>
            All genomes, species and network structure carry forward from{" "}
            {source.spec.combat}. Fitness resets for the new combat session.
          </p>
        )}
      </div>
      <CombatFullRunPanel
        runs={runs}
        online={online}
        act={act}
        agents={agents}
        population={population}
        validBatch={compatibleBatch}
        seed={seed}
        tickMs={tickMs}
        checkpointRunIds={checkpointRunIds}
        plans={plans}
        selected={selectedPlan}
        selectPlan={setSelectedPlanId}
        fitness={selectedPlanFitness}
      />
      <div className="panel">
        <h3>Continue from checkpoint</h3>
        <div className="input-limit-grid">
          <label>
            <span>Previous run</span>
            <select
              value={resume?.id ?? ""}
              onChange={(event) => setResumeRunId(event.target.value)}
            >
              {!resumable.length && (
                <option value="">No previous combat runs</option>
              )}
              {resumable.map((run) => (
                <option key={run.id} value={run.id}>
                  {run.spec.combat}{run.spec.combatDuel ? " duel" : ""} · {run.id.slice(0, 8)} · {run.status}
                </option>
              ))}
            </select>
          </label>
          {!retryFullRun && <label>
            <span>Additional trials</span>
            <input
              type="number"
              min={1}
              max={100000}
              value={additionalEpisodes}
              onChange={(event) =>
                setAdditionalEpisodes(Number(event.target.value))
              }
            />
          </label>}
        </div>
        <button
          type="button"
          disabled={!online || busy || !!current || !resume}
          onClick={() =>
            resume &&
            perform("phase3d/resume", { runId: resume.id, additionalEpisodes })
          }
        >
          {retryFullRun ? `Resume Full Run at ${resume?.spec.combat}` : "Continue full population"}
        </button>
        {retryFullRun && <p>This stage has no checkpoint yet. The Full Run will retry it from the previous completed stage's full population.</p>}
      </div>
      {combatRuns.length > 0 && (
        <div className="panel">
          <h3>Combat performance</h3>
          <label>
            Run{" "}
            <select
              value={selected?.id ?? ""}
              onChange={(event) => setSelectedRunId(event.target.value)}
            >
              {combatRuns.map((run) => (
                <option key={run.id} value={run.id}>
                  {run.spec.combat}{run.spec.combatDuel ? " duel" : ""} · {run.id.slice(0, 8)} · {run.status}
                </option>
              ))}
            </select>
          </label>
          <p>
            These graphs use completed trial results, including trials saved
            before reopening the dashboard.
          </p>
          {combatTiming && lastTimedTrial && (
            <details className="panel combat-timing-panel" open>
              <summary>Server-tick timing · batch {lastTimedTrial.episode.toLocaleString()}</summary>
              <p>
                {combatTiming.simulationTicks} Minecraft ticks · {combatTiming.decisions} policy decisions ·{" "}
                {combatTiming.lateSteps} late score deadlines
              </p>
              <dl className="combat-architecture-stats">
                {[
                  ["Server ticks per decision", combatTiming.stepTicks, " ticks"],
                  ["Snapshot to action dispatch", combatTiming.observationToActionMs, " ms"],
                  ["Action dispatch spread", combatTiming.dispatchSpreadMs, " ms"],
                  ["Client physics frame age", combatTiming.observationFrameAgeMs, " ms"],
                  ["Wait for server score", combatTiming.scoreWaitMs ?? combatTiming.scoreRoundTripMs, " ms"],
                ].map(([label, values, unit]) => values && typeof values === "object" && (
                  <div key={String(label)}>
                    <dt>{String(label)}</dt>
                    <dd>{values.p50.toFixed(1)}{String(unit)}<small>p95 {values.p95.toFixed(1)}{String(unit)}</small></dd>
                  </div>
                ))}
              </dl>
            </details>
          )}
          {selected && (selected.spec.component === "pipeline" || performanceStage !== undefined) && (
            <NeatStageFitnessChart
              label="Average fitness"
              showBestFit
              height={300}
              points={averageFitness}
              loading={online && (performancePlanId ? !performancePlanFitness : !selectedHistory)}
              complete={performancePlan
                ? performanceStage !== undefined && (performanceStage < performancePlan.stageIndex || performancePlan.status === "completed")
                : terminal.has(selected.status)}
            />
          )}
          <NeatTrainingCharts condenseReward
            outcome={{ name: "win", description: "Agents that won in each trial episode",
              series: trialWinRate, overviewLabel: "Share of agents that won" }}
            reward={neatChartSeries(episodesHistory, "Trial", (row) => row.episode, (row) => row.reward)}
            fitness={neatChartSeries(evolutions, "Generation", (row) => row.generation,
              (row) => row.generationBestFitness ?? row.bestFitness)}
            species={neatChartSeries(evolutions, "Generation", (row) => row.generation, (row) => row.species)}
            extras={[{
              title: "Best verified wins per generation", description: "Training wins of the best genome",
              label: "Training wins", color: "#72e0ac",
              series: neatChartSeries(evolutions.filter((row) => row.generationBestWins !== undefined),
                "Generation", (row) => row.generation, (row) => row.generationBestWins),
            }]}
          />
        </div>
      )}
      <section className="panel">
        <h3>Frozen combat evaluation</h3>
        {evaluationCount > 0 && selected && (
          <p>
            {selected.spec.combatBaseline ? "Scripted baseline" : `Champion ${selected.spec.combatSource?.slice(0, 8) ?? ""}`}
            {" · "}{selected.spec.combat} · {evaluationWins}/{evaluationCount} wins · {evaluationCount - evaluationDeaths}/{evaluationCount} survived
            {" · "}{evaluationTrials.length} scenarios
          </p>
        )}
        <div className="input-actions">
          <label>Objective
            <select value={combatObjective} onChange={(event) => setCombatObjective(event.target.value as typeof combatObjective)}>
              <option value="defeat">Defeat the opponents</option>
              <option value="defend">Survive with at least half health</option>
              <option value="retreat">Reach the retreat point</option>
            </select>
          </label>
          <label>Controller
            <select value={evaluationSource} onChange={(event) => setEvaluationSource(event.target.value)}>
              <option value="baseline">Scripted baseline</option>
              {combatRuns.filter((run) => run.spec.component === "pipeline" && checkpointRunIds?.includes(run.id)).map((run) => (
                <option value={run.id} key={run.id}>{run.spec.combat} ? {run.id.slice(0, 8)}</option>
              ))}
            </select>
          </label>
          <label>Encounter
            <select value={evaluationSession} onChange={(event) => setEvaluationSession(event.target.value as CombatSession)}>
              {combatSessions.map((session) => <option value={session.id} key={session.id}>{session.id} ? {session.name}</option>)}
            </select>
          </label>
          <button disabled={!online || busy || !!current || otherMinecraftActive}
            onClick={() => perform("phase3d/evaluate", {
              session: evaluationSession, episodes: 8, agents: Math.min(8, agents), ticksPerEpisode, tickMs, seed, objective: combatObjective,
              ...(evaluationSource === "baseline" ? { baseline: true } : { sourceRunId: evaluationSource }),
            })}>
            Run evaluation
          </button>
        </div>
      </section>
      <details className="panel combat-session-section">
        <summary>Individual combat sessions <span>{combatSessions.length} stages{current ? ` · ${current.spec.combat} ${current.status}` : ""}</span></summary>
        <div className="stage-grid combat-session-grid">
        {combatSessions.map((session) => {
          const active =
            current?.spec.combat === session.id ? current : undefined;
          const latest = combatRuns.find(
            (run) => run.spec.combat === session.id,
          );
          const loadout = combatSetup(session.id)
            .items.map((item) =>
              item.item.replace("minecraft:", "").replaceAll("_", " "),
            )
            .join(", ");
          return (
            <section className="stage-card combat-session-card" key={session.id}>
              <div className="stage-top">
                <span className="stage-number">{session.id}</span>
                <span>{active?.status ?? latest?.status ?? "Ready"}</span>
              </div>
              <h3>{session.name}</h3>
              <p>{session.detail}</p>
              <small>
                Opponent: {session.mob}
                {"secondMob" in session
                  ? ` + ${session.secondMob}`
                  : "count" in session
                    ? ` × ${session.count}`
                    : ""}
              </small>
              <small>Loadout: {loadout || "unarmed"}</small>
              {latest && (
                <small>
                  Latest run {latest.id.slice(0, 8)} · {latest.status}
                </small>
              )}
              {active ? (
                <div className="input-actions">
                  <button
                    onClick={() =>
                      perform(
                        `runs/${active.id}/${active.status === "paused" ? "resume" : "pause"}`,
                      )
                    }
                    disabled={busy}
                  >
                    {active.status === "paused" ? "Resume" : "Pause"}
                  </button>
                  <button
                    onClick={() => perform(`runs/${active.id}/cancel`)}
                    disabled={busy}
                  >
                    Stop
                  </button>
                </div>
              ) : (
                <button
                  disabled={
                    !online ||
                    busy ||
                    !!current ||
                    otherMinecraftActive ||
                    !compatibleBatch || !Number.isInteger(generations) || episodes < 1 || episodes > 100000 ||
                    agents * (("count" in session ? session.count : 1) + ("secondMob" in session ? 1 : 0)) > 128
                  }
                  onClick={() =>
                    perform("phase3d/sessions", {
                      session: session.id,
                      objective: combatObjective,
                      agents,
                      population,
                      episodes,
                      ticksPerEpisode,
                      tickMs,
                      seed,
                      ...(source ? { sourceRunId: source.id } : {}),
                    })
                  }
                >
                  Train {session.id}
                </button>
              )}
            </section>
          );
        })}
        </div>
      </details>
    </section>
  );
}
