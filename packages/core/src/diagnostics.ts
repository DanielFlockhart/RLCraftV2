import {
  curriculumVersion,
  type CurriculumRun,
  type EvaluationResult,
} from "./curriculum.ts";
import { networkIds, networkPhase, type NetworkId } from "./phase3.ts";
import { skillCourse } from "./skill-course.ts";
import type { SkillPlan } from "./skill-plan.ts";
import type { Experience } from "./planning.ts";

export type Finding = {
  source: string;
  target: string;
  title: string;
  evidence: string;
  action: string;
  count: number;
};
type Sample = { name: string; source: string; row: EvaluationResult };
const route = (row: EvaluationResult): [string, string, string] => {
  const split = row.timing!.splits;
  const has = (id: string) => row.progress?.some((e) => e.id === id);
  if (split["kill-dragon"] !== undefined)
    return [
      "Exit portal",
      "phase9m",
      "Practise returning through the portal in 9M.4.",
    ];
  if (split["enter-end"] !== undefined)
    return [
      "End combat",
      "phase3d",
      "Check combat timing in 9M.3 and retrain combat if it fails.",
    ];
  if (has("stronghold"))
    return [
      "End entry",
      "phase9l",
      "Rehearse finding the portal room and inserting eyes in 9L.3–4.",
    ];
  if (has("rod"))
    return [
      "Stronghold search",
      "phase9l",
      "Check eye crafting and tracking in 9L.1–2.",
    ];
  if (split["enter-nether"] !== undefined)
    return [
      "Nether supplies",
      "phase9k",
      "Check fortress navigation in 9K.3 and inspect blaze encounters.",
    ];
  if (has("iron"))
    return [
      "Nether entry",
      "phase9j",
      "Rehearse completing and lighting a portal in 9J.4.",
    ];
  if (has("stone"))
    return [
      "Iron equipment",
      "phase9j",
      "Review iron mining, smelting and equipping in 9J.2.",
    ];
  return [
    "Early survival",
    "phase4r",
    "Practise materials and crafting in 7B, then repeat a fresh world in Phase 10.",
  ];
};

