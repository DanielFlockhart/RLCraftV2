"use client";

import { isCurriculum } from "../../../packages/core/src/curriculum";
import { CombatLineage } from "./combat-lineage";
import type { CombatHistory } from "../lib/combat-training-state";

import {
  networkIds,
  networkPhase,
  phase3Networks,
} from "../../../packages/core/src/phase3";
import { useState, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Map as MapIcon,
  Workflow,
  ArrowUpRight,
  BrainCircuit,
  CircleDashed,
  Info,
  RefreshCcw,
  ScanEye,
  Search,
  Waypoints,
  X,
} from "lucide-react";
import { trainingStages, type TrainingStageId } from "../lib/training-stages";
import {
  components,
  isTrainer,
  type ComponentId,
  type Progress,
} from "../lib/training-progress";
import { MinecraftIcon } from "./minecraft-icon";
import { Status, metricText } from "./training-indicators";
import styles from "./architecture-map.module.css";

type Track = {
  title: string;
  phase: string;
  icon: typeof ScanEye;
  tone: string;
  steps: TrainingStageId[][];
};

// Each level runs down the page. Tracks within a level and components
// within a step are independent parts of the training roadmap.
const flow: Track[][] = [
  [
    {
      title: "Agent preview",
      phase: "0",
      icon: ScanEye,
      tone: "mint",
      steps: [["phase0"]],
    },
  ],
  [
    {
      title: "State & goals",
      phase: "1",
      icon: BrainCircuit,
      tone: "purple",
      steps: [
        ["phase1a"],
        ["phase1b", "phase1c"],
        ["phase1d", "phase1e"],
        ["phase1f"],
      ],
    },
    {
      title: "Vision & perception",
      phase: "2",
      icon: ScanEye,
      tone: "mint",
      steps: [
        ["phase2a", "phase2b"],
        ["phase2c", "phase2e"],
        ["phase2f"],
        ["phase2d"],
        ["phase2g"],
      ],
    },
  ],
  [
    {
      title: "Skill arbitration",
      phase: "4",
      icon: Workflow,
      tone: "amber",
      steps: [["phase4a"], ["phase4b"], ["phase4c"]],
    },
  ],
  [
    {
      title: "Player skills",
      phase: "3",
      icon: Waypoints,
      tone: "amber",
      steps: [
        [
          "phase3a",
          "phase3b",
          "phase3c",
          "phase3d",
          "phase3e",
          "phase3f",
          "phase3g",
          "phase3h",
          "phase3i",
          "phase3j",
          "phase3k",
          "phase3l",
        ],
      ],
    },
  ],
];

const loopSteps = new Set<TrainingStageId>([
  "phase9",
  "phase10",
  "phase11",
  "phase12",
]);

const memoryTitle = "Memory & planning";
const memoryPhases = [
  {
    phase: 5,
    title: "Spatial intelligence",
  },
  {
    phase: 6,
    title: "Memory systems",
  },
  {
    phase: 7,
    title: "Predictive world model",
  },
  {
    phase: 8,
    title: "Hierarchical planner",
  },
];

const names: Partial<Record<TrainingStageId, string>> = {
  phase0: "Agent preview",
  phase1b: "State representations",
  phase1d: "Goal prediction with partial data",
  phase4c: "Interrupt and resume skills",
  phase10: "End-to-end learning",
};

const filters = ["All", "Available", "Planned"] as const;
type Filter = (typeof filters)[number];
type Stage = (typeof trainingStages)[number];
const available = (stage: Stage) =>
  stage.id === "phase0" || isTrainer(stage.id);
const availableCount = trainingStages.filter(available).length;
const counts = {
  All: trainingStages.length,
  Available: availableCount,
  Planned: trainingStages.length - availableCount,
};

type MapProps = {
  combatHistory?: CombatHistory;
  progressFor: (id: ComponentId) => Progress;
  onInspect: (id: TrainingStageId) => void;
  previewLive: boolean;
};

function Branch({ fork }: { fork: boolean }) {
  return (
    <div className={styles.connector} data-fork={fork} aria-hidden="true">
      <span />
    </div>
  );
}

