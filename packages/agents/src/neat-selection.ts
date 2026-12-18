import type { Genome } from "./neat-learning.js";
import type { RunSpec } from "@mlcraft/core";
import { neatActions } from "../../core/src/neat-actions.js";
import {
  playerOperations,
  playerStage,
} from "../../core/src/player-lessons.js";

export type ScoredTrial = {
  exercise: number;
  current: boolean;
  won: boolean;
  reward: number;
};

// Only paths to a phase's decoder can change an action. Keep the full innovation
// registry and connection order for crossover, restoration and recurrent state.
export function phaseOutputs(spec: RunSpec, inputs: number) {
  const id = spec.skill?.network;
  const stage = id && playerStage(id);
  const ops: readonly string[] = stage ? playerOperations[stage] : [];
  return neatActions.flatMap((name, i) => {
    const read =
      spec.stage === "pvp"
        ? i < 16
        : i < 9 ||
          ops.includes(name) ||
          ((id === "3G.1" || id === "3C.1") && name.startsWith("slot_")) ||
          (id === "3C.1" && (name === "dig" || name === "cancel_dig"));
    return read ? [inputs + 1 + i] : [];
  });
}

export function actionPaths(g: Genome, outputs: readonly number[]) {
  const incoming = new Map<number, Genome["connections"]>();
  for (const e of g.connections)
    if (e.enabled) {
      const list = incoming.get(e.to);
      if (list) list.push(e);
      else incoming.set(e.to, [e]);
    }
  const nodes = new Set(outputs);
  const edges = new Set<number>();
  for (const id of nodes)
    for (const e of incoming.get(id) ?? []) {
      nodes.add(e.from);
      edges.add(e.innovation);
    }
  return edges;
}

export function actionIdentity(g: Genome, outputs: readonly number[]) {
  const paths = actionPaths(g, outputs);
  return g.connections
    .filter((e) => paths.has(e.innovation))
    .map((e) => [e.from, e.to, +!!e.recurrent, e.weight].join(":"))
    .join(",");
}

// Split the weight budget between focused edits and unrestricted exploration.
// Do not concentrate all sixteen changes onto a tiny policy.
export function editRates(total: number, reachable: number, base: number) {
  if (!reachable) return { active: base, other: base };
  const budget = Math.min(
    total * base,
    Math.max(4, Math.min(12, reachable / 64)),
  );
  const other = (0.25 * budget) / total;
  return { active: Math.min(1, other + (0.75 * budget) / reachable), other };
}

// Rank on like-for-like exercises. Reward units differ across lessons.
// Within a trial a verified win always outranks any unsuccessful progress.
export function rehearsalOrder(
  pop: Genome[],
  scores: Map<number, ScoredTrial[]>,
) {
  const rows = pop.map((_, i) => scores.get(i) ?? []);
  if (!rows.length || rows.some((r) => r.length !== 2 || !r[0] || !r[1])) return;
  const current = rows[0].findIndex((t) => t.current);
  if (
    current < 0 ||
    rows[0][1 - current].current ||
    rows.some((r) =>
      r.some(
        (t, j) =>
          t.exercise !== rows[0][j].exercise ||
          t.current !== rows[0][j].current,
      ),
    )
  )
    return;
  const ranks = [0, 1].map((j) => {
    const compare = (a: number, b: number) =>
      Number(rows[b][j].won) - Number(rows[a][j].won) ||
      rows[b][j].reward - rows[a][j].reward;
    const sorted = pop.map((_, i) => i).sort(compare);
    const rank: number[] = [];
    sorted.forEach(
      (idx, pos) =>
        (rank[idx] =
          pos && !compare(idx, sorted[pos - 1]) ? rank[sorted[pos - 1]] : pos),
    );
    return rank;
  });
  const worst = (i: number) => Math.max(ranks[0][i], ranks[1][i]);
  const ids = pop.map((_, i) => i);
  const joint = [...ids].sort(
    (a, b) =>
      pop[b].wins - pop[a].wins ||
      worst(a) - worst(b) ||
      ranks[current][a] - ranks[current][b],
  );
  const active = ids.sort(
    (a, b) => ranks[current][a] - ranks[current][b] || worst(a) - worst(b),
  );
  return {
    joint: joint.map((i) => pop[i]),
    current: active.map((i) => pop[i]),
  };
}