// Compare like-for-like evidence. A passing retest clears an old lesson alert.
// Single failed trials and service errors cannot establish recurring skill failures.
export function diagnose(
  runs: CurriculumRun[],
  plans: SkillPlan[] = [],
  previews: Experience[][] = [],
) {
  const found: Finding[] = [];
  const groups = new Map<string, Sample[]>();
  for (const r of [...runs].sort((a, b) => b.created - a.created)) {
    if (r.version !== curriculumVersion) continue;
    for (const row of [...r.results].reverse()) {
      const agent = r.compositions.find((a) => a.id === row.composition);
      if (!agent || !row.trials || (r.fullGame && !row.timing)) continue;
      const key = [agent.id, r.mode, r.difficulty, row.lesson].join("/");
      const rows = groups.get(key) ?? [];
      if (rows.length < (r.fullGame ? 10 : 5))
        rows.push({ name: agent.name, source: r.id, row });
      groups.set(key, rows);
    }
  }
  for (const samples of groups.values()) {
    const { row, name, source } = samples[0];
    const add = (
      title: string,
      target: string,
      evidence: string,
      action: string,
      count: number,
    ) =>
      found.push({
        title: name + " · " + title,
        source,
        target,
        evidence,
        action,
        count,
      });
    if (row.timing) {
      const losses = new Map<
        string,
        { n: number; target: string; action: string }
      >();
      const segments: number[][] = [[], [], [], []];
      const worlds = new Set<string>();
      for (const { row: r } of samples) {
        const a = r.timing!;
        if (worlds.has(a.generation)) continue;
        worlds.add(a.generation);
        const s = a.splits;
        if (s.credits === undefined) {
          const [title, target, action] = route(r);
          losses.set(title, {
            n: (losses.get(title)?.n ?? 0) + 1,
            target,
            action,
          });
        } else {
          const times = [
            0,
            s["enter-nether"],
            s["enter-end"],
            s["kill-dragon"],
            s.credits,
          ];
          for (let i = 0; i < 4; i++) {
            const start = times[i],
              end = times[i + 1];
            if (start !== undefined && end !== undefined && end >= start)
              segments[i].push(end - start);
          }
        }
      }
      for (const [title, { n, target, action }] of losses)
        if (n >= 2)
          add(
            title,
            target,
            n +
              " of " +
              worlds.size +
              " recent worlds stopped before the next verified milestone.",
            action,
            n,
          );
      for (const [i, times] of segments.entries()) {
        if (times.length < 4) continue;
        const previous = times.slice(1).sort((a, b) => a - b);
        const median =
          (previous[Math.floor((previous.length - 1) / 2)] +
            previous[Math.floor(previous.length / 2)]) /
          2;
        if (times[0] > median * 1.25 && times[0] - median >= 10000)
          add(
            ["Nether entry", "Nether to End", "Dragon fight", "Exit portal"][
              i
            ] + " slowdown",
            "phase12",
            Math.round(times[0] / 1000) +
              "s versus a median of " +
              Math.round(median / 1000) +
              "s over " +
              previous.length +
              " earlier finishes.",
            "Review the delayed split and repeat on fresh seeds before changing the selector.",
            1,
          );
      }
      continue;
    }
    if (row.passed) continue;
    const pass = samples.findIndex((s) => s.row.passed);
    const recent = pass < 0 ? samples : samples.slice(0, pass);
    const total = recent.reduce((n, s) => n + s.row.trials, 0);
    const label = row.lesson;
    const a = row.arbitration;
    if (
      a &&
      (a.precedence < 95 || a.resumption < 90 || a.duplicates || a.p95 > 2)
    )
      add(
        label + " interruption handling",
        "phase4r",
        "Precedence " +
          a.precedence.toFixed(1) +
          "%, resumption " +
          a.resumption.toFixed(1) +
          "%, p95 " +
          a.p95 +
          " ticks, " +
          a.duplicates +
          " duplicate actions.",
        "Practise threats and interrupted work in 7B, then compare against rules on held-out trials.",
        row.trials,
      );
    if (row.regression)
      add(
        label + " regression",
        "phase9",
        "Success fell outside the configured tolerance.",
        "Compare the prior and current frozen agents on matched seeds before promoting a checkpoint.",
        row.trials,
      );
    const failures = new Map<string, number>();
    for (const s of recent)
      for (const [cause, count] of Object.entries(s.row.failures))
        failures.set(cause, (failures.get(cause) ?? 0) + count);
    for (const [cause, count] of failures) {
      if (count < 2) continue;
      const skill = networkIds.includes(cause as NetworkId);
      const target = skill
        ? networkPhase(cause as NetworkId)
        : /prerequisite|materials/i.test(cause)
          ? "phase8a"
          : /inventory/i.test(cause)
            ? "phase3g"
            : /interrupt|emergency/i.test(cause)
              ? "phase4r"
              : "phase9";
      add(
        label + " · " + (skill ? "skill execution" : cause),
        target,
        count + " of " + total + " trials ended at " + cause + ".",
        skill
          ? "Test this skill in isolation. Retrain the failing exercise and rerun " +
              label +
              "."
          : target === "phase8a"
            ? "Check the recipe and prerequisite plan, then rerun " +
              label +
              "."
            : "Inspect the failed steps in " +
              label +
              " and retest on held-out seeds.",
        count,
      );
    }
    const deaths = recent.reduce(
      (n, s) => n + Math.round(((100 - s.row.survival) * s.row.trials) / 100),
      0,
    );
    if (deaths >= 2 && row.survival < 90)
      add(
        label + " survival",
        "phase4r",
        deaths + " of " + total + " trials recorded a death.",
        "Replay the hazard response in 7B and check emergency selection before retraining individual skills.",
        deaths,
      );
  }
  const checked = new Set<string>();
  for (const p of plans) {
    if (checked.has(p.id)) continue;
    checked.add(p.id);
    if (
      !p.settings.generalist ||
      !p.history?.length ||
      p.mixed ||
      ["cancelled", "completed"].includes(p.status) ||
      p.champions.some((c) => c.step === p.step)
    )
      continue;
    const course = skillCourse(p.settings);
    const gate = course.gate(p.step, p.threshold, p.settings.examThreshold);
    const reviews = p.history.filter((h) => h.step === p.step).slice(-2);
    const rates = reviews.map((h) =>
      Math.max(
        -1,
        ...h.scores
          .filter(
            (s) =>
              ["screen", "confirmA", "confirmB"].includes(s.panel) &&
              s.trials > 0,
          )
          .map((s) => s.wins / s.trials),
      ),
    );
    if (rates.length !== 2 || !rates.every((x) => x >= 0 && x < gate)) continue;
    found.push({
      source: p.id,
      target: networkPhase(p.settings.network),
      title: course.steps[p.step] ?? "Skill review",
      count: 2,
      evidence:
        "Best panel scores in the last two reviews were " +
        rates.map((x) => Math.round(x * 100) + "%").join(" and ") +
        ". Target " +
        Math.round(gate * 100) +
        "%.",
      action:
        "Repeat the weakest exercise in this lesson, then rerun the frozen review.",
    });
  }
  for (const episode of previews) {
    const failures = new Map<string, number>();
    for (const e of episode
      .filter((e) => e.verified)
      .sort((a, b) => a.at - b.at)) {
      const key = e.skill + " " + e.item;
      failures.set(
        key,
        e.result.status === "SUCCESS" ? 0 : (failures.get(key) ?? 0) + 1,
      );
    }
    for (const [key, count] of failures)
      if (count >= 2)
        found.push({
          title: key,
          target: "phase8e",
          source: episode[0].source,
          count,
          evidence:
            count + " verified preview failures since the last success.",
          action:
            "Inspect the target and replan with a different source before resuming execution.",
        });
  }
  return found.sort((a, b) => b.count - a.count);
}
