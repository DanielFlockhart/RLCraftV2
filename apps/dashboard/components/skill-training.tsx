"use client";
import { useTrainingWorkspace } from "./use-training-workspace";
import type { Run, Metric } from "@mlcraft/core";
import {
  generalistIds,
  networkPhase,
  type NetworkId,
} from "../../../packages/core/src/phase3";
import type { SkillPlan } from "../../../packages/core/src/skill-plan";
import { CombatTraining } from "./combat-training";
import { SkillTrack } from "./general-training";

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

type Props = {
  mining?: boolean;
  stage: string;
  name: string;
  runs: Run[];
  metrics: Metric[];
  online: boolean;
  maxAgents: number;
  agents?: { runId: string; username: string; motorControls?: string[] }[];
  act: (path: string, body?: unknown) => Promise<unknown>;
};
export type TrackProps = Props & {
  network: NetworkId;
  records: SavedSkill[];
  plans: SkillPlan[];
  ready: boolean;
  busy: boolean;
  perform: (route: string, body?: unknown) => Promise<void>;
};

export function PlayerTraining(props: Props) {
  return props.stage === "phase3d" ? (
    <CombatTraining {...props} />
  ) : (
    <GeneralTraining key={props.stage} {...props} />
  );
}
function GeneralTraining(props: Props) {
  const { stage, online, act } = props;
  const network = generalistIds.find((id) => networkPhase(id) === stage)!;
  const {
    busy,
    perform,
    ready,
    plans: allPlans,
    records: rows,
  } = useTrainingWorkspace<SkillPlan, SavedSkill[]>(
    online,
    act,
    props.mining ? "mining/phase3/skills" : "phase3/skills",
    "history/" + network,
  );
  const records = (rows ?? []).filter(
    (r) => r.skill.generalist && r.skill.network === network,
  );
  const plans = allPlans.filter((p) => p.settings.generalist);
  const shared = {
    ...props,
    network,
    records,
    plans,
    ready,
    busy,
    perform,
  };
  return <SkillTrack {...shared} />;
}
