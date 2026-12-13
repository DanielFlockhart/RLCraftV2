"use client";
import { useEffect, useState } from "react";
import type { CombatFullRun, InteractionFullRun, MotorFullRun, MotorTerrainRun, Run } from "@mlcraft/core";
import { interactionSession, interactionSessions } from "../../../packages/core/src/interaction";
import { motorTrialPlan } from "../../../packages/core/src/motor";
import { NeatTrainingCharts, neatChartSeries } from "./neat-training-charts";
import { PopulationFitnessChart, NeatStageFitnessChart, type StageFitnessPoint } from "./neat-stage-fitness";

type WorldStatus = { ready: boolean; reason: string };
type Trial = { episode: number; successRate: number; meanReward?: number; meanDurationMs: number; heldOut: boolean; failures: Record<string, number>; generation?: number; species?: number; bestFitness?: number };
type Evolution = { generationMeanFitness?: number; episode: number; generation: number; generationBestFitness?: number; bestFitness: number; species: number };
const active = new Set(["queued", "running", "paused", "pausing"]);
const jsonl = <T,>(body: string): T[] => body.split("\n").filter(Boolean).flatMap((line) => {
  try { return [JSON.parse(line) as T]; } catch { return []; }
});

function InteractionStageHistory({ runIds, online, complete, poll }: {
  runIds: string[]; online: boolean; complete: boolean; poll: boolean;
}) {
  const [points, setPoints] = useState<StageFitnessPoint[]>([]);
  const [loading, setLoading] = useState(true);
  const runKey = runIds.join("|");
  useEffect(() => {
    if (!online || !runKey) return;
    const controller = new AbortController();
    async function load() {
      try {
        const histories = await Promise.all(runKey.split("|").map(async (id) => {
          const response = await fetch(`/api/control/runs/${id}/artifacts/evolution.jsonl`, {
            signal: controller.signal, cache: "no-store",
          });
          return response.ok ? jsonl<{ generationBestFitness?: number; bestFitness?: number }>(await response.text()) : [];
        }));
        if (!controller.signal.aborted) {
          setPoints(histories.flat().flatMap((row) => {
            const fitness = row.generationBestFitness ?? row.bestFitness;
            return Number.isFinite(fitness) ? [{ stageGeneration: 0, fitness: fitness! }] : [];
          }).map((row, index) => ({ ...row, stageGeneration: index + 1 })));
          setLoading(false);
        }
      } catch { if (!controller.signal.aborted) setLoading(false); }
    }
    void load();
    const timer = poll ? setInterval(() => void load(), 10000) : undefined;
    return () => { controller.abort(); if (timer) clearInterval(timer); };
  }, [online, runKey, poll]);
  return <NeatStageFitnessChart points={points} loading={loading} complete={complete} label="Best fitness" />;
}

