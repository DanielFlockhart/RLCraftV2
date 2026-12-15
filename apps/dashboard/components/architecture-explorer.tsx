"use client";
import {currentCourse,newCourse} from "../../../packages/core/src/skill-course";

import {SelectorFlow,SelectorPreview} from "./skill-selector";
import {isArbitration,isCurriculum,curriculum} from "../../../packages/core/src/curriculum";
import { isGoal, isPerception,isWorkspaceStage } from "../lib/training-progress";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type {
  GoalModelJob,
  Metric,
  ModelSnapshot,
  ModelInspection,
  Run,
} from "@mlcraft/core";
import { stageCode, trainingStages, type TrainingStageId } from "../lib/training-stages";
import {
  active,
  isTrainer,
  runStage,
  sessionName,
  stepScore,
  type Plan,
  type Progress,
} from "../lib/training-progress";
import { EncoderDiagram } from "./decision-review";
import { PerceptionRecords } from "./perception-training";
import { observationCoverage } from "../../../packages/core/src/observation-coverage";

import { neatActions } from "../../../packages/core/src/neat-actions";
import { generalistIds, networkPhase } from "../../../packages/core/src/phase3";
import { CombatArchitectures } from "./combat-architecture";
import { CombatLineage } from "./combat-lineage";
import { useCombatLineage } from "./use-combat-lineage";
import type { CombatHistory } from "../lib/combat-training-state";
import { memoryFlow, memorySources } from "../lib/memory-flow";
import { ArchitectureMap } from "./architecture-map";
import { useTrainingProgress } from "./use-training-history";
import { Status, metricText } from "./training-indicators";
import { ArrowUpRight, X } from "lucide-react";
import styles from "./architecture-map.module.css";

const networkPath: Record<string, string[]> = {
  phase1a: ["Inventory + context", "MLP", "Goals + blocked"],
  phase1b: [
    "Slots + state + optional 1H/1F features",
    "Item embeddings · 16",
    "Inventory · 32",
    "State encoder",
    "Goals + blocked",
  ],
  phase1c: ["1G state design", "Goal graph · 32", "Dot product", "Goal scores"],
  phase1d: [
    "Partial observations",
    "Known flags + slot embeddings",
    "State encoder",
    "Goals + blocked",
  ],
  phase1f: [
    "State query · 32",
    "Goal × state + amount · 33",
    "Shared scorer · 16",
    "Score per goal",
  ],
  phase2a: ["RGB · 64, 128 or 256 px wide", "Residual CNN", "32 features", "Colour, contrast & scene labels"],
  phase2b: ["First-person RGB", "Residual CNN", "64 × 48 mask", "13 classes"],
  phase2c: ["Known + occupied + hazards · 7³", "3D CNN · 8", "32 features", "Occupancy & footing"],
  phase2d: [
    "1A + 1B + 1C + 1D + 1E",
    "Audio + vitals",
    "230 values incl. channel availability",
    "32 features",
    "431 base + 23 context targets",
  ],
  phase2e: [
    "16 × 15 entity features",
    "4 attention heads",
    "32 features",
    "Relevance, distance, movement & type",
  ],
  phase2f: ["46 slot tokens", "16 item features", "32 features", "Counts, tools & ingredients"],
  phase2g: ["3, 8, 16 or 32 frames", "Local motion if available", "GRU · 32 to 256", "32 features", "Next observation + context"],
};

type GoalConfig = {
  perception_model?: string;
  dependencies?: Record<string, unknown>;
  modules?: string;
  network?: string;
  trainable?: number;
  verified_attempts?: number;
  architecture?: { width: number; layers: number; dropout: number };
  goals?: string[];
  features?: { objective?: string };
};

const pct = (value: number | null | undefined) =>
  value == null ? "No sample" : `${(value * 100).toFixed(1)}%`;
const num = (value: number | undefined, digits = 1) =>
  value == null ? "No sample" : value.toFixed(digits);

type ExplorerProps = {
  runs: Run[];
  metrics: Metric[];
  online: boolean;
};

