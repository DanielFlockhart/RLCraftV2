import type { CombatFullRun } from "@mlcraft/core";
import type { SkillPlan } from "../../../packages/core/src/skill-plan";
import { rate } from "../../../packages/core/src/neat-review";

export type RetentionRow = {
  key: string;
  label: string;
  round?: number;
  delta?: number;
  repeat?: number;
  practice?: boolean;
  reference?: string;
  challenger?: string;
  pending?: boolean;
};

// Reconstruct older paired evidence for display only. One historic decline
// is never sufficient to mark an older plan for corrective practice.
export function skillRetention(plan: SkillPlan, steps: readonly string[]) {
  const rows = new Map<number, RetentionRow>();
  for (const c of plan.champions)
    rows.set(c.step, {
      key: String(c.step),
      label: steps[c.step],
      reference: c.runId,
    });
  for (const { scores } of plan.history) {
    scores.forEach((score, i) => {
      const ref = scores[i - 1],
        step = score.testedStep;
      if (
        step === undefined ||
        score.panel !== "regression" ||
        ref?.panel !== "reference" ||
        ref.testedStep !== step ||
        !score.trials ||
        !ref.trials
      )
        return;
      rows.set(step, {
        key: String(step),
        label: steps[step],
        delta: rate(score) - rate(ref),
        reference: ref.runId,
        challenger: score.runId,
      });
    });
  }
  for (const [key, check] of Object.entries(plan.retention ?? {}))
    rows.set(Number(key), { key, label: steps[Number(key)], ...check });
  if (plan.retentionStep !== undefined && plan.phase !== "train") {
    const row = rows.get(plan.retentionStep);
    if (row) row.pending = true;
  }
  return [...rows.values()];
}

export function combatRetention(plan: CombatFullRun) {
  const rows = new Map<string, RetentionRow>();
  for (const stage of plan.stages) {
    if (stage.duel || stage.continuous || !stage.champion) continue;
    const key = stage.session;
    rows.set(key, { key, label: key, reference: stage.champion.runId });
  }
  for (const [key, check] of Object.entries(plan.retention ?? {})) {
    if (!check) continue;
    rows.set(key, {
      ...check,
      key,
      label: key,
      reference: check.reference.runId,
    });
  }
  return [...rows.values()];
}
