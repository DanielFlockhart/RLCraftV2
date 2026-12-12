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
    {stage.champion && <small title={stage.champion.runId}>Saved {stage.champion.runId.slice(0,8)} · {stage.champion.slot === undefined ? "legacy leader" : "slot " + stage.champion.slot}</small>}
    {review && <details>
      <summary>Review {review.round} · {review.passed === undefined ? review.complete ? "complete" : "in progress" : review.passed ? "confirmed" : "below gate"}</summary>
      {review.scores.map(s => <small key={s.runId} title={s.runId}>{s.panel} · {s.slot === undefined ? "leader" : "slot "+s.slot} · {s.wins}/{s.trials} · {s.layouts} layouts</small>)}
      {review.interval && <small>95% Wilson interval {review.interval.map(pct).join("–")} · panel gap {((review.spread ?? 0)*100).toFixed(1)} pp. Trials share layouts.</small>}
      {review.regressionDelta !== undefined && <small>{review.prior?.session} vs saved leader · {(review.regressionDelta*100).toFixed(1)} pp</small>}
    </details>}
  </>;
}

function CombatStageRunHistory({ runIds }: { runIds: string[] }) {
  const latest = runIds.at(-1);
  if (!latest) return null;

  return (
    <div className="combat-stage-runs">
      <small title={latest}>Latest run {latest.slice(0, 8)}</small>
      {runIds.length > 1 && (
        <details>
          <summary>Earlier runs ({(runIds.length - 1).toLocaleString()})</summary>
          <div className="combat-stage-run-list" role="region" aria-label="Earlier run IDs" tabIndex={0}>
            {runIds.slice(0, -1).reverse().map((id) => (
              <small key={id} title={id}>{id.slice(0, 8)}</small>
            ))}
          </div>
        </details>
      )}
    </div>
  );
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
        <small>Sets the draft for the next Full Run. You can adjust individual stages afterward.</small>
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
            ? ` · run ${live.id.slice(0, 8)} ${live.status} · trial ${live.episode}`
            : ""}
          {selected.error ? ` · ${selected.error}` : ""}
        </p>
      )}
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
        {displaySessions.map((session, index) => (
          <div className="stage-card combat-full-run-card" key={`${session.id}-${index}`}>
            <div className="stage-top">
              <span className="stage-number">{selected?.stages[index]?.continuous ? "∞" : session.id}</span>
              <span>
                {selected?.stages[index]?.lastWinRate === undefined
                  ? ""
                  : `${Math.round(selected.stages[index].lastWinRate! * 100)}% training wins`}
              </span>
            </div>
            {selected?.stages[index] && <CombatEvidence stage={selected.stages[index]} />}
            {selected?.stages[index]?.evaluationWinRate !== undefined && (
              <small>Frozen evaluation {(selected.stages[index].evaluationWinRate! * 100).toFixed(1)}% wins</small>
            )}
            <h4>{selected?.stages[index]?.duel ? `Agent duel · ${session.name} loadout` : selected?.stages[index]?.continuous ? "Mixed combat · ongoing" : session.name}</h4>
            <small>{selected?.stages[index]?.continuous ? "Changing opponents, equipment and arenas until stopped" : selected
              ? `${selected.stages[index].duel ? 'Up to ' : ''}${selected.stages[index].episodes / combatTrialPlan(1, selected.stages[index].agents, selected.stages[index].population).episodesPerEvolution} generations`
              : `${conditions[Number(session.id.slice(1))].generations} generations · ${conditions[Number(session.id.slice(1))].generations * episodesPerEvolution} trial episodes`}</small>
            {!selected?.stages[index]?.continuous && <details className="combat-stage-settings">
              <summary>Training conditions</summary>
              <div className="combat-condition-fields">
              <label>
                <span>Generations</span>
                <input
                  type="number"
                  min={1}
                  max={Math.floor(100000 / episodesPerEvolution)}
                  value={selected ? selected.stages[index].episodes / combatTrialPlan(1, selected.stages[index].agents, selected.stages[index].population).episodesPerEvolution : conditions[Number(session.id.slice(1))].generations}
                  disabled={!!selected}
                  onChange={(event) =>
                    update(Number(session.id.slice(1)), "generations", Number(event.target.value))
                  }
                />
              </label>
              <label>
                <span>Steps per trial</span>
                <input
                  type="number"
                  min={1}
                  max={100000}
                  value={selected?.stages[index]?.ticksPerEpisode ?? conditions[Number(session.id.slice(1))].ticksPerEpisode}
                  disabled={!!selected}
                  onChange={(event) =>
                    update(Number(session.id.slice(1)), "ticksPerEpisode", Number(event.target.value))
                  }
                />
              </label>
              </div>
            </details>}
            {!!selected?.stages[index]?.runIds.length && (
              <CombatStageRunHistory key={selected.id} runIds={selected.stages[index].runIds} />
            )}
            {!!selected?.stages[index]?.runIds.length && (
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
        ))}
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