function Connection({ from, to }: { from: number; to: number }) {
  if (from !== to) return <Branch fork={to > 1} />;
  return (
    <div className={styles.straight} aria-hidden="true">
      <ArrowDown size={18} />
      {to === 2 && <ArrowDown size={18} />}
    </div>
  );
}

function StageNode({
  stage,
  progressFor,
  onInspect,
  previewLive,
  combatHistory,
  children,
}: MapProps & { stage: Stage; children?: ReactNode }) {
  const progress = isTrainer(stage.id) ? progressFor(stage.id) : undefined;
  const metric = progress?.metric;
  const name = isTrainer(stage.id)
    ? components[stage.id][0]
    : (names[stage.id] ?? stage.name);
  return (
    <div
      className={styles.node}
      data-status={
        progress?.status ?? (stage.id === "phase0" ? "preview" : "planned")
      }
    >
      <Link
        prefetch={false}
        href={`/?view=training&stage=${stage.id}`}
        title={`${stage.code} · ${stage.name}`}
        className={styles.link}
      >
        <div className={styles.title}>
          <MinecraftIcon name={stage.icon} size={22} />
          <span>{stage.code}</span>
          <strong>{name}</strong>
          {available(stage) ? (
            <ArrowUpRight size={14} />
          ) : (
            <CircleDashed aria-label="Planned" size={13} />
          )}
        </div>
        {stage.id === "phase3d" && combatHistory && (
          <CombatLineage history={combatHistory} />
        )}
        {stage.phase === 3 && !(stage.id === "phase3d" && combatHistory) && (
          <ul className={styles.skillNames}>
            {networkIds
              .filter((id) => networkPhase(id) === stage.id)
              .map((id) => (
                <li key={id}>
                  <b>{id}</b>
                  {phase3Networks[id][0]}
                </li>
              ))}
          </ul>
        )}
        {stage.id === "phase0" && (
          <span className={styles.preview}>
            {previewLive ? "Preview active" : "Live inputs and feeds"}
          </span>
        )}
        {progress && !(stage.id === "phase3d" && combatHistory?.retrying) && (
          <>
            <div className={styles.detail}>
              <Status progress={progress} />
              <span>{progress.detail}</span>
            </div>
            {metric && (
              <>
                <div className={styles.result}>
                  <span>{metric.label}</span>
                  <strong>{metricText(metric)}</strong>
                </div>
                <div className={styles.track} aria-hidden="true">
                  <span
                    style={{
                      width:
                        Math.max(0, Math.min(100, metric.rate * 100)) + "%",
                    }}
                  />
                </div>
              </>
            )}
          </>
        )}
      </Link>
      <button
        className={styles.inspect}
        onClick={() => onInspect(stage.id)}
        aria-haspopup="dialog"
        aria-label={`Inspect ${name}`}
        title="Inspect component"
      >
        <Info size={15} />
      </button>
      {children}
    </div>
  );
}

