"use client";
import {skillCourse} from "../../../packages/core/src/skill-course";
import {networkPhase} from "../../../packages/core/src/phase3";

import { isGoal, isPerception } from "../lib/training-progress";
import type { ReactNode } from "react";
import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  Eye,
  LayoutGrid,
  ListChecks,
  Search,
} from "lucide-react";
import type { Metric, Run } from "@mlcraft/core";
import {
  matchesPhase,
  previousStageNames,
  trainingGroups,
  trainingGroup,
  trainingSections,
  trainingStages,
  type TrainingStageId,
} from "../lib/training-stages";
import {
  active,
  goalProgress,
  runStage,
  components,
  isTrainer,
  type ComponentId,
  sessionName,
  skills,
  trialCount,
} from "../lib/training-progress";
import { useTrainingProgress } from "./use-training-history";
import { Status, Score, statusLabels, metricText } from "./training-indicators";
import { MinecraftIcon } from "./minecraft-icon";
import { Badge } from "./telemetry";
import styles from "./training-stages.module.css";

type Stage = (typeof trainingStages)[number];
const trainers = trainingStages.filter(
  (stage): stage is Extract<Stage, { id: ComponentId }> => isTrainer(stage.id),
);
type Filters = { roadmap: boolean; search: string; section: string };
const tabs = [
  { name: "All sections", value: "", label: "" },
  ...trainingSections.map(({ name, label }) => ({ name, value: name, label })),
];

function SectionTabs({ section, select, total }: {
  total: number;
  section: string;
  select: (section: string) => void;
}) {
  return (
    <div className={styles.sections} role="tablist" aria-label="Training sections">
      {tabs.map(({ name, value, label }, index) => (
        <button
          key={name}
          id={`training-section-${index}`}
          type="button"
          role="tab"
          aria-selected={section === value}
          aria-controls="training-components"
          tabIndex={section === value ? 0 : -1}
          onClick={() => select(value)}
          onKeyDown={(event) => {
            const next = {
              ArrowRight: (index + 1) % tabs.length,
              ArrowLeft: (index + tabs.length - 1) % tabs.length,
              Home: 0,
              End: tabs.length - 1,
            }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            select(tabs[next].value);
            document.getElementById(`training-section-${next}`)?.focus();
          }}
        >
          <span>{label || `${total} stages`}</span>
          {name}
        </button>
      ))}
    </div>
  );
}

type Destination = { stage: TrainingStageId } | { run: string };
function TrainingLink({
  to,
  children,
  className,
}: {
  to: Destination;
  children: ReactNode;
  className: string;
}) {
  const href = "/?view=training&" + new URLSearchParams(to);
  return (
    <Link href={href} prefetch={false} className={className}>
      {children}
    </Link>
  );
}

type Activity = {
  key: string;
  to: Destination;
  title: string;
  status: string;
  detail: string;
};