export function InteractionTraining({ runs, online, act, maxAgents }: {
  runs: Run[];
  online: boolean;
  act: (path: string, body?: unknown) => Promise<unknown>;
  maxAgents: number;
}) {
  const interactionRuns = runs.filter((run) => run.spec.stage === "interaction");
  const current = interactionRuns.find((run) => active.has(run.status));
  const otherMinecraftActive = runs.some((run) => run.spec.mode === "minecraft" && run.spec.stage !== "interaction" && active.has(run.status));
  const [world, setWorld] = useState<WorldStatus>();
  const [busy, setBusy] = useState(false);
  const [clearArmed, setClearArmed] = useState(false);
  const [clearResult, setClearResult] = useState("");
  const [checkpointRunIds, setCheckpointRunIds] = useState<string[]>();
  const [savedModelsAvailable, setSavedModelsAvailable] = useState<boolean>();
  const [agents, setAgents] = useState(Math.min(8, maxAgents));
  const [episodes, setEpisodes] = useState(32);
  const [ticksPerEpisode, setTicksPerEpisode] = useState(60);
  const [tickMs, setTickMs] = useState(100);
  const [seed, setSeed] = useState(42);
  const [stageGenerations, setStageGenerations] = useState<Record<string, number>>(
    () => Object.fromEntries(interactionSessions.map((session) => [session.id, 4])),
  );
  const [allGenerations, setAllGenerations] = useState(4);
  const [fullRuns, setFullRuns] = useState<InteractionFullRun[]>([]);
  const [fullRunAvailable, setFullRunAvailable] = useState<boolean>();
  const [serviceMatchesCatalog, setServiceMatchesCatalog] = useState<boolean>();
  const [blockingPlan, setBlockingPlan] = useState<{ message: string; href: string }>();
  const [selectedId, setSelectedId] = useState("");
  const [trials, setTrials] = useState<Trial[]>([]);
  const [evolutions, setEvolutions] = useState<Evolution[]>([]);
  const selected = interactionRuns.find((run) => run.id === selectedId) ?? interactionRuns[0];
  const trialPlan = motorTrialPlan(1, Math.max(1, agents));
  const resumeEpisodes = selected ? motorTrialPlan(1, selected.spec.agents).episodesPerEvolution : 0;
  const activePlan = fullRuns.find((plan) => ["running", "paused"].includes(plan.status));
  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const response = await fetch("/api/control/phase3c/world", { signal: controller.signal, cache: "no-store" });
        if (response.ok) setWorld(await response.json());
        const plans = await fetch("/api/control/phase3c/full-runs", { signal: controller.signal, cache: "no-store" });
        setFullRunAvailable(plans.ok);
        if (plans.ok) setFullRuns(await plans.json());
        const savedModels = await fetch("/api/control/phase3c/saved-models", { signal: controller.signal, cache: "no-store" });
        setSavedModelsAvailable(savedModels.ok);
        if (savedModels.ok) setCheckpointRunIds((await savedModels.json()).checkpointRunIds);
        const sessions = await fetch("/api/control/phase3c/sessions", { signal: controller.signal, cache: "no-store" });
        if (sessions.ok) {
          const available = await sessions.json() as Array<{ id: string }>;
          setServiceMatchesCatalog(available.length === interactionSessions.length &&
            available.every((session, index) => session.id === interactionSessions[index].id));
        } else setServiceMatchesCatalog(false);
        const blockers = await Promise.all(["phase3d/full-runs", "phase3a/full-runs", "phase3a/terrain-runs"].map((path) =>
          fetch(`/api/control/${path}`, { signal: controller.signal, cache: "no-store" })));
        if (blockers.every((response) => response.ok)) {
          const [combat, motor, terrain] = await Promise.all(blockers.map((response) => response.json())) as
            [CombatFullRun[], MotorFullRun[], MotorTerrainRun[]];
          const combatPlan = combat.find((plan) => plan.status === "running");
          const motorPlan = motor.find((plan) => plan.status === "running");
          const terrainPlan = terrain.find((plan) => plan.status === "running");
          setBlockingPlan(combatPlan ? {
            message: `Phase 3D Full Run ${combatPlan.id.slice(0, 8)} is running at ${combatPlan.stages[combatPlan.stageIndex]?.session ?? "completion"}. Finish or stop it before switching worlds.`,
            href: "/?view=training&stage=phase3d",
          } : motorPlan ? {
            message: `Phase 3A Full Run ${motorPlan.id.slice(0, 8)} is running. Finish or stop it before switching worlds.`,
            href: "/?view=training&stage=phase3a",
          } : terrainPlan ? {
            message: `Phase 3A terrain run ${terrainPlan.id.slice(0, 8)} is running. Stop it before switching worlds.`,
            href: "/?view=training&stage=phase3a",
          } : undefined);
        }
        if (selected) {
          const base = `/api/control/runs/${selected.id}/artifacts/`;
          const [trialResponse, evolutionResponse] = await Promise.all([
            fetch(base + "interaction-trials.jsonl", { signal: controller.signal, cache: "no-store" }),
            fetch(base + "evolution.jsonl", { signal: controller.signal, cache: "no-store" }),
          ]);
          if (trialResponse.ok) setTrials(jsonl<Trial>(await trialResponse.text()));
          if (!controller.signal.aborted) setEvolutions(evolutionResponse.ok ? jsonl<Evolution>(await evolutionResponse.text()) : []);
        }
      } catch {}
      if (!controller.signal.aborted) timer = setTimeout(poll, 3000);
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [online, selected?.id]);
  async function perform(path: string, body: unknown = {}) {
    setBusy(true);
    try { await act(path, body); } finally { setBusy(false); }
  }
  async function clearSavedModels() {
    setBusy(true);
    try {
      const result = await act("phase3c/saved-models/clear", {
        confirm: "CLEAR INTERACTION CHECKPOINTS",
      }) as { runs: number; removedFiles: number } | undefined;
      if (result) {
        setClearResult(`Removed ${result.removedFiles} saved files across ${result.runs} interaction runs.`);
        setCheckpointRunIds([]);
        setClearArmed(false);
      }
    } finally {
      setBusy(false);
    }
  }
  return <div className="interaction-training">
    <section className="panel">
      <h3>Phase 3C · targeting and mining</h3>
      <p>NEAT evolves player controls for aiming, tool choice, and mining in isolated Minecraft cells. Each agent receives two training trials and one held-out trial per genome. Completed skills rank above shaping reward; full population checkpoints can continue across sessions.</p>
      <div className="interaction-clear-control">
        {!clearArmed ? <button type="button" disabled={!online || busy || !!current || !!activePlan || savedModelsAvailable !== true}
          onClick={() => { setClearResult(""); setClearArmed(true); }}>
          Clear all saved interaction models/checkpoints
        </button> : <div className="interaction-clear-confirm">
          <p>This permanently removes local Phase 3C population checkpoints and model snapshots from all saved interaction runs. Training history and graphs remain. Old runs and Full Runs cannot be continued afterward.</p>
          <div className="input-actions">
            <button type="button" disabled={!online || busy || !!current || !!activePlan || savedModelsAvailable !== true}
              onClick={() => void clearSavedModels()}>Confirm clear</button>
            <button type="button" disabled={busy} onClick={() => setClearArmed(false)}>Cancel</button>
          </div>
        </div>}
        {checkpointRunIds && <small>{checkpointRunIds.length} saved population checkpoint{checkpointRunIds.length === 1 ? "" : "s"}</small>}
        {online && savedModelsAvailable === false && <small role="status">Restart your control service to use saved-model management.</small>}
        {activePlan && <small role="status">Clear is unavailable while Full Run {activePlan.id.slice(0, 8)} is {activePlan.status} at {activePlan.stages[activePlan.stageIndex]?.session}. <a href="#interaction-full-run">Resume or cancel that run below.</a></small>}
        {current && <small role="status">Clear is unavailable while interaction run {current.id.slice(0, 8)} is {current.status}.</small>}
        {clearResult && <small role="status">{clearResult}</small>}
      </div>
      <button disabled={!online || busy || !!current || otherMinecraftActive || !!blockingPlan || fullRunAvailable !== true || world?.ready} onClick={() => perform("phase3c/world")}>Prepare interaction world</button>
      <span role="status"> {world?.ready ? "Interaction world ready" : world?.reason ?? "Checking interaction world…"}</span>
      {online && fullRunAvailable === undefined && <p role="status">Checking Phase 3C training service…</p>}
      {fullRunAvailable === false && <p role="status">The running control service does not expose Phase 3C Full Run yet. Restart the control service to load the current training code.</p>}
      {online && fullRunAvailable && serviceMatchesCatalog === false && <p role="status">The running control service has a different Phase 3C aiming curriculum. Restart your control service to load the current A0 and A1 stages.</p>}
      {blockingPlan && <p role="status">{blockingPlan.message} <a href={blockingPlan.href}>Open that stage</a></p>}
      {otherMinecraftActive && <p role="status">Another Minecraft training run is active. Finish or stop it before switching worlds.</p>}
    </section>
    <section className="panel">
      <h3>Session settings</h3>
      <div className="input-limit-grid">
        <label><span>Agents</span><input type="number" min={1} max={maxAgents} value={agents} onChange={(event) => setAgents(Number(event.target.value))} /></label>
        <label><span>Trial episodes</span><input type="number" min={1} max={100000} value={episodes} onChange={(event) => setEpisodes(Number(event.target.value))} /></label>
        <label><span>Steps per trial</span><input type="number" min={1} max={1000} value={ticksPerEpisode} onChange={(event) => setTicksPerEpisode(Number(event.target.value))} /></label>
        <label><span>Step interval (ms)</span><input type="number" min={20} max={5000} value={tickMs} onChange={(event) => setTickMs(Number(event.target.value))} /></label>
        <label><span>Seed</span><input type="number" min={0} max={2147483647} value={seed} onChange={(event) => setSeed(Number(event.target.value))} /></label>
      </div>
      <p>{trialPlan.episodesPerEvolution} trial episodes complete one evolution with {agents} agents. The third trial for each genome uses separate evaluation seeds and does not affect selection. Results are recorded for each agent and trial.</p>
    </section>
    <div className="stage-grid">
      {interactionSessions.map((session) => <section className="stage-card" key={session.id}>
        <div className="stage-top"><span className="stage-number">{session.id}</span><span>{session.skill}</span></div>
        <h3>{session.name}</h3><p>{session.detail}</p>
        <button type="button" disabled={!online || busy || !!current || !!activePlan || otherMinecraftActive || !!blockingPlan || fullRunAvailable !== true || (session.skill === "AIM" && serviceMatchesCatalog !== true) || !Number.isInteger(agents) || agents < 1 || agents > maxAgents || !Number.isInteger(episodes) || episodes < 1 || !Number.isInteger(ticksPerEpisode) || ticksPerEpisode < 1 || !Number.isInteger(tickMs) || tickMs < 20 || !Number.isInteger(seed) || seed < 0} onClick={() => perform("phase3c/sessions", { session: session.id, agents, episodes, ticksPerEpisode, tickMs, seed })}>Train {session.id}</button>
      </section>)}
    </div>
    <section className="panel" id="interaction-full-run">
      <h3>Interaction Full Run</h3>
      <p>Train A0–A1, then M0–M5 in order. A0 changes the target position each generation; A1 also varies the starting view. Each stage inherits the complete evolved population from the previous stage.</p>
      <div className="interaction-full-run-bulk">
        <label>
          <span>Generations for all stages</span>
          <input type="number" min={1} max={Math.floor(100000 / trialPlan.episodesPerEvolution)} value={allGenerations}
            onChange={(event) => setAllGenerations(Number(event.target.value))} />
        </label>
        <button type="button" disabled={!Number.isInteger(allGenerations) || allGenerations < 1 || allGenerations * trialPlan.episodesPerEvolution > 100000}
          onClick={() => setStageGenerations(Object.fromEntries(interactionSessions.map((session) => [session.id, allGenerations])))}>
          Apply to all
        </button>
        <small>Sets every stage in this draft. You can still change individual stages below.</small>
      </div>
      <div className="interaction-full-run-settings">
        {interactionSessions.map((session) => <label className="interaction-full-run-setting" key={session.id}>
          <span>{session.id} · {session.name}</span>
          <input type="number" min={1} max={Math.floor(100000 / trialPlan.episodesPerEvolution)} value={stageGenerations[session.id]}
            onChange={(event) => setStageGenerations((current) => ({ ...current, [session.id]: Number(event.target.value) }))} />
          <small>{stageGenerations[session.id] * trialPlan.episodesPerEvolution} trial episodes</small>
        </label>)}
      </div>
      <button type="button" disabled={!online || busy || !!current || !!activePlan || otherMinecraftActive || !!blockingPlan || fullRunAvailable !== true || serviceMatchesCatalog !== true || interactionSessions.some((session) => !Number.isInteger(stageGenerations[session.id]) || stageGenerations[session.id] < 1 || stageGenerations[session.id] * trialPlan.episodesPerEvolution > 100000) || !Number.isInteger(agents) || agents < 1 || agents > maxAgents || !Number.isInteger(ticksPerEpisode) || ticksPerEpisode < 1 || !Number.isInteger(tickMs) || tickMs < 20 || !Number.isInteger(seed) || seed < 0}
        onClick={() => perform("phase3c/full-runs", { agents, stages: interactionSessions.map((session) => ({ session: session.id, generations: stageGenerations[session.id] })), ticksPerEpisode, tickMs, seed })}>Start Full Run</button>
      {fullRunAvailable && !world?.ready && <p>Starting a Full Run prepares the dedicated interaction world automatically.</p>}
      {activePlan && <p role="status">A Phase 3C Full Run is already {activePlan.status}. Resume or cancel it below before starting another.</p>}
      {fullRuns.map((plan, index) => <details className="interaction-full-run-status" key={plan.id} open={index === 0}>
        <summary><strong>{plan.status} · {plan.stageIndex < plan.stages.length ? plan.stages[plan.stageIndex].continuous ? "Mixed mining" : plan.stages[plan.stageIndex].session : "all stages complete"} · {Math.min(plan.stageIndex, plan.stages.length)}/{plan.stages.length} stages</strong></summary>
        <div className="interaction-full-run-content">
        {plan.pendingStageIndex !== undefined && <p role="status">Switching to {plan.stages[plan.pendingStageIndex].session} from the latest completed generation…</p>}
        <div className="stage-grid interaction-full-run-grid">{plan.stages.map((stage, index) =>
          <section className="stage-card interaction-full-run-card" key={`${stage.session}-${index}`}
            data-status={index < plan.stageIndex ? "done" : index === plan.stageIndex ? "current" : "pending"}>
            <div className="stage-top"><span className="stage-number">{stage.continuous ? "∞" : stage.session}</span>
              <span>{index < plan.stageIndex ? "Complete" : index === plan.stageIndex ? plan.status : "Pending"}</span></div>
            <h4>{stage.continuous ? "Mixed mining (ongoing)" : interactionSession(stage.session, plan.stages.some((item) => item.session === "A2" || item.session === "A3")).name}</h4>
            <small>{stage.continuous ? "Changing targets, tools and locations until stopped" : `${stage.episodes / motorTrialPlan(1, stage.agents).episodesPerEvolution} generations`}
              {stage.runIds.length > 1 ? ` · ${stage.runIds.length} runs` : ""}</small>
            {!!stage.runIds.length && <InteractionStageHistory runIds={stage.runIds} online={online}
              complete={index < plan.stageIndex || plan.status === "completed"}
              poll={plan.status === "running" && index === plan.stageIndex} />}
          </section>)}</div>
        {plan.error && <p role="status">{plan.error}</p>}
        <div className="input-actions">
          {["running", "paused", "completed"].includes(plan.status) && <>
            <button type="button" disabled={busy || plan.pendingStageIndex !== undefined || plan.stageIndex === 0} onClick={() => perform(`phase3c/full-runs/${plan.id}/previous-stage`)}>Previous stage</button>
            <button type="button" disabled={busy || plan.pendingStageIndex !== undefined || plan.stageIndex >= plan.stages.length - 1} onClick={() => perform(`phase3c/full-runs/${plan.id}/next-stage`)}>Next stage</button>
          </>}
          {plan.status === "running" && <button type="button" disabled={busy} onClick={() => perform(`phase3c/full-runs/${plan.id}/pause`)}>Pause after stage</button>}
          {plan.status === "paused" && <button type="button" disabled={busy} onClick={() => perform(`phase3c/full-runs/${plan.id}/resume`)}>Resume Full Run</button>}
          {["running", "paused"].includes(plan.status) && <button type="button" disabled={busy} onClick={() => perform(`phase3c/full-runs/${plan.id}/cancel`)}>Cancel Full Run</button>}
        </div>
        {["running", "paused", "completed"].includes(plan.status) && <small>Stage changes use the latest completed NEAT generation and require a population checkpoint. Earlier runs remain in the history.</small>}
        </div>
      </details>)}
    </section>
    <section className="panel">
      <h3>Trial performance</h3>
      {interactionRuns.length > 0 && <select aria-label="Interaction run" value={selected?.id ?? ""} onChange={(event) => { setSelectedId(event.target.value); setTrials([]); setEvolutions([]); }}>
        {interactionRuns.map((run) => <option key={run.id} value={run.id}>{run.spec.interaction} · {run.status} · {run.id.slice(0, 8)}</option>)}
      </select>}
      {selected && <p>{selected.spec.interaction} · {selected.status} · trial {selected.episode}/{selected.spec.episodes}{selected.error ? ` · ${selected.error}` : ""}</p>}
      {selected && selected.episode > 0 && ["completed", "failed", "cancelled", "interrupted"].includes(selected.status) &&
        (checkpointRunIds === undefined || checkpointRunIds.includes(selected.id)) &&
        <button type="button" disabled={!online || busy || !!current || !!activePlan || otherMinecraftActive || !!blockingPlan || fullRunAvailable !== true}
          onClick={() => perform("phase3c/resume", { runId: selected.id, additionalEpisodes: resumeEpisodes })}>Continue population for {resumeEpisodes} trials</button>}
      {current && <div className="input-actions">
        {current.status === "running" && <button onClick={() => perform(`runs/${current.id}/pause`)}>Pause</button>}
        {current.status === "paused" && <button onClick={() => perform(`runs/${current.id}/resume`)}>Resume</button>}
        <button onClick={() => perform(`runs/${current.id}/cancel`)}>Cancel</button>
      </div>}
      {selected?.spec.component === "pipeline" && <PopulationFitnessChart generations={evolutions} complete={!active.has(selected.status)} />}
      {selected && <NeatTrainingCharts
        outcome={{ name: "success", description: "Agents that aimed at or mined the requested block in each trial",
          series: neatChartSeries(trials, "Trial", (row) => row.episode, (row) => row.successRate * 100) }}
        reward={{ ...neatChartSeries(trials, "Trial", (row) => row.episode, (row) => row.meanReward),
          ...(trials.length && !trials.some((trial) => trial.meanReward !== undefined)
            ? { emptyMessage: "Reward history was not recorded for this run." } : {}) }}
        fitness={neatChartSeries(evolutions, "Generation", (row) => row.generation,
          (row) => row.generationBestFitness ?? row.bestFitness)}
        species={neatChartSeries(evolutions, "Generation", (row) => row.generation, (row) => row.species)}
        extras={[{
          title: "Trial duration", description: "Mean time taken by agents in each trial episode",
          label: "Duration", color: "#79c9ef", suffix: " ms",
          series: neatChartSeries(trials, "Trial", (row) => row.episode, (row) => row.meanDurationMs),
        }]}
      />}
      {trials.length ? <>
        <p>Latest: {Math.round(trials.at(-1)!.successRate * 100)}% success · {Math.round(trials.at(-1)!.meanDurationMs)} ms mean duration · generation {trials.at(-1)!.generation ?? 0} · {trials.at(-1)!.species ?? 1} species · {trials.at(-1)!.heldOut ? "held-out" : "training"} trial.</p>
        <p>Best fitness: {(trials.at(-1)!.bestFitness ?? 0).toFixed(2)} · Failures: {Object.entries(trials.at(-1)!.failures).map(([reason, count]) => `${reason} ${count}`).join(", ") || "none"}</p>
      </> : <p>Completed trial results will appear here.</p>}
    </section>
  </div>;
}
