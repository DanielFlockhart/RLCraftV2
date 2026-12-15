"use client";
import { SkillTimingPanel } from "./neat-review-controls";
import { useState, useEffect } from "react";
import type { Run, Metric } from "@mlcraft/core";
import { travelCode } from "../../../packages/core/src/travel-lessons";
import { motorCode } from "../../../packages/core/src/motor-lessons";
import {
  skillCourse,
  newCourse,
  anchor,
} from "../../../packages/core/src/skill-course";
import { performanceRuns, lessonTotals } from "../lib/skill-lesson-stats";
import { NeatStageFitnessChart } from "./neat-stage-fitness";
import { useLessonHistory } from "./use-lesson-history";
import { active } from "../lib/training-progress";
import { NeatTrainingCharts, neatChartSeries } from "./neat-training-charts";
async function read<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch("/api/control/" + url, {
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw Error("Unavailable");
  return response.json();
}
export function Performance({
  run,
  runs,
  online,
}: {
  run?: Run;
  runs: Run[];
  online: boolean;
}) {
  const segments = performanceRuns(runs, run);
  const cache = useLessonHistory(segments, online, true);
  const { points } = lessonTotals(
    segments.flatMap((r) => cache[r.id]?.data ?? []),
  );
  const fitness = segments.length > 0 && (
    <>
      <NeatStageFitnessChart
        label="Average fitness"
        showBestFit
        height={300}
        points={points}
        loading={online && segments.some((r) => !cache[r.id])}
        complete={segments.every((r) => !active(r.status))}
      />
      {run?.spec.component === "evaluation" && (
        <p>
          Average fitness comes from the training population used for this
          frozen evaluation.
        </p>
      )}
      {segments.some((r) => cache[r.id]?.error) && (
        <p role="status">Could not load all fitness history.</p>
      )}
    </>
  );
  const [rows, setRows] = useState<Metric[]>([]);
  useEffect(() => {
    if (!run) return;
    const abort = new AbortController();
    read<{ metrics: Metric[] }>("runs/" + run.id, abort.signal)
      .then((data) => {
        if (!abort.signal.aborted)
          setRows(data.metrics.filter((m) => m.interaction || m.combat));
      })
      .catch(() => {
        if (!abort.signal.aborted) setRows([]);
      });
    return () => abort.abort();
  }, [run?.id, run?.episode, run?.status]);
  if (!rows.length)
    return (
      <>
        {fitness}
        <p>No recorded trials available.</p>
      </>
    );
  const curve = (key: "generationBestFitness" | "species") =>
    neatChartSeries(
      rows.filter(
        (m, i) =>
          m.neat?.generation &&
          m.neat.generation !== rows[i - 1]?.neat?.generation,
      ),
      "Generation",
      (m) => m.neat!.generation,
      (m) => m.neat?.[key],
    );
  const playerRows = new Map<
    string,
    { trials: number; wins: number; seeds: Set<number> }
  >();
  for (const row of rows) {
    const stat = row.interaction?.player;
    if (!stat) continue;
    const label =
      newCourse(anchor(stat.branch)).steps[stat.lesson] +
      " / " +
      stat.partition;
    const bucket = playerRows.get(label) ?? {
      trials: 0,
      wins: 0,
      seeds: new Set<number>(),
    };
    bucket.trials += row.interaction!.trials;
    bucket.wins += row.interaction!.successes;
    bucket.seeds.add(stat.seed);
    playerRows.set(label, bucket);
  }
  const motorRows = new Map<string, Record<string, number>>();
  for (const row of rows) {
    const stats = row.interaction?.motorSkills;
    if (!stats) continue;
    const key =
      motorCode(stats.lesson) +
      (row.interaction!.heldOut ? " held out" : " training");
    const sum = motorRows.get(key) ?? {};
    for (const [k, v] of Object.entries({
      ...stats,
      trials: row.interaction!.trials,
      wins: row.interaction!.successes,
    }))
      sum[k] = (sum[k] ?? 0) + v;
    motorRows.set(key, sum);
  }
  const course = run?.spec.skill && skillCourse(run.spec.skill);
  const totals =
    course?.modules.map((name) => ({ name, wins: 0, trials: 0 })) ?? [];
  if (course)
    for (const { interaction } of rows) {
      if (!interaction?.heldOut) continue;
      const lesson =
        interaction.player?.lesson ??
        interaction.motorSkills?.lesson ??
        interaction.travel?.lesson ??
        Number(interaction.mining?.lesson);
      const module = totals[Math.floor(lesson / course.size)];
      if (module) {
        module.wins += interaction.successes;
        module.trials += interaction.trials;
      }
    }
  const travelRows = new Map<string, Record<string, number>>();
  for (const row of rows) {
    const stat = row.interaction?.travel;
    if (!stat) continue;
    const key =
      travelCode(stat.lesson) +
      (row.interaction!.heldOut ? " held out" : " training");
    const sums = travelRows.get(key) ?? {};
    for (const [name, value] of Object.entries({
      ...stat,
      trials: row.interaction!.trials,
      successes: row.interaction!.successes,
      duration: row.interaction!.meanDurationMs * row.interaction!.trials,
    }))
      sums[name] = (sums[name] ?? 0) + value;
    travelRows.set(key, sums);
  }
  const breakdown = new Map<string, Record<string, number>>();
  for (const row of rows) {
    const stat = row.interaction?.mining;
    if (!stat) continue;
    const key =
      stat.material +
      " / " +
      stat.environment +
      (row.interaction!.heldOut ? " (held out)" : "");
    const sums = breakdown.get(key) ?? {};
    for (const [n, v] of Object.entries(stat))
      if (typeof v === "number") sums[n] = (sums[n] ?? 0) + v;
    breakdown.set(key, sums);
  }
  const timed = rows.findLast((m) => m.interaction?.timing);
  const ratio = (a: number, b: number, k = 1) =>
    b ? ((k * a) / b).toFixed(1) : "-";
  return (
    <>
      {fitness}
      {timed?.interaction?.timing && (
        <SkillTimingPanel
          timing={timed.interaction.timing}
          episode={timed.episode}
        />
      )}
      {playerRows.size > 0 && (
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead>
              <tr>
                <th>Exercise / scenario set</th>
                <th>Seeds</th>
                <th>Wins</th>
                <th>Success</th>
              </tr>
            </thead>
            <tbody>
              {[...playerRows].map(([label, s]) => (
                <tr key={label}>
                  <td>{label}</td>
                  <td>{s.seeds.size}</td>
                  <td>
                    {s.wins} / {s.trials}
                  </td>
                  <td>{ratio(s.wins, s.trials, 100)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <NeatTrainingCharts
        outcome={{
          name: "success",
          description: "Verified successes by trial",
          series: neatChartSeries(
            rows,
            "Trial",
            (m) => m.episode,
            (m) => (m.interaction?.successRate ?? m.combat!.winRate) * 100,
            undefined,
            (m) => m.interaction?.trials ?? m.combat!.trials,
          ),
        }}
        reward={neatChartSeries(
          rows,
          "Trial",
          (m) => m.episode,
          (m) => m.interaction?.meanReward ?? m.reward,
        )}
        fitness={curve("generationBestFitness")}
        species={curve("species")}
      />
      <p>
        {rows.length} batches including{" "}
        {rows.filter((m) => m.interaction?.heldOut ?? m.combat?.heldOut).length}{" "}
        held out. Showing up to 1,000 recent metrics.
      </p>
      {totals.some((t) => t.trials > 0) && (
        <section>
          <h4>Held-out mastery by module</h4>
          {totals.map((t, i) =>
            t.trials > 0 ? (
              <p key={i}>
                {t.name} · {ratio(t.wins, t.trials, 100)}% ({t.wins}/{t.trials})
              </p>
            ) : null,
          )}
        </section>
      )}
      {!!motorRows.size && (
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead>
              <tr>
                {[
                  "Exercise",
                  "Wins",
                  "Stop error (blocks)",
                  "Angle (°)",
                  "Landing error (blocks)",
                  "Response (ticks)",
                  "Displacement / path",
                  "Failures",
                ].map((label) => (
                  <th key={label}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...motorRows].map(([key, s]) => (
                <tr key={key}>
                  <th>{key}</th>
                  <td>
                    {s.wins}/{s.trials}
                  </td>
                  <td>
                    {s.stops ? (s.stoppingError / s.stops).toFixed(2) : "—"}
                  </td>
                  <td>{(s.angularError / s.trials).toFixed(1)}</td>
                  <td>
                    {s.landings
                      ? (s.landingError / s.landings).toFixed(2)
                      : "—"}
                  </td>
                  <td>{(s.reaction / s.trials).toFixed(1)}</td>
                  <td>{((100 * s.efficiency) / s.trials).toFixed(0)}%</td>
                  <td>
                    {Object.entries(s)
                      .filter(([k]) => /^[A-Z_]+$/.test(k))
                      .map(([k, n]) => k + " " + n)
                      .join(", ") || "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!!travelRows.size && (
        <div style={{ overflowX: "auto" }}>
          <table>
            <caption>Movement outcomes by exercise</caption>
            <thead>
              <tr>
                {[
                  "Exercise",
                  "Success %",
                  "Waypoints %",
                  "Mean seconds",
                  "Efficiency %",
                  "Collisions",
                  "Stuck steps",
                  "Recoveries",
                  "Mean recovery steps",
                  "Landings / jumps",
                  "Falls",
                  "Crossings / attempts",
                  "Mean air left",
                  "Mean cells",
                  "Damage",
                  "Deaths",
                  "Failures",
                ].map((label) => (
                  <th key={label}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...travelRows].map(([key, s]) => (
                <tr key={key}>
                  <th>{key}</th>
                  {[
                    ratio(s.successes, s.trials, 100),
                    ratio(s.waypoints, s.targets, 100),
                    ratio(s.duration, s.trials * 1000),
                    ratio(s.efficiency, s.successes, 100),
                    s.collisions,
                    s.stuckTicks,
                    s.recoveries,
                    ratio(s.recoveryTicks, s.recoveries),
                    s.landings + " / " + s.jumps,
                    s.falls,
                    s.waterCrossings + " / " + s.waterTrials,
                    ratio(s.oxygen, s.trials),
                    ratio(s.cells, s.trials),
                    s.damage,
                    s.deaths,
                    Object.entries(s)
                      .filter(([n]) => /^[A-Z_]+$/.test(n))
                      .map(([n, v]) => n + " " + v)
                      .join(", ") || "-",
                  ].map((v, i) => (
                    <td key={i}>{v}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!!breakdown.size && (
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead>
              <tr>
                {[
                  "Material / environment",
                  "Success %",
                  "Acquire ticks",
                  "Aim %",
                  "Correct tool %",
                  "Blocks/min",
                  "Drops/min",
                  "Collected %",
                  "Wrong targets",
                  "Wear",
                  "Damage",
                  "Deaths",
                ].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...breakdown].map(([label, s]) => (
                <tr key={label}>
                  <td>{label}</td>
                  {[
                    ratio(s.successes, s.trials, 100),
                    ratio(s.acquisitionTicks, s.acquired),
                    ratio(s.alignedTicks, s.ticks, 100),
                    ratio(s.correct, s.attempts, 100),
                    ratio(s.blocks, s.duration, 60000),
                    ratio(s.collected, s.duration, 60000),
                    ratio(s.recovered, s.quota, 100),
                    s.wrongBlocks,
                    s.wear,
                    s.damage,
                    s.deaths,
                  ].map((v, i) => (
                    <td key={i}>{v}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
