export type Hazard = "hunger" | "fire" | "water" | "hostile" | "obstruction";
export type Choice = "escape" | "fight" | "flee" | "eat" | "work" | "wait";
export const choices: Choice[] = [
  "escape",
  "fight",
  "flee",
  "eat",
  "work",
  "wait",
];
export const defaults = {
  criticalHealth: 8,
  hunger: 12,
  air: 12,
  stableTicks: 3,
  commit: 5,
};
export type ArbitrationObservation = {
  health: number;
  food: number;
  air: number;
  burning: boolean;
  threat: boolean;
  bread: boolean;
  progress: number;
  inventory?: Record<string, number>;
  available: Choice[];
  active: Choice;
  goal: string;
  age: number;
  forecast?: number;
};
export type SkillCandidate = {
  skill: Choice;
  operation: string;
  eligible: boolean;
  reason: string;
  features: number[];
  score: number;
  success?: number;
  risk?: number;
  duration?: number;
};
export type ArbitrationDecision = {
  selected: Choice;
  teacher: Choice;
  raw: Choice;
  override: boolean;
  ranking: SkillCandidate[];
  confidence: number;
  reason: string;
};
export type ArbitrationModel = {
  version: 1;
  catalogue: Choice[];
  weights: number[][];
  bias: number[];
  head: number[][];
  offset: number[];
  loss: number[];
  samples: number;
  hashes: Record<string, string>;
  runs: string[];
};
export type TaskContext = {
  goal: string;
  skill: Choice;
  progress: number;
  tick: number;
  target?: { x: number; y: number; z: number };
};
export type ArbitrationTrace = {
  tick: number;
  state: ArbitrationObservation;
  decision: ArbitrationDecision;
  stack: TaskContext[];
  transition: string;
  executed: Choice;
  serverTick?: number;
  encounter?: { alive: number; kills: number; damage: number };
  evidence?: string[];
};
export type ArbitrationMetrics = {
  responseMs?: number;
  events: number;
  correct: number;
  resumed: number;
  interrupts: number;
  switches: number;
  overrides: number;
  latencies: number[];
  calls: number;
  ms: number;
  duplicates: number;
};
export function summarise(ms: ArbitrationMetrics[]) {
  const sum = (
    key: Exclude<keyof ArbitrationMetrics, "latencies" | "responseMs">,
  ) => ms.reduce((n, m) => n + m[key], 0);
  const l = ms.flatMap((m) => m.latencies).sort((a, b) => a - b);
  return {
    maxResponseMs: Math.max(...ms.map((m) => m.responseMs ?? 0)),
    precedence: sum("events") ? (100 * sum("correct")) / sum("events") : 100,
    resumption: sum("interrupts")
      ? (100 * sum("resumed")) / sum("interrupts")
      : 100,
    p95: l[Math.ceil(l.length * 0.95) - 1] ?? 0,
    switches: sum("switches"),
    calls: sum("calls"),
    overrides: sum("overrides"),
    duplicates: sum("duplicates"),
    inferenceMs: sum("ms"),
  };
}
const dot = (a: number[], b: number[]) =>
  a.reduce((n, x, i) => n + x * b[i], 0);
export function decide(
  o: ArbitrationObservation,
  model?: ArbitrationModel | import("./skill-selector.js").SelectorModel,
  r = defaults,
): ArbitrationDecision {
  if(model?.version===2)throw Error("Use classifySkill for 12-network models");
  const environmental = o.air <= r.air || o.burning,
    hungry = o.food <= r.hunger,
    danger = environmental || o.threat;
  const permitted: Record<Choice, boolean> = {
    escape: environmental,
    fight: o.threat && o.health > r.criticalHealth,
    flee: o.threat,
    eat: hungry && o.bread,
    work:
      !!o.goal &&
      (o.goal !== "planks" || !!o.inventory?.oak_log || o.progress === 1),
    wait: true,
  };
  const priority: Choice[] = environmental
    ? ["escape"]
    : o.threat
      ? ["fight", "flee"]
      : hungry
        ? ["eat"]
        : ["work"];
  const eligible = (k: Choice) => permitted[k] && o.available.includes(k);
  const teacher = priority.find(eligible) ?? "wait";
  const ranking = choices
    .map((skill): SkillCandidate => {
      const features = [
        o.health / 20,
        o.food / 20,
        o.air / 20,
        +o.burning,
        +o.threat,
        +o.bread,
        o.progress,
        +(o.active === skill),
        Math.min(1, o.age / 20),
        o.forecast ?? 0.5,
        ...["log", "planks", "walk", "eat", "escape"].map(
          (g) => +(g === o.goal),
        ),
        ...choices.map((k) => +(k === skill)),
      ];
      const row: SkillCandidate = {
        skill,
        operation: skill === "work" ? o.goal : skill,
        features,
        eligible: eligible(skill),
        reason: !o.available.includes(skill)
          ? "Missing capability"
          : !permitted[skill]
            ? "Precondition unmet"
            : "Available",
        score: +(teacher === skill),
      };
      if (model) {
        const hidden = model.weights.map((w, i) =>
          Math.tanh(dot(w, features) + model.bias[i]),
        );
        const [logit, s, risk, duration] = model.head.map(
          (w, i) => dot(w, hidden) + model.offset[i],
        );
        row.success = 1 / (1 + Math.exp(-s));
        row.risk = 1 / (1 + Math.exp(-risk));
        row.duration = Math.max(0, duration);
        row.score = logit + row.success - row.risk - 0.2 * row.duration;
      }
      return row;
    })
    .sort(
      (a, b) => Number(b.eligible) - Number(a.eligible) || b.score - a.score,
    );
  const pool = ranking.filter((c) => c.eligible);
  const raw = pool[0]?.skill ?? "wait";
  const emergency = danger || hungry;
  const override = emergency && !priority.includes(raw);
  const selected = override
    ? teacher
    : !emergency &&
        o.age < r.commit &&
        eligible(o.active) &&
        o.active === "work"
      ? o.active
      : raw;
  return {
    selected,
    teacher,
    raw,
    override,
    ranking,
    confidence:
      1 /
      (pool.reduce((n, c) => n + Math.exp(c.score - pool[0].score), 0) || 1),
    reason: environmental
      ? "Environmental danger"
      : o.threat
        ? "Immediate threat"
        : hungry
          ? "Recover hunger"
          : selected === "wait"
            ? "Reassess"
            : "Advance " + o.goal,
  };
}
export class TaskStack {
  frames: TaskContext[] = [];
  transition(from: TaskContext, to: Choice) {
    if (from.skill === to) return "continue";
    const i = this.frames.findLastIndex((f) => f.skill === to);
    if (i >= 0) {
      this.frames.splice(i);
      return "resume";
    }
    if (to === "wait" && this.frames.length) return "stabilise";
    if (from.skill !== "wait" && to !== "work") {
      if (this.frames.length >= 4) throw Error("Interruption limit exceeded");
      this.frames.push(from);
      return "interrupt";
    }
    if (to === "work") this.frames = [];
    return "start";
  }
}