function TrainingLoop({
  stages,
  children,
  ...props
}: MapProps & {
  stages: Stage[];
  children: ReactNode;
}) {
  if (!stages.length) return children;
  const groups = stages.filter((s) => s.phase === 9 && s.id !== "phase9");
  const partners = stages.filter(
    (s) => loopSteps.has(s.id) && s.id !== "phase11",
  );
  const detector = stages.find((s) => s.id === "phase11");
  const linked = !!detector && partners.length > 0;
  const showLearningPath = partners.some((stage) => stage.id === "phase10");
  const complete =
    stages.filter((s) => loopSteps.has(s.id)).length === loopSteps.size;
  return (
    <section
      id="training-loop"
      className={styles.training}
      aria-label="Training loop"
      data-connected={complete && !!children}
    >
      <header>
        <h2>
          <RefreshCcw size={19} /> Training loop
        </h2>
        {children ? (
          <a href="#training-steps">
            Phases 9–12 <ArrowDown size={13} />
          </a>
        ) : (
          <span>Phases 9–12</span>
        )}
        {complete && children && (
          <ArrowLeft
            className={styles.returnArrow}
            size={18}
            aria-hidden="true"
          />
        )}
      </header>
      {children}
      <div id="training-steps" className={styles.cycle}>
        <div
          className={styles.trainingPath}
          data-feedback={linked}
          style={
            linked
              ? { gridTemplateRows: "repeat(" + partners.length + ", auto)" }
              : undefined
          }
        >
          {partners.map((stage, index) => (
            <div
              key={stage.id}
              className={styles.cycleStep}
              data-phase={stage.phase}
            >
              {index > 0 && showLearningPath && (
                <ArrowDown size={18} aria-hidden="true" />
              )}
              <StageNode {...props} stage={stage}>
                {stage.id === "phase9" && groups.length > 0 && (
                  <section
                    className={styles.lessonGrid}
                    aria-label="Curriculum stages"
                  >
                    {groups.map((group) => (
                      <StageNode key={group.id} {...props} stage={group} />
                    ))}
                  </section>
                )}
              </StageNode>
              {linked && (
                <span
                  className={styles.feedbackLink}
                  role="img"
                  aria-label={
                    stage.name +
                    " sends performance data to sticking point detection and receives retraining recommendations"
                  }
                />
              )}
            </div>
          ))}
          {detector && (
            <div className={styles.detection}>
              <StageNode {...props} stage={detector} />
            </div>
          )}
        </div>
      </div>
      {complete && children && (
        <div className={styles.returnPath}>
          <a href="#training-loop">
            Back to components <ArrowUp size={14} />
          </a>
        </div>
      )}
    </section>
  );
}

function MemoryPlanning({
  groups,
  ...props
}: MapProps & {
  groups: ((typeof memoryPhases)[number] & { stages: Stage[] })[];
}) {
  return (
    <section
      id="memory-planning"
      aria-labelledby="memory-heading"
      className={`${styles.trackPanel} ${styles.memory}`}
      data-tone="purple"
    >
      <h2 id="memory-heading">
        <MapIcon size={19} />
        {memoryTitle}
      </h2>
      {groups.map(({ phase, title, stages }) => (
        <section
          key={phase}
          className={styles.memoryPhase}
          aria-labelledby={`memory-phase-${phase}`}
        >
          <header>
            <h3 id={`memory-phase-${phase}`}>
              <span>Phase {phase}</span>
              {title}
            </h3>
          </header>
          <div className={styles.nodes}>
            {stages.map((stage) => (
              <StageNode key={stage.id} stage={stage} {...props} />
            ))}
          </div>
        </section>
      ))}
    </section>
  );
}