function currentActivity(
  runs: Run[],
  history: ReturnType<typeof useTrainingProgress>["history"],
): Activity[] {
  const activities: Activity[] = runs
    .filter((run) => !run.spec.simulation && active(run.status))
    .map((run) => {
      const id = runStage(run);
      const name =
        id === "phase0"
          ? "Agent preview"
          : id
            ? components[id][0]
            : run.spec.stage.replaceAll("_", " ");
      return {
        key: run.id,
        to: id ? { stage: id } : { run: run.id },
        title: [name, sessionName(run)].filter(Boolean).join(" · "),
        status:
          run.status === "running"
            ? run.spec.preview
              ? "Live preview"
              : "Now training"
            : statusLabels[run.status],
        detail: run.spec.preview
          ? "Live agent inputs and feeds"
          : `${trialCount(run)} · ${run.spec.agents} ${run.spec.agents === 1 ? "agent" : "agents"}`,
      };
    });
  for (const job of history.goals ?? []) {
    if (active(job.status))
      activities.push({
        key: job.id,
        to: { stage: isGoal(job.stageId) ? job.stageId : "phase1a" },
        title: components[isGoal(job.stageId) ? job.stageId : "phase1a"][0],
        status: "Now training",
        detail:
          goalProgress(job).detail +
          " · " +
          (job.phase ?? "Supervised training"),
      });
  }
  for (const job of history.perception ?? []) {
    const stage = "phase" + (job.stage ?? "2d");
    if (active(job.status) && isPerception(stage))
      activities.push({
        key: job.id,
        to: { stage },
        title: components[stage][0],
        status: job.stage ? "Now training" : "Importing",
        detail: "Recorded observations",
      });
  }
  for (const job of history.segmentation ?? []) {
    if (active(job.status))
      activities.push({
        key: job.id,
        to: { stage: "phase2b" },
        title: components.phase2b[0],
        status: job.kind === "dataset" ? "Importing" : "Now training",
        detail:
          job.kind === "dataset"
            ? "Preparing segmentation data"
            : "Training segmentation model",
      });
  }
  for(const plan of history.generalists??[]){
    if(!plan.settings.generalist)continue;
    if(plan.status!=="running"&&plan.status!=="paused")continue;
    const id=networkPhase(plan.settings.network);
    if(activities.some(a=>"stage" in a.to&&a.to.stage===id))continue;
    const course=skillCourse(plan.settings);
    activities.push({key:plan.id,to:{stage:id},title:components[id][0],status:statusLabels[plan.status],
      detail:["Generalist",plan.mixed?"Mixed practice":course.steps[plan.step],plan.phase].join(" · ")});
  }
  for (const id of skills) {
    const plan = history.plans[id]?.find((plan) => active(plan.status));
    if (plan && !activities.some((a) => "stage" in a.to && a.to.stage === id))
      activities.push({
        key: plan.id,
        to: { stage: id },
        title: components[id][0],
        status: statusLabels[plan.status],
        detail: `Full run · ${plan.stageIndex} / ${plan.stages.length} steps`,
      });
  }
  return activities;
}