export function ArchitectureExplorer({ runs, metrics, online }: ExplorerProps) {
  const { history, progressFor } = useTrainingProgress(online, runs, metrics);
  const [path, setPath] = useState<TrainingStageId[]>([]);
  const stageId = path.at(-1);
  const lineage = useCombatLineage(runs, online && stageId === "phase3d");
  const retry = history.plans.phase3d?.find(p => p.status === "running" && (p.retryRequested || p.retryAt));
  const combatHistory = {...lineage, retrying: retry?.stages[retry.stageIndex]?.session};
  return (
    <>
      <ArchitectureMap
        collectionStatus={online ? history.collectionStatus : undefined}
        recordedWorlds={online && history.recordings ? new Set(history.recordings.map(r=>r.world)).size : undefined}
        recordingRuns={online ? runs.filter(r=>r.status==="running" && r.spec.inputs?.record).length : undefined}
        progressFor={progressFor}
        onInspect={(id) => setPath([id])}
      />
      {stageId && (
        <ComponentDetails
          key={stageId}
          stageId={stageId}
          runs={runs}
          metrics={metrics}
          online={online}
          combatHistory={combatHistory}
          history={history}
          progress={stageId === "phase3d" && combatHistory.retrying ? undefined : isTrainer(stageId) ? progressFor(stageId) : undefined}
          onClose={() => setPath([])}
          onInspect={(id) => setPath((steps) => [...steps, id])}
          onBack={path.length > 1 ? () => setPath((steps) => steps.slice(0, -1)) : undefined}
        />
      )}
    </>
  );
}

function PlanSteps({ plan }: { plan: Plan }) {
  return (
    <details className={styles.steps}>
      <summary>
        Full run · {plan.stageIndex} / {plan.stages.length} steps ·{" "}
        {plan.status}
      </summary>
      <ol>
        {plan.stages.map((step, i) => {
          const score = stepScore(step);
          return (
            <li
              key={i}
              aria-current={i === plan.stageIndex ? "step" : undefined}
            >
              <span>
                {i + 1}. {step.session}
                {step.duel ? " duel" : ""}
              </span>
              <span>{score ? `${metricText(score)} ${score.label}` : "—"}</span>
              <span>
                {i < plan.stageIndex
                  ? "Complete"
                  : i === plan.stageIndex
                    ? plan.status
                    : "Upcoming"}
              </span>
            </li>
          );
        })}
      </ol>
    </details>
  );
}