export function ArchitectureMap(props: MapProps) {
  const [filter, setFilter] = useState<Filter>("All");
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const filtered = filter !== "All" || !!query;
  const showSimulate =
    filter !== "Planned" &&
    "simulate survival complete minecraft trained random agents".includes(
      query,
    );
  function matches(stage: Stage, title: string) {
    if (filter !== "All" && available(stage) !== (filter === "Available"))
      return false;
    return [
      title,
      "Phase " + stage.code,
      stage.name,
      names[stage.id],
      ...networkIds
        .filter((id) => networkPhase(id) === stage.id)
        .map((id) => [id, ...phase3Networks[id]].join(" ")),
      stage.id === "phase3d" ? "General PvP fine-tunes foundation" : "",
      isTrainer(stage.id) ? components[stage.id].join(" ") : "",
    ].some((text) => text?.toLowerCase().includes(query));
  }
  const memory = memoryPhases
    .map((group) => ({
      ...group,
      stages: trainingStages.filter(
        (stage) =>
          stage.phase === group.phase &&
          matches(stage, `${memoryTitle} ${group.title}`),
      ),
    }))
    .filter((group) => group.stages.length > 0);
  const training = trainingStages.filter(
    (stage) =>
      (loopSteps.has(stage.id) || isCurriculum(stage.id)) &&
      matches(
        stage,
        "Training loop Learning loop " +
          (stage.phase === 9 ? "Curriculum integration " : "") +
          stage.description,
      ),
  );
  // Keep matching lessons inside their parent, even for a lesson-only search.
  if (
    training.some((stage) => stage.phase === 9) &&
    !training.some((stage) => stage.id === "phase9")
  ) {
    training.unshift(trainingStages.find((stage) => stage.id === "phase9")!);
  }
  const visible = flow
    .map((level) =>
      level
        .map((track) => ({
          ...track,
          steps: track.steps
            .map((ids) =>
              trainingStages.filter(
                (stage) =>
                  ids.includes(stage.id) && matches(stage, track.title),
              ),
            )
            .filter((step) => step.length),
        }))
        .filter((track) => track.steps.length),
    )
    .filter((level) => level.length);
  const memoryLevel = visible.find((level) =>
    level.some(({ phase }) => phase === "1" || phase === "2"),
  );
  return (
    <div className={styles.page}>
      <header className={styles.heading}>
        <div>
          <h1>Agent architecture</h1>
          {memory.length > 0 && (
            <a className={styles.memoryJump} href="#memory-planning">
              {memoryTitle} <ArrowDown size={13} />
            </a>
          )}
        </div>
        <Link href="/?view=training" className="secondary">
          Training overview <ArrowUpRight size={15} />
        </Link>
      </header>
      <div className={styles.tools}>
        <div
          className={styles.filters}
          role="group"
          aria-label="Component availability"
        >
          {filters.map((option) => (
            <button
              key={option}
              aria-pressed={option === filter}
              onClick={() => setFilter(option)}
            >
              {option === "Planned" && <CircleDashed size={13} />}
              {option} <span>{counts[option]}</span>
            </button>
          ))}
        </div>
        <div className={styles.search}>
          <Search size={16} />
          <input
            aria-label="Search components"
            placeholder="Search components…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button aria-label="Clear search" onClick={() => setSearch("")}>
              <X size={15} />
            </button>
          )}
        </div>
      </div>
      {!visible.length &&
      !memory.length &&
      !training.length &&
      !showSimulate ? (
        <p className={styles.empty}>
          No matching components.{" "}
          <button
            onClick={() => {
              setFilter("All");
              setSearch("");
            }}
          >
            Reset filters
          </button>
        </p>
      ) : (
        <TrainingLoop stages={training} {...props}>
          {(!!visible.length || !!memory.length) && (
            <div className={styles.flow} data-filtered={filtered}>
              {visible.length > 0 && (
                <div className={styles.levels}>
                  {visible.map((level, index) => (
                    <div
                      key={level[0].phase}
                      className={styles.level}
                      data-parallel={
                        level.length > 1 ||
                        (level === memoryLevel && memory.length > 0)
                      }
                    >
                      {index > 0 && !filtered && (
                        <Connection
                          from={visible[index - 1].length}
                          to={level.length}
                        />
                      )}
                      {level.map(
                        ({ title, phase, icon: Icon, steps, tone }) => (
                          <section
                            key={phase}
                            className={styles.trackPanel}
                            data-tone={tone}
                            data-phase={phase}
                            aria-label={title}
                          >
                            {phase !== "0" && (
                              <h2>
                                <Icon size={19} />
                                {title}
                                <span>Phase {phase}</span>
                              </h2>
                            )}
                            {steps.map((step, i) => (
                              <div key={step[0].id} className={styles.step}>
                                {i > 0 && !filtered && (
                                  <Connection
                                    from={steps[i - 1].length}
                                    to={step.length}
                                  />
                                )}
                                <div className={styles.nodes}>
                                  {step.map((stage) => (
                                    <StageNode
                                      key={stage.id}
                                      stage={stage}
                                      {...props}
                                    />
                                  ))}
                                </div>
                              </div>
                            ))}
                          </section>
                        ),
                      )}
                      {level === memoryLevel && memory.length > 0 && (
                        <MemoryPlanning groups={memory} {...props} />
                      )}
                    </div>
                  ))}
                </div>
              )}
              {!memoryLevel && memory.length > 0 && (
                <MemoryPlanning groups={memory} {...props} />
              )}
            </div>
          )}
        </TrainingLoop>
      )}
      {showSimulate && (
        <Link className={styles.simulate} href="/?view=training&stage=simulate">
          <MinecraftIcon name="ender_eye" size={25} />
          <strong>Simulate</strong>
          <ArrowUpRight size={17} />
        </Link>
      )}
    </div>
  );
}
