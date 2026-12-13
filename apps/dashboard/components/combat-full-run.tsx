"use client";
import { useState } from "react";
import type { CombatFullRun, CombatFullRunStage, Run } from "@mlcraft/core";
import { combatSessions, combatMeleeSessions, combatMeleeContinuationSessions, combatCatalogAfter, combatTrialPlan, COMBAT_CATALOG_MIN_WIN_RATE, DEFAULT_DUEL_GENERATIONS } from "../../../packages/core/src/combat";
import { NeatStageFitnessChart } from "./neat-stage-fitness";

type Conditions = Pick<CombatFullRunStage, "ticksPerEpisode"> & { generations: number };
export type CombatPlanFitness = {
  id: string;
  stages: Array<{ points: Array<{ stageGeneration: number; meanFitness: number }> }>;
};

function CombatEvidence({stage}: {stage: CombatFullRunStage}) {
  const review = stage.review, progress = stage.duelProgress;
  const pct = (rate: number) => (rate * 100).toFixed(1) + "%";
  return <>
    {progress && <small>After {progress.generations} generations · {pct(progress.contact)} dealt damage · {pct(progress.decisive)} decisive · {progress.stopped ? "stopped at plateau" : "improving"}</small>}
    {review && <details>
      <summary>Review {review.round} · {review.passed === undefined ? review.complete ? "complete" : "in progress" : review.passed ? "confirmed" : "below gate"}</summary>
      {review.scores.map(s => <small key={s.runId} title={s.runId}>{s.panel} · {s.slot === undefined ? "leader" : "slot "+s.slot} · {s.wins}/{s.trials} wins · {s.draws !== undefined && `${s.draws} draws · `}{s.layouts} layouts</small>)}
      {review.interval && <small>95% Wilson interval {review.interval.map(pct).join("–")} · panel gap {((review.spread ?? 0)*100).toFixed(1)} pp. Trials share layouts.</small>}
      {review.regressionDelta !== undefined && <small>{review.prior?.session} vs saved leader · {(review.regressionDelta*100).toFixed(1)} pp</small>}
      {review.repeatDelta !== undefined && <small>Repeat · {(review.repeatDelta*100).toFixed(1)} pp</small>}
    </details>}
  </>;
}