function ComponentDetails({
  combatHistory,
  stageId,
  runs,
  metrics,
  online,
  history,
  progress,
  onClose,
  onInspect,
  onBack,
}: ExplorerProps & {
  combatHistory: CombatHistory;
  stageId: TrainingStageId;
  history: ReturnType<typeof useTrainingProgress>["history"];
  progress?: Progress;
  onClose: () => void;
  onInspect: (id: TrainingStageId) => void;
  onBack?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const [inspectPopulation, setInspectPopulation] = useState(false);
  const [modelId, setModelId] = useState("");
  const [runId, setRunId] = useState("");
  const [config, setConfig] = useState<GoalConfig>();
  const [inspection, setInspection] = useState<ModelSnapshot>();
  const [historyMetrics, setHistoryMetrics] = useState<Metric[]>();
  const [variantIndex, setVariantIndex] = useState(0);
  const [variantDetail, setVariantDetail] = useState<{
    fingerprint: string;
    inspection: ModelInspection;
  }>();

  const stage = trainingStages.find((item) => item.id === stageId)!;
  const flow = memoryFlow(stageId);
  const sources = memorySources(stageId);
  const showSharedJobs = isWorkspaceStage(stageId) && flow?.mode !== "Automatic";
  function stageLink(id: TrainingStageId) {
    const target = trainingStages.find((item) => item.id === id)!;
    return (
      <button key={id} onClick={() => onInspect(id)}>
        <b>{target.code}</b> {target.name}
      </button>
    );
  }
  const jobs = (history.goals ?? []).filter(
    (j) => (j.stageId ?? "phase1a") === stageId,
  );
  const segments =
    stageId === "phase2b"
      ? (history.segmentation?.filter((job) => job.kind === "model") ?? [])
      : [];
  const plans =
    isTrainer(stageId) && stageId !== "phase12" && stageId !== "phase10" && stageId !== "phase4r" && !isGoal(stageId) && !isPerception(stageId) && !isWorkspaceStage(stageId) && !isCurriculum(stageId)&&!isArbitration(stageId)
      ? history.plans[stageId]
      : undefined;
  const plan = plans?.find((plan) => active(plan.status)) ?? plans?.[0];
  const selectedJob =
    jobs.find((job) => job.id === modelId) ??
    jobs.find((job) => active(job.status)) ??
    jobs[0];
  const [archived, setArchived] = useState<Run>();
  const [archiveError, setArchiveError] = useState("");
  const recentRun = runs.some((r) => r.id === runId);
  useEffect(() => {
    if (!runId || recentRun || stageId !== "phase3d" || archived?.id === runId) return;
    const controller = new AbortController();
    void fetch("/api/control/runs/"+runId, {signal:controller.signal, cache:"no-store"})
      .then(async response => {
        if (!response.ok) throw new Error("Run unavailable");
        const {run} = await response.json();
        if (!controller.signal.aborted) setArchived(run);
      }).catch(() => {if (!controller.signal.aborted) setArchiveError("Could not load this run.");});
    return () => controller.abort();
  }, [runId, recentRun, stageId, archived?.id]);
  const motorRuns =
    stageId === "phase0" ? [] : runs.filter((run) => runStage(run) === stageId);
  if (archived && !motorRuns.some(r => r.id === archived.id)) motorRuns.push(archived);
  const selectedRun =
    motorRuns.find((run) => run.id === runId) ??
    motorRuns.find((run) => active(run.status)) ??
    (stageId === "phase3d" ? motorRuns.find((run) => !run.spec.skill && run.spec.component === "pipeline") : undefined) ??
    motorRuns[0];
  const runMetrics = selectedRun
    ? (historyMetrics ??
      metrics.filter((metric) => metric.runId === selectedRun.id))
    : [];
  const latestRunMetric = runMetrics.filter((metric) => !metric.kind).at(-1) ?? runMetrics.at(-1);
  const sample = runMetrics.findLast(
    (metric) => metric.motor || metric.interaction,
  );
  const latestTrial = sample?.motor ?? sample?.interaction;
  const latestCombatTrial = runMetrics
    .filter((metric) => metric.kind === "combat-trial")
    .at(-1)?.combat;
  const latestHeldOut = runMetrics
    .filter(
      (metric) => metric.kind === "combat-trial" && metric.combat?.heldOut,
    )
    .at(-1)?.combat;
  const selectedVariant =
    inspection?.variants[variantIndex] ?? inspection?.variants[0];
  const variant =
    selectedVariant &&
    variantDetail?.fingerprint === selectedVariant.fingerprint
      ? { ...selectedVariant, inspection: variantDetail.inspection }
      : selectedVariant;

  useEffect(() => {
    setVariantDetail(undefined);
    if (
      !selectedRun ||
      !selectedVariant?.inspection.hyperparameters.detailAvailable
    )
      return;
    const controller = new AbortController();
    void fetch(
      `/api/control/models/run/${selectedRun.id}/variant/${selectedVariant.fingerprint}`,
      { signal: controller.signal, cache: "no-store" },
    )
      .then((response) => (response.ok ? response.json() : undefined))
      .then((inspection: ModelInspection | undefined) => {
        if (!controller.signal.aborted && inspection)
          setVariantDetail({
            fingerprint: selectedVariant.fingerprint,
            inspection,
          });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [
    selectedRun?.id,
    selectedVariant?.fingerprint,
    selectedVariant?.inspection.hyperparameters.detailAvailable,
  ]);

  useEffect(() => {
    setConfig(undefined);
    if (!selectedJob?.artifacts.includes("config.json")) return;
    const controller = new AbortController();
    void fetch(
      `/api/control/goal-models/${selectedJob.id}/artifacts/config.json`,
      { signal: controller.signal },
    )
      .then((response) => (response.ok ? response.json() : undefined))
      .then((value) => {
        if (!controller.signal.aborted) setConfig(value);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [selectedJob?.id, selectedJob?.artifacts.includes("config.json")]);

  useEffect(() => {
    setInspection(undefined);
    setHistoryMetrics(undefined);
    setVariantIndex(0);
    if (!selectedRun || !online) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const response = await fetch(
          `/api/control/models/run/${selectedRun!.id}`,
          { signal: controller.signal, cache: "no-store" },
        );
        if (response.ok) setInspection(await response.json());
        const detail = await fetch(`/api/control/runs/${selectedRun!.id}`, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (detail.ok) setHistoryMetrics((await detail.json()).metrics);
      } catch {}
      if (!controller.signal.aborted) timer = setTimeout(poll, 5000);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [online, selectedRun?.id]);

  const perception =
    history.perception?.filter((j) => j.stage === stageId.slice(5)) ?? [];
  const coverage = isPerception(stageId)
    ? (history.perception ?? [])
        .filter(j => j.kind === "dataset" && j.status === "completed" && (j.generator!=="inventory" || stageId==="phase2f"))
        .map(j => ({ id: j.id, profile: j.profile, known: !!j.counts, ...observationCoverage(stageId.slice(5), j.counts) }))
    : [];
  const consumers = stage.phase === 1 ? runs.filter(run => {
    const sources = run.spec.curriculum?.composition.sources;
    if (run.status !== "running" || !sources) return false;
    return isPerception(stageId)
      ? perception.some(j => j.id === sources.perception)
      : jobs.some(j => j.id === sources.goal);
  }) : [];
  const classifiers=(history.selectors??[]).filter(m=>m.method==="reinforce"?stageId===(m.stage==="7B"?"phase4r":"phase10"):stageId==="phase4b");
  const recordCount = classifiers.length +
    (showSharedJobs ? history.planning?.jobs.length ?? 0 : 0) + perception.length + jobs.length + motorRuns.length + segments.length;
  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="architecture-detail-title"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="arch-page">
        <header className={styles.dialogHeader}>
          {onBack && <button className="secondary" onClick={onBack}>← Back</button>}
          <div>
            <span className="arch-kicker">PHASE {stage.code}</span>
            <h2 id="architecture-detail-title">
              {stage.id === "phase0" ? "Agent preview" : stage.name}
            </h2>
          </div>
          <Link className="primary" href={`/?view=training&stage=${stage.id}`}>
            {stage.id === "phase0"
              ? "Open preview"
              : flow?.mode === "Automatic"
                ? "Open memory"
              : progress
                ? "Open training"
                : "View plan"}{" "}
            <ArrowUpRight size={15} />
          </Link>
          <button aria-label="Close component details" onClick={onClose}>
            <X size={20} />
          </button>
        </header>
        <div className="arch-component">
          <section className="panel arch-component-head">
            {progress && (
              <div className={styles.summary}>
                <Status progress={progress} />
                <span>{progress.detail}</span>
                {progress.metric && (
                  <strong>
                    {progress.metric.label} · {metricText(progress.metric)}
                  </strong>
                )}
              </div>
            )}
            <p>{stage.description}</p>
            <div className="arch-contracts">
              <div>
                <small>Inputs</small>
                <p>{flow?.inputs ?? stage.inputs}</p>
              </div>
              <div>
                <small>Outputs</small>
                {stage.phase === 8 && (
                  <details>
                    <summary>{neatActions.length} shared NEAT action nodes</summary>
                    <p>{neatActions.join(", ")}</p>
                  </details>
                )}
                <p>{flow?.outputs ?? stage.outputs}</p>
              </div>
              <div>
                <small>Evaluation</small>
                <p>{flow?.evaluation ?? stage.evaluation}</p>
              </div>
            </div>
            {stageId === "phase3d" && (
              <>
                <h4>Training checkpoint</h4>
                <CombatLineage history={combatHistory} inspect={id => {setArchiveError(""); setRunId(id);}} />
                {archiveError && <p role="status">{archiveError}</p>}
              </>
            )}
            {stage.phase === 8 && stageId !== "phase3d" && (
              <>
                <h4>Generalist training</h4>
                <p>Each stage evolves its own independent NEAT population. Two scenarios drive evolution and a third measures held-out performance.</p>
                {generalistIds.filter(id=>networkPhase(id)===stageId).map(id=>(
                  <details key={id} className={styles.steps}>
                    <summary>{newCourse(id).steps.length} generalist lessons</summary>
                    <ol>{newCourse(id).steps.map((lesson,index)=>{
                      const last=motorRuns.find(r=>r.spec.component==="pipeline"&&r.spec.skill?.generalist&&r.spec.skill.step===index&&currentCourse(r.spec.skill)&&!r.spec.skill.mixed);
                      return <li key={lesson}>{lesson} {last&&<button onClick={()=>setRunId(last.id)}>{last.status}</button>}</li>;
                    })}</ol>
                  </details>
                ))}
              </>
            )}
            {stage.phase===7&&<SelectorFlow/>}
            {isCurriculum(stageId)&&curriculum.filter(s=>stageId==="phase9"||stageId===s.id).map(s=><section key={s.id}><h4>{stageCode(s.code)} · {s.name}</h4>{s.lessons.map(l=><p key={l.id}>{stageCode(l.id)} · {l.objective} · {l.blocked??l.networks.map(stageCode).join(" → ")}</p>)}</section>)}
            {(flow || sources.length > 0) && (
              <div className={styles.memoryTrace}>
                {sources.length > 0 && (
                  <>
                    <h4>Memory inputs</h4>
                    <div>{sources.map(({ id }) => stageLink(id))}</div>
                  </>
                )}
                {flow && (
                  <>
                    <h4>Where the results go</h4>
                    {flow.uses.map(({ result, targets }) => (
                      <div key={result}>
                        <span>{result} →</span>
                        {targets.map(stageLink)}
                      </div>
                    ))}
                    <p>{flow.note}</p>
                    <strong>
                      {flow.mode === "Automatic"
                        ? "Automatic · No training required"
                        : flow.mode === "Optional model"
                          ? "Works without a checkpoint · Optional shared training"
                          : "Trained with the shared memory model"}
                    </strong>
                  </>
                )}
              </div>
            )}
            {isWorkspaceStage(stageId) && !flow && (
                <>
                  <h4>Goals &amp; Planning flow</h4>
                  <div className="arch-network">
                    <div>2 · Goal selection</div>
                    <div style={{fontWeight: stage.phase === 3 ? 750 : 400}}>3 · Outcome prediction · 2 × 256</div>
                    <div style={{fontWeight: stage.phase === 4 ? 750 : 400}}>4 · Search + ranking · 2 × 128</div>
                  </div>
                  <p>Planning works without a checkpoint. Select the shared model to compare predictions. The optional mining pilot runs in Mineflayer previews.</p>
                </>
            )}
            {stageId === "phase1e" && <EncoderDiagram />}
            {networkPath[stageId] && (
              <>
                <h4>
                  {isPerception(stageId)
                    ? "Recorded observation network"
                    : "Progression network"}
                </h4>
                <div className="arch-network" aria-label="Network flow">
                  {networkPath[stageId].map((part, i) => (
                    <div key={part}>
                      {i > 0 ? "→ " : ""}
                      {part}
                    </div>
                  ))}
                </div>
                <p>
                  {isPerception(stageId)
                    ? "Prepare world-separated recordings from the training page. The stored profile controls available inputs."
                    : "Use the same progression dataset to compare goal models. The teacher applies legality after scoring."}
                </p>
              </>
            )}
            {online && stage.phase === 1 && (
              <>
                {!!coverage.length && (
                  <details>
                    <summary>Recorded datasets · {coverage.filter(d => d.ready).length} of {coverage.length} compatible</summary>
                    {coverage.map(d => (
                      <p key={d.id}>
                        {d.id.slice(0, 8)} · {d.profile} · {d.channel} · {d.known
                          ? d.splits.map((n, i) => n.toLocaleString() + " " + ["train", "validation", "test"][i]).join(" / ")
                          : "Coverage unavailable"}
                      </p>
                    ))}
                  </details>
                )}
                {consumers.map(r => (
                  <p key={r.id}>In use by curriculum run {r.id.slice(0, 8)}</p>
                ))}
              </>
            )}
            {online && plan && <PlanSteps plan={plan} />}
          </section>
          {progress && flow?.mode !== "Automatic" && (
            <section className="panel arch-models">
              <div className="arch-section-heading">
                <h3>{showSharedJobs ? "Shared model and dataset jobs" : "Models and runs"}</h3>
                <strong>
                  {recordCount} {recordCount === 1 ? "record" : "records"}
                </strong>
              </div>
              {!online ? (
                <p>Connect the control service to load current records.</p>
              ) : progress.status === "unavailable" && !progress.label ? (
                <p role="status">Model history unavailable.</p>
              ) : progress.status === "loading" ? (
                <p>Loading records…</p>
              ) : !recordCount ? (
                <p>
                  {stage.phase === 1
                    ? "No model runs recorded for this phase."
                    : plan
                    ? "Full run history is available above. No matching runs in the latest snapshot."
                    : "No matching models or recent runs."}
                </p>
              ) : null}
              {classifiers.map(m=><div key={m.id}><p>{m.method==="reinforce"?"RL candidate":"Supervised selector"} {m.id.slice(0,8)} · {m.status} · {m.samples??0} decisions · {m.method==="reinforce"?"Mean reward "+(m.meanReward?.toFixed(2)??"—"):(m.practiceRows??0)+" from practice"}</p>{m.status==="completed"&&<SelectorPreview model={m}/>}</div>)}
              {showSharedJobs && history.planning?.jobs.map(j=><p key={j.id}>{j.kind} · {j.id.slice(0,8)} · {j.status}</p>)}
              {isPerception(stageId) && <PerceptionRecords jobs={perception} />}
              {segments.map((job) => (
                <p key={job.id}>
                  Segmentation model {job.id.slice(0, 8)} · {job.status} ·{" "}
                  {new Date(job.createdAt).toLocaleString()}
                </p>
              ))}
              {!!jobs.length && (
                <div className="arch-record-layout">
                  <div
                    className="arch-record-list"
                    role="group"
                    aria-label="Saved models"
                  >
                    {jobs.map((job) => (
                      <button
                        key={job.id}
                        aria-pressed={selectedJob?.id === job.id}
                        onClick={() => setModelId(job.id)}
                      >
                        <strong>
                          {job.id.slice(0, 8)} · {job.status}
                        </strong>
                        <small>
                          {new Date(job.createdAt).toLocaleString()}
                        </small>
                      </button>
                    ))}
                  </div>
                  {selectedJob && (
                    <GoalModelDetail job={selectedJob} config={config} />
                  )}
                </div>
              )}
              {!!motorRuns.length && (
                <div className="arch-record-layout">
                  <div
                    className="arch-record-list"
                    role="group"
                    aria-label="Training runs"
                  >
                    {motorRuns.map((run) => (
                      <button
                        key={run.id}
                        aria-pressed={selectedRun?.id === run.id}
                        onClick={() => setRunId(run.id)}
                      >
                        <strong>
                          {sessionName(run)} · {run.id.slice(0, 8)}
                        </strong>
                        <small>
                          {run.status} ·{" "}
                          {new Date(run.createdAt).toLocaleString()}
                        </small>
                      </button>
                    ))}
                  </div>
                  {selectedRun && (
                    <div className="arch-record-detail">
                      <h4>
                        {sessionName(selectedRun)} · {selectedRun.status}
                      </h4>
                      <p>
                        Trial episode {selectedRun.episode} ·{" "}
                        {selectedRun.spec.agents} agents
                      </p>
                      {!inspection ? (
                        <p>No model inspection snapshot is available yet.</p>
                      ) : !inspection.variants.length ? (
                        <p>No model was active in this run.</p>
                      ) : (
                        <>
                          <div className="arch-variant-picker">
                            {inspection.variants.map((item, index) => (
                              <button
                                key={`${item.role}-${item.fingerprint}`}
                                aria-pressed={selectedVariant === item}
                                onClick={() => setVariantIndex(index)}
                              >
                                {item.role} ·{" "}
                                {item.agents.length === 1
                                  ? item.agents[0]
                                  : item.agents.length > 1
                                    ? `${item.agents.length} clients`
                                    : item.inspection.implementation}
                              </button>
                            ))}
                          </div>
                          {variant && (
                            <>
                              <p>
                                {variant.inspection.framework} ·{" "}
                                {variant.inspection.status} ·{" "}
                                {variant.inspection.parameters?.toLocaleString() ??
                                  "Unknown"}{" "}
                                parameters
                              </p>
                              {variant.inspection.status === "ready" ? (
                                <>
                                  {variant.inspection.hyperparameters
                                    .genomeIndex !== undefined && (
                                    <p>
                                      Active genome #
                                      {String(
                                        variant.inspection.hyperparameters
                                          .genomeIndex,
                                      )}{" "}
                                      · partial fitness{" "}
                                      {num(
                                        variant.inspection.hyperparameters
                                          .partialFitness as number,
                                        2,
                                      )}
                                    </p>
                                  )}
                                  {variant.inspection.hyperparameters
                                    .trainingWins !== undefined && (
                                    <p>
                                      Verified training wins:{" "}
                                      {String(
                                        variant.inspection.hyperparameters
                                          .trainingWins,
                                      )}
                                      . Selection ranks wins before reward.
                                    </p>
                                  )}
                                  {variant.inspection.hyperparameters
                                    .assignment && (
                                    <p>
                                      {String(
                                        variant.inspection.hyperparameters
                                          .assignment,
                                      )}
                                    </p>
                                  )}
                                  <div className="arch-module-list">
                                    {variant.inspection.nodes.map((node) => (
                                      <div key={node.id}>
                                        <strong>{node.label}</strong>
                                        <span>{node.kind}</span>
                                      </div>
                                    ))}
                                  </div>
                                  <details className="arch-connections">
                                    <summary>
                                      Connections (
                                      {variant.inspection.edges.length})
                                    </summary>
                                    <div className="arch-edge-list">
                                      {variant.inspection.edges.map(
                                        (edge, index) => (
                                          <div
                                            key={`${edge.from}-${edge.to}-${index}`}
                                          >
                                            {variant.inspection.nodes.find(
                                              (node) => node.id === edge.from,
                                            )?.label ?? edge.from}
                                            {" → "}
                                            {variant.inspection.nodes.find(
                                              (node) => node.id === edge.to,
                                            )?.label ?? edge.to}
                                            {" · "}
                                            {edge.label}
                                          </div>
                                        ),
                                      )}
                                    </div>
                                  </details>
                                </>
                              ) : (
                                <p>
                                  {variant.inspection.reason ??
                                    "This run does not expose a trained model."}
                                </p>
                              )}
                            </>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {online &&
            stage.phase === 8 &&
            selectedRun?.spec.component === "pipeline" &&
            selectedRun.episode > 0 && (
              <details
                className={styles.steps}
                onToggle={(event) =>
                  setInspectPopulation(event.currentTarget.open)
                }
              >
                <summary>
                  Inspect population, champion and diversity archive
                </summary>
                {inspectPopulation && (
                  <CombatArchitectures
                    runs={[selectedRun]}
                    online={online}
                    key={selectedRun.id}
                  />
                )}
              </details>
            )}
          {online && (selectedJob || selectedRun) && (
            <section className="panel arch-performance">
              <h3>Performance</h3>
              {selectedJob ? (
                <GoalPerformance job={selectedJob} />
              ) : selectedRun ? (
                <>
                  <div className="arch-metrics">
                    <MetricCard
                      label="Mean reward"
                      value={num(latestRunMetric?.reward, 2)}
                      detail="Latest sampled episode"
                    />
                    <MetricCard
                      label="Agent throughput"
                      value={num(latestRunMetric?.stepsPerSecond)}
                      detail="Steps per second"
                    />
                    <MetricCard
                      label="Worker memory"
                      value={num(latestRunMetric?.workerMemoryMb)}
                      detail="MB, latest sample"
                    />
                    <MetricCard
                      label="Run progress"
                      value={`${(selectedRun.progress * 100).toFixed(0)}%`}
                      detail={`${selectedRun.episode} episodes reached`}
                    />
                    <MetricCard
                      label={
                        selectedRun.spec.stage === "pvp"
                          ? "Last trial wins"
                          : "Last trial success"
                      }
                      value={
                        selectedRun.spec.stage === "pvp"
                          ? latestCombatTrial
                            ? `${latestCombatTrial.wins}/${latestCombatTrial.trials}`
                            : "No sample"
                          : latestTrial
                            ? `${latestTrial.successes}/${latestTrial.trials}`
                            : "No sample"
                      }
                      detail={
                        selectedRun.spec.stage === "pvp"
                          ? "Server verified kills and wins"
                          : "Agents completing the task"
                      }
                    />
                    {selectedRun.spec.stage === "pvp" && (
                      <MetricCard
                        label={
                          selectedRun.spec.component === "evaluation"
                            ? "Frozen evaluation win rate"
                            : "Held-out population win rate"
                        }
                        value={
                          latestHeldOut
                            ? pct(latestHeldOut.winRate)
                            : "No sample"
                        }
                        detail={
                          selectedRun.spec.component === "evaluation"
                            ? selectedRun.spec.combatBaseline
                              ? "Scripted baseline, latest scenario"
                              : `Champion ${selectedRun.spec.combatSource?.slice(0, 8) ?? ""}, latest scenario`
                            : "Latest validation scenario, excluded from fitness"
                        }
                      />
                    )}
                  </div>
                  {!latestRunMetric && (
                    <p className="arch-empty">
                      This run has no performance samples yet.
                    </p>
                  )}
                </>
              ) : null}
            </section>
          )}
        </div>
      </div>
    </dialog>
  );
}

function MetricCard({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <div className="arch-metric">
      <small>{label}</small>
      <strong>{value}</strong>
      <span>{detail}</span>
    </div>
  );
}

function GoalModelDetail({
  job,
  config,
}: {
  job: GoalModelJob;
  config?: GoalConfig;
}) {
  return (
    <div className="arch-record-detail">
      {config?.modules && (
        <details>
          <summary>
            {config.network} · {config.trainable?.toLocaleString()} trainable ·
            0 frozen
          </summary>
          <pre style={{ whiteSpace: "pre-wrap" }}>{config.modules}</pre>
        </details>
      )}
      {config?.dependencies && Object.keys(config.dependencies).length > 0 && (
        <details>
          <summary>Recipe and milestone prerequisites</summary>
          <pre style={{ maxHeight: 280, overflow: "auto" }}>
            {JSON.stringify(config.dependencies, null, 2)}
          </pre>
        </details>
      )}
      {config?.perception_model && (
        <p>Frozen perception encoder · {config.perception_model}</p>
      )}
      <h4>Goal predictor · {job.status}</h4>
      <p>
        Model {job.id} · version {job.modelVersion}
        {job.parentId ? ` · derived from ${job.parentId.slice(0, 8)}` : ""}
      </p>
      {job.error && <p role="status">{job.error}</p>}
      {config?.architecture ? (
        <>
          <div className="arch-network" aria-label="Saved model architecture">
            <div>
              {job.stageId === "phase1e"
                ? "Inventory · Storage · World · Vitals · History · Outcomes · Objective"
                : config.network === "candidate" ||
                    config.network === "embedding"
                  ? "State + prerequisite graph + item embeddings"
                  : "Structured state"}
            </div>
            <span>→</span>
            <div>
              {config.architecture.layers} hidden layers
              <br />
              <small>
                {config.architecture.width} units · dropout{" "}
                {config.architecture.dropout}
              </small>
            </div>
            <span>→</span>
            <div>
              Goal scores
              <br />
              <small>{config.goals?.length ?? "?"} goals</small>
            </div>
            <div>Blocked score</div>
            {job.stageId === "phase1e" && (
              <div>
                Feasibility + expected progress
                <br />
                <small>
                  {config.verified_attempts
                    ? config.verified_attempts +
                      " verified attempts plus proxies"
                    : "Teacher-based estimates"}
                </small>
              </div>
            )}
          </div>
          <p>
            {job.evaluation?.parameter_count?.toLocaleString() ?? "Unknown"}{" "}
            parameters · {config.features?.objective ?? "Goal selection"}
          </p>
        </>
      ) : (
        <p>
          {job.status === "running"
            ? "Architecture will appear after this training job saves its configuration."
            : "No saved architecture is available for this model."}
        </p>
      )}
    </div>
  );
}

function GoalPerformance({ job }: { job: GoalModelJob }) {
  const evaluation = job.evaluation;
  const test = evaluation?.splits.test;
  const ood = evaluation?.splits.ood_test;
  const latest = job.metrics.at(-1);
  return (
    <>
      <div className="arch-metrics">
        <MetricCard
          label="Validation top 1"
          value={pct(latest?.validation_top1)}
          detail="Latest training epoch"
        />
        <MetricCard
          label="Masked test top 1"
          value={pct(test?.top1)}
          detail={
            "Raw " +
            pct(test?.raw_top1) +
            " · Fallback " +
            pct(test?.policy_top1)
          }
        />
        <MetricCard
          label="Out of distribution"
          value={pct(ood?.top1)}
          detail="OOD top 1"
        />
        <MetricCard
          label="Inference latency"
          value={
            evaluation
              ? `${num(evaluation.latency.median_ms, 2)} ms`
              : "No sample"
          }
          detail="Median, warm process"
        />
      </div>
      {evaluation && (
        <div className="arch-evaluation">
          <div>
            <strong>Top 3 test accuracy</strong>
            <span>{pct(test?.top3)}</span>
          </div>
          <div>
            <strong>Invalid goal selection</strong>
            <span>{pct(test?.masked_invalid_rate)}</span>
          </div>
          <div>
            <strong>Blocked state accuracy</strong>
            <span>{pct(test?.blocked_accuracy)}</span>
          </div>
          <div>
            <strong>Best epoch</strong>
            <span>
              {evaluation.best_epoch} / {evaluation.epochs_completed}
            </span>
          </div>
        </div>
      )}
      {!evaluation && (
        <p className="arch-empty">
          Evaluation will appear after this model completes training.
        </p>
      )}
    </>
  );
}