export function TrainingStages({
  runs,
  metrics,
  online,
  filters,
  onFilter,
  completedStages,
  onTogglePhase,
  onToggleStage,
}: {
  filters: Filters;
  onFilter: (filters: Filters) => void;
  runs: Run[];
  metrics: Metric[];
  online: boolean;
  completedStages: TrainingStageId[];
  onTogglePhase: (ids: TrainingStageId[]) => void;
  onToggleStage: (id: TrainingStageId) => void;
}) {
  const { roadmap, search, section } = filters;
  const setSearch = (search: string) => onFilter({ roadmap, search, section: "" });
  const { history, progressFor } = useTrainingProgress(online, runs, metrics);
  const [first, ...others] = online ? currentActivity(runs, history) : [];
  const partial = [
    history.goals,
    history.segmentation,
    history.perception,
    ...Object.values(history.plans),
  ].includes(null);
  const query = search.trim().toLowerCase();
  const matches = (stage: Stage) =>
    matchesPhase(stage, query) ?? [
      previousStageNames(stage),
      stage.name,
      "phase " + stage.code,
      trainingGroup(stage).name,
      trainingGroup(stage).parent ?? "",
      stage.description,
      stage.id === "phase0"
        ? "agent preview"
        : isTrainer(stage.id)
          ? components[stage.id].join(" ")
          : "",
    ].some((value) => value.toLowerCase().includes(query));
  const visible = trainers.filter(matches);
  const showRoadmap = roadmap || !visible.length;
  const inSection = (stage: Stage) =>
    !section || trainingGroup(stage).section?.name === section;
  const stages: Stage[] = showRoadmap
    ? trainingStages.filter((stage) => matches(stage) && inSection(stage))
    : visible.filter(inSection);
  const showSimulation = !section && "simulate minecraft survival random trained agents".includes(query);
  return (
    <div className={styles.page}>
      <div className={styles.heading}>
        <h1>Training overview</h1>
        <TrainingLink className={styles.preview} to={{ stage: "phase0" }}>
          <Eye size={16} /> Agent preview <ArrowUpRight size={14} />
        </TrainingLink>
      </div>
      {first ? (
        <TrainingLink className={styles.hero} to={first.to}>
          <div className={styles.heroText}>
            <span className={styles.kicker}>
              <i />
              {first.status}
            </span>
            <h2>{first.title}</h2>
            <p>{first.detail}</p>
          </div>
          <span className={styles.open}>
            Open {"stage" in first.to ? "stage" : "run"}{" "}
            <ArrowRight size={16} />
          </span>
        </TrainingLink>
      ) : (
        <div className={styles.hero}>
          <div className={styles.heroText}>
            <span className={styles.kicker}>Training status</span>
            <h2>
              {!online
                ? "Telemetry offline"
                : history.goals === undefined
                  ? "Checking activity…"
                  : partial
                    ? "Some training data is unavailable"
                    : "No active training"}
            </h2>
            <p>Select a component to inspect results or configure a run.</p>
          </div>
        </div>
      )}
      {others.map((item) => (
        <TrainingLink className={styles.extra} key={item.key} to={item.to}>
          <strong>
            {item.status} · {item.title}
          </strong>
          <span>{item.detail}</span>
          <ArrowUpRight size={16} />
        </TrainingLink>
      ))}

      <div className={styles.toolbar}>
        <div className={styles.tabs}>
          <button
            aria-pressed={!showRoadmap}
            onClick={() => {
              onFilter({
                ...filters,
                roadmap: false,
                search: visible.length ? search : "",
              });
            }}
          >
            <LayoutGrid size={16} /> Components <span>{trainers.length}</span>
          </button>
          <button
            aria-pressed={showRoadmap}
            onClick={() => onFilter({ ...filters, roadmap: true })}
          >
            <ListChecks size={18} /> Full roadmap{" "}
            <span>{trainingStages.length}</span>
          </button>
        </div>
        <label className={styles.search}>
          <Search size={16} />
          <input
            type="search"
            aria-label="Search stages"
            placeholder="Search stages…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
      </div>

      <SectionTabs
        section={section}
        total={showRoadmap ? trainingStages.length : trainers.length}
        select={(section) => onFilter({ ...filters, section })}
      />
      <div
        id="training-components"
        role="tabpanel"
        aria-labelledby={`training-section-${tabs.findIndex((tab) => tab.value === section)}`}
      >
        {!stages.length && !showSimulation && (
          <div className={styles.empty}>
            {section ? (
              <>
                No matching stages in {section}.{" "}
                <button onClick={() => onFilter({ ...filters, section: "" })}>
                  Show all matches
                </button>
              </>
            ) : (
              <>
                No stages found.{" "}
                <button onClick={() => setSearch("")}>Clear search</button>
              </>
            )}
          </div>
        )}
        {showRoadmap && stages.length > 0 && (
          <p className={styles.hint}>
            {completedStages.length} of {trainingStages.length} stages marked
            complete. A saved selector checks off 7A, 7B, 10 or 12. Other checks are personal. Phase 9 qualification comes from evaluation results.
          </p>
        )}
        {trainingGroups.map(({ phase, stages: members, name, parent, label }) => {
          const items = members.filter((stage) => stages.includes(stage));
          if (!items.length) return null;
          if (!showRoadmap) {
            return (
              <section className={styles.group} key={phase} aria-labelledby={`phase-${phase}`}>
                <h2 id={`phase-${phase}`} className={styles.groupTitle}>
                  <span>{label}</span>
                  {parent && <small>{parent} / </small>}
                  {name}
                </h2>
                <div className={styles.grid}>
                  {items.map((stage) => {
                    if (!isTrainer(stage.id)) return null;
                    const progress = progressFor(stage.id);
                    const [name, description] = components[stage.id];
                    return (
                      <TrainingLink
                        key={stage.id}
                        to={{ stage: stage.id }}
                        className={styles.card}
                      >
                        <div className={styles.identity}>
                          <span className={styles.icon} data-id={stage.id}>
                            <MinecraftIcon name={stage.icon} size={31} />
                          </span>
                          <div>
                            <span className={styles.code}>
                              Phase {stage.code}
                              {stage.phase === 9 ? " · Test only" :
                                stage.phase === 8 ? " · Trains a skill" :
                                stage.phase === 7 || stage.phase === 12 || stage.phase === 10 ? " · Trains the selector" : ""}
                            </span>
                            <h3>{name}</h3>
                          </div>
                          <ArrowUpRight size={18} />
                        </div>
                        <p>{description}</p>
                        <Score progress={progress} />
                        <div className={styles.footer}>
                          <Status progress={progress} />
                          <span>{progress.detail}</span>
                        </div>
                      </TrainingLink>
                    );
                  })}
                </div>
              </section>
            );
          }
          return (
            <section key={phase} className={styles.phase}>
              <h2>
                <label>
                  <input
                    type="checkbox"
                    aria-label={`Mark all of ${name} complete`}
                    disabled={phase === 12 || phase === 10 || phase === 7}
                    checked={members.every((stage) => completedStages.includes(stage.id))}
                    onChange={() => onTogglePhase(members.map((stage) => stage.id))}
                  />
                  {label} · {parent && parent + " / "}{name}
                </label>
              </h2>
              {items.map((stage) => {
                const progress = isTrainer(stage.id)
                  ? progressFor(stage.id)
                  : undefined;
                return (
                  <div className={styles.row} key={stage.id}>
                    <input
                      type="checkbox"
                      aria-label={`Mark ${stage.name} complete`}
                      disabled={stage.id === "phase12" || stage.id === "phase10" || stage.phase === 7}
                      checked={completedStages.includes(stage.id)}
                      onChange={() => onToggleStage(stage.id)}
                    />
                    <TrainingLink
                      to={{ stage: stage.id }}
                      className={styles.rowLink}
                    >
                      <MinecraftIcon name={stage.icon} size={24} />
                      <span className={styles.code}>{stage.code}</span>
                      <strong>
                        {stage.id === "phase0" ? "Agent preview" : stage.name}
                      </strong>
                      {progress?.metric && (
                        <span className={styles.rowMetric}>
                          {progress.metric.label} ·{" "}
                          {metricText(progress.metric)}
                        </span>
                      )}
                      {progress ? (
                        <Status progress={progress} />
                      ) : (
                        <span>
                          {stage.id === "phase0" ? "Preview" : "Planned"}
                        </span>
                      )}
                      <ChevronRight size={16} />
                    </TrainingLink>
                  </div>
                );
              })}
            </section>
          );
        })}
      </div>
      {showSimulation && (
        <section className={styles.phase}>
          <Link className={styles.rowLink} href="/?view=training&stage=simulate">
            <MinecraftIcon name="ender_eye" size={24}/>
            <strong>Simulate</strong>
            <span>Complete Minecraft</span>
            <ChevronRight size={16}/>
          </Link>
        </section>
      )}
    </div>
  );
}

export function PlannedTrainingStage({ id }: { id: TrainingStageId }) {
  const stage = trainingStages.find((entry) => entry.id === id);
  if (!stage || isTrainer(stage.id) || stage.id === "phase0") return null;
  return (
    <section className="panel planned-stage">
      <div className="planned-stage-summary">
        <MinecraftIcon name={stage.icon} size={42} />
        <div>
          <Badge status="not implemented" />
          <p>{stage.description}</p>
        </div>
      </div>
      <p className="notice">
        This stage is a planning placeholder. Training, datasets and checkpoints
        for this stage are not yet available.
      </p>
      <dl className="planned-stage-spec">
        <div>
          <dt>Planned inputs</dt>
          <dd>{stage.inputs}</dd>
        </div>
        <div>
          <dt>Planned outputs</dt>
          <dd>{stage.outputs}</dd>
        </div>
        <div>
          <dt>Evaluation goals</dt>
          <dd>{stage.evaluation}</dd>
        </div>
      </dl>
    </section>
  );
}