export function CombatFullRunPanel({
  runs,
  online,
  act,
  agents,
  population,
  validBatch,
  seed,
  tickMs,
  checkpointRunIds,
  plans,
  selected,
  selectPlan,
  fitness,
}: {
  runs: Run[];
  online: boolean;
  act: (path: string, body?: unknown) => Promise<unknown>;
  agents: number;
  population: number;
  validBatch: boolean;
  seed: number;
  tickMs: number;
  checkpointRunIds?: string[];
  plans: CombatFullRun[];
  selected?: CombatFullRun;
  selectPlan: (id: string) => void;
  fitness?: CombatPlanFitness;
}) {
  const [draftCurriculum, setDraftCurriculum] = useState<"melee" | "catalog">("melee");
  const [catalogSourceId, setCatalogSourceId] = useState("");
  const [conditions, setConditions] = useState<Conditions[]>(
    combatSessions.map(() => ({
      generations: 20,
      ticksPerEpisode: 120,
    })),
  );
  const [busy, setBusy] = useState(false);
  const [bulkGenerations, setBulkGenerations] = useState(20);
  const [editingStages, setEditingStages] = useState(false);
  const [extraEpisodes, setExtraEpisodes] = useState(64);
  const [duelGenerations, setDuelGenerations] = useState(DEFAULT_DUEL_GENERATIONS);
  const [includeDuels, setIncludeDuels] = useState(false);
  const active = plans.find((plan) =>
    ["running", "paused"].includes(plan.status),
  );
  const blockingRun = runs.find(
    (run) =>
      run.spec.mode === "minecraft" &&
      ["running", "paused", "pausing", "queued"].includes(run.status),
  );
  const otherMinecraftActive = !!blockingRun;
  const c4Source = runs.find((run) => run.spec.combat === "C4" && run.spec.component === "pipeline" &&
    run.status === "completed" && checkpointRunIds?.includes(run.id) && run.spec.seed === seed &&
    combatTrialPlan(1, run.spec.agents, run.spec.combatPopulation).population === population);
  const catalogSources = runs.filter((run) => {
    if (!run.spec.combat || !combatCatalogAfter(run.spec.combat).length ||
      run.spec.component !== "pipeline" || run.status !== "completed" ||
      !checkpointRunIds?.includes(run.id) || run.spec.seed !== seed) return false;
    const trial = combatTrialPlan(1, run.spec.agents, run.spec.combatPopulation);
    return trial.population === population && run.episode === run.spec.episodes &&
      run.spec.episodes % trial.episodesPerEvolution === 0;
  });
  const draftSource = draftCurriculum === "catalog"
    ? catalogSources.find((run) => run.id === catalogSourceId) : c4Source;
  const episodesPerEvolution = validBatch ? combatTrialPlan(1, agents, population).episodesPerEvolution : 1;
  const draftSessions = draftCurriculum === "catalog"
    ? combatCatalogAfter(draftSource?.spec.combat)
    : c4Source ? combatMeleeContinuationSessions : combatMeleeSessions;
  const displaySessions = selected
    ? selected.stages.map((stage) => combatSessions.find((session) => session.id === stage.session)!)
    : draftSessions;
  const excludedSessions = combatSessions.filter((session) => !combatMeleeSessions.includes(session));
  const currentStage = selected?.stages[selected.stageIndex];
  const live = runs.find((run) => run.id === currentStage?.runIds.at(-1));
  const selectedCanResume = !selected || !checkpointRunIds || selected.stageIndex === 0 ||
    live?.status === "paused" ||
    [selected.stages[selected.stageIndex], selected.stages[selected.stageIndex - 1]]
      .some((stage) => stage?.runIds.some((id) => checkpointRunIds.includes(id)));
  function update(index: number, field: keyof Conditions, value: number) {
    setConditions((current) =>
      current.map((row, i) => (i === index ? { ...row, [field]: value } : row)),
    );
  }
  async function perform(path: string, body: unknown) {
    setBusy(true);
    try {
      await act(path, body);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="panel combat-full-run">
      <h3>Combat Full Run</h3>
      {!selected && <div className="input-actions">
        <label>Curriculum
          <select value={draftCurriculum} onChange={(event) => setDraftCurriculum(event.target.value as typeof draftCurriculum)}>
            <option value="melee">Melee with win-rate gates</option>
            <option value="catalog">All numbered stages in order</option>
          </select>
        </label>
        {draftCurriculum === "catalog" && (
          <label>Start from
            <select value={draftSource?.id ?? ""} onChange={(event) => setCatalogSourceId(event.target.value)}>
              <option value="">Fresh population at C0</option>
              {catalogSources.map((run) => (
                <option key={run.id} value={run.id}>Completed {run.spec.combat} · {run.id.slice(0, 8)}</option>
              ))}
            </select>
          </label>
        )}
      </div>}
      {(!selected && draftCurriculum === "catalog" || selected?.curriculum === "catalog" && selected.status === "paused") && (
        <div className="input-actions">
          {!selected && <label>
            <input type="checkbox" checked={includeDuels} onChange={(event) => setIncludeDuels(event.target.checked)} />
            Add agent duels between stages
          </label>}
          {(selected || includeDuels) && <label>Generations per duel stage
            <input type="number" min={1} max={40} value={duelGenerations}
              onChange={(event) => setDuelGenerations(Number(event.target.value))} />
          </label>}
          {selected && selected.stages.slice(selected.stageIndex, -1).some((stage, index) =>
            !stage.duel && !stage.continuous && !selected.stages[selected.stageIndex + index + 1].duel &&
            !selected.stages[selected.stageIndex + index + 1].continuous) && (
            <button type="button" disabled={busy || !Number.isInteger(duelGenerations) || duelGenerations < 1 || duelGenerations > 40}
              onClick={() => perform(`phase3d/full-runs/${selected.id}/add-duels`, { generations: duelGenerations })}>
              Add duels to remaining stages
            </button>
          )}
        </div>
      )}
      <p>{(selected ? selected.curriculum === "catalog" : draftCurriculum === "catalog")
        ? `Mob stages train and retest until the frozen champion wins at least ${Math.round((selected?.catalogMinWinRate ?? COMBAT_CATALOG_MIN_WIN_RATE) * 100)}% of evaluation trials. Duels advance on budget, and mixed combat continues after the final numbered stage.`
        : "The population transfers after the frozen champion meets the stage win-rate gate. The final mixed phase includes ranged encounters."}</p>
      {!selected && draftSource && <p role="status">
        Carry {population} genomes from {draftSource.spec.combat} run {draftSource.id.slice(0, 8)} into {draftSessions[0].id}.
      </p>}
      {!selected && draftCurriculum === "melee" && <small className="combat-excluded-stages">
        Melee curriculum excludes {excludedSessions.map((session) => session.id).join(", ")}.
      </small>}
      {!selected && <div className="combat-bulk-episodes">
        <label>
          <span>Generations for all stages</span>
          <input type="number" min={1} max={Math.floor(100000 / episodesPerEvolution)} value={bulkGenerations}
            onChange={(event) => setBulkGenerations(Number(event.target.value))} />
        </label>
        <button type="button"
          disabled={!Number.isInteger(bulkGenerations) || bulkGenerations < 1 || bulkGenerations * episodesPerEvolution > 100000}
          onClick={() => setConditions((current) => current.map((row) => ({
            ...row, generations: bulkGenerations,
          })))}>
          Apply to all stages
        </button>
        <button type="button" aria-expanded={editingStages} onClick={() => setEditingStages(!editingStages)}>
          {editingStages ? "Done editing" : "Edit individual stages"}
        </button>
      </div>}
      {plans.length > 0 && (
        <label className="combat-full-run-selector">
          View
          <select value={selected?.id ?? ""} onChange={(event) => selectPlan(event.target.value)}>
            <option value="">New Combat Full Run</option>
            {plans.map((plan) => (
              <option key={plan.id} value={plan.id}>
                {plan.id.slice(0, 8)} · {plan.status} · {plan.stages[Math.min(plan.stageIndex, plan.stages.length - 1)]?.session}
              </option>
            ))}
          </select>
        </label>
      )}
      {otherMinecraftActive && !active && (
        <p role="status">
          {blockingRun?.spec.motorTerrain
            ? "Natural terrain training is running. Use Stop natural training on the Motor Skills (3A) page before starting a Combat Full Run."
            : `A Minecraft ${blockingRun?.spec.stage ?? "training"} run is active. Finish or stop it before starting a Combat Full Run.`}
        </p>
      )}
      {selected && (
        <p role="status">
          {selected.status} ·{" "}
          {selected.stageIndex >= selected.stages.length
            ? "All stages complete"
            : selected.stages[selected.stageIndex].duel ? `Duel after ${selected.stages[selected.stageIndex].session}`
            : selected.stages[selected.stageIndex].continuous ? "Mixed combat · ongoing" : `Stage ${selected.stages[selected.stageIndex].session}`}
          {selected.pendingStageIndex !== undefined
            ? ` · switching to ${selected.stages[selected.pendingStageIndex].session}`
            : ""}
          {live
            ? ` · trial ${live.episode}${live.status === selected.status ? "" : ` (${live.status})`}`
            : ""}
          {selected.error ? ` · ${selected.error}` : ""}
        </p>
      )}
      {selected?.recovery && <p role="status">{selected.recovery.message} · episode {selected.recovery.episode} · {selected.recovery.runId.slice(0,8)}</p>}
      {selected?.retention && <details open>
        <summary>Skill retention · compared with saved champions</summary>
        <dl className="combat-architecture-stats">
          {Object.values(selected.retention).map(r => <div key={r.reference.session} title={r.reference.runId}>
            <dt>{r.reference.session} · review {r.round}</dt>
            <dd style={{color:r.practice ? "#ffb575" : undefined}}>{(100*r.delta).toFixed(1)} pp
              {r.repeat !== undefined && ` → ${(100*r.repeat).toFixed(1)} pp`}{r.practice && " · practice queued"}</dd>
          </div>)}
        </dl>
        <small>Two drops above 10 percentage points trigger extra practice during non-duel training.</small>
      </details>}
      {selected?.league && <details>
        <summary>Opponent league · {selected.league.results.length} series</summary>
        <p>Ratings start at 1500. Each series swaps seats and scores draws as half a win.</p>
        <dl className="combat-architecture-stats">
          {Object.entries(selected.league.players).sort(([,a],[,b])=>b.rating-a.rating).map(([key,p])=>
            <div key={key} title={key}><dt>{p.session} · {p.runId.slice(0,8)}</dt>
            <dd>{p.rating} Elo · {p.wins}W {p.draws}D {p.losses}L</dd></div>)}
        </dl>
        {selected.league.results.slice(-8).reverse().map(r=><p key={r.runId}>
          {r.session} · {r.challenger.slice(0,8)} vs {r.opponent.slice(0,8)} · {r.wins}W {r.draws}D {r.losses}L · {r.change>0?"+":""}{r.change} Elo
        </p>)}
      </details>}
      {selected && ["running", "paused", "completed", "failed"].includes(selected.status) &&
        <div className="input-actions">
          <button type="button" disabled={busy || selected.pendingStageIndex !== undefined || selected.stageIndex === 0}
            onClick={() => perform(`phase3d/full-runs/${selected.id}/previous-stage`, {})}>Previous stage</button>
          <button type="button" disabled={busy || selected.pendingStageIndex !== undefined || selected.stageIndex >= selected.stages.length - 1}
            onClick={() => perform(`phase3d/full-runs/${selected.id}/next-stage`, {})}>Next stage</button>
          <small>Stage changes use the latest completed NEAT generation; earlier runs stay in the history.</small>
        </div>}
      {selected &&
        ["running", "paused", "failed"].includes(selected.status) && (
          <div className="input-actions">
            {selected.status === "running" ? (
              <button
                disabled={busy}
                onClick={() =>
                  perform(`phase3d/full-runs/${selected.id}/pause`, {})
                }
              >
                Pause Full Run
              </button>
            ) : (
              <button
                disabled={busy || !selectedCanResume}
                onClick={() =>
                  perform(`phase3d/full-runs/${selected.id}/resume`, {})
                }
              >
                Resume Full Run
              </button>
            )}
            {!selectedCanResume && <small>Population checkpoint cleared; this Full Run cannot resume.</small>}
            {selected.status !== "failed" && (
              <button
                disabled={busy}
                onClick={() =>
                  perform(`phase3d/full-runs/${selected.id}/cancel`, {})
                }
              >
                Cancel Full Run
              </button>
            )}
          </div>
        )}
      {selected?.status === "paused" && live && ["completed", "cancelled", "failed", "interrupted"].includes(live.status) && (
        <div className="input-actions">
          <label>
            <span>Extra trials for {selected.stages[selected.stageIndex].session}</span>
            <input type="number" min={1} max={10000} value={extraEpisodes} onChange={(event) => setExtraEpisodes(Number(event.target.value))} />
          </label>
          <button type="button" disabled={busy || !Number.isInteger(extraEpisodes) || extraEpisodes < 1 || extraEpisodes > 10000}
            onClick={() => perform(`phase3d/full-runs/${selected.id}/extend-current`, { additionalEpisodes: extraEpisodes })}>
            Add trials to current stage
          </button>
          <small>Current stage target: {selected.stages[selected.stageIndex].episodes} trial episodes.</small>
        </div>
      )}
      <div className="stage-grid">
        {displaySessions.map((session, index) => {
          const stage = selected?.stages[index];
          const sessionIndex = Number(session.id.slice(1));
          const draft = conditions[sessionIndex];
          const generations = stage
            ? stage.episodes / combatTrialPlan(1, stage.agents, stage.population).episodesPerEvolution
            : draft.generations;
          return (
            <div className="stage-card combat-full-run-card" key={`${session.id}-${index}`}>
              <h4>
                <span className="stage-number">{stage?.continuous ? "∞" : session.id}</span>{" "}
                {stage?.duel ? `Agent duel · ${session.name} loadout` : stage?.continuous ? "Mixed combat · ongoing" : session.name}
              </h4>
              <div className="combat-stage-stats">
                {stage?.continuous ? (
                  <small>Changing opponents, equipment and arenas until stopped</small>
                ) : (
                  <small>
                    {stage?.duel && "Up to "}{generations} generations
                    {!stage && ` · ${generations * episodesPerEvolution} trial episodes`}
                  </small>
                )}
                {stage?.lastWinRate !== undefined && <small>{Math.round(stage.lastWinRate * 100)}% training wins</small>}
                {stage?.evaluationWinRate !== undefined && <small>{(stage.evaluationWinRate * 100).toFixed(1)}% frozen evaluation wins</small>}
              </div>
              {stage && <CombatEvidence stage={stage} />}
              {!selected && editingStages && (
                <div className="combat-condition-fields">
                  <label>
                    <span>Generations</span>
                    <input
                      type="number"
                      min={1}
                      max={Math.floor(100000 / episodesPerEvolution)}
                      value={draft.generations}
                      onChange={(event) => update(sessionIndex, "generations", Number(event.target.value))}
                    />
                  </label>
                  <label>
                    <span>Steps per trial</span>
                    <input
                      type="number"
                      min={1}
                      max={100000}
                      value={draft.ticksPerEpisode}
                      onChange={(event) => update(sessionIndex, "ticksPerEpisode", Number(event.target.value))}
                    />
                  </label>
                </div>
              )}
              {selected && !!stage?.runIds.length && (
                <NeatStageFitnessChart
                  label="Average fitness"
                  showBestFit
                  points={(fitness?.id === selected.id ? fitness.stages[index]?.points ?? [] : [])
                    .map((point) => ({ stageGeneration: point.stageGeneration, fitness: point.meanFitness }))}
                  loading={fitness?.id !== selected.id}
                  complete={index < selected.stageIndex}
                />
              )}
            </div>
          );
        })}
      </div>
      {!selected && <button
        type="button"
        disabled={
          !online ||
          busy ||
          !!active ||
          otherMinecraftActive ||
          !validBatch ||
          (draftCurriculum === "catalog" && includeDuels && (agents < 2 || agents % 2 !== 0 || population % agents !== 0 ||
            !Number.isInteger(duelGenerations) || duelGenerations < 1 || duelGenerations > 40)) ||
          draftSessions.some(
            (session) => {
              const row = conditions[Number(session.id.slice(1))];
              return (
              !Number.isInteger(row.generations) ||
              row.generations < 1 ||
              row.generations * episodesPerEvolution > 100000 ||
              !Number.isInteger(row.ticksPerEpisode) ||
              row.ticksPerEpisode < 1
              );
            },
          )
        }
        onClick={() =>
          perform("phase3d/full-runs", {
            ...(draftCurriculum === "catalog" ? { curriculum: "catalog", ...(includeDuels ? { duelGenerations } : {}) } : {}),
            ...(draftSource ? { sourceRunId: draftSource.id } : {}),
            stages: draftSessions.map((session) => ({
              session: session.id,
              agents,
              population,
              seed,
              tickMs: draftSource?.spec.tickMs ?? tickMs,
              ticksPerEpisode: conditions[Number(session.id.slice(1))].ticksPerEpisode,
              episodes: conditions[Number(session.id.slice(1))].generations * episodesPerEvolution,
            })),
          })
        }
      >
        {draftCurriculum === "catalog"
          ? draftSource ? "Train remaining stages" : "Train all numbered stages"
          : c4Source ? "Continue melee Full Run from C4" : "Start melee Full Run"}
      </button>}
    </div>
  );
}
