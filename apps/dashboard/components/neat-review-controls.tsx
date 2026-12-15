"use client";
import { useState } from "react";
import type { RetentionRow } from "../lib/retention";
import type { SkillTrialTiming } from "@mlcraft/core";
import styles from "./neat-review-controls.module.css";

const change = (n?: number) =>
  n == null ? "—" : (n > 0 ? "+" : "") + (100 * n).toFixed(1) + " pp";

export function RetentionPanel({
  rows,
  tolerance,
  legacy = false,
}: {
  rows: RetentionRow[];
  tolerance: number;
  legacy?: boolean;
}) {
  if (!rows.length) return null;
  const practice = rows.filter((r) => r.practice).length;
  const tested = rows.filter((r) => r.delta !== undefined).length;
  const sorted = [...rows].sort(
    (a, b) =>
      Number(!!b.practice) - Number(!!a.practice) ||
      Number(!!b.pending) - Number(!!a.pending) ||
      (b.round ?? 0) - (a.round ?? 0),
  );
  return (
    <details className={styles.review} open>
      <summary>
        Skill retention · {tested} of {rows.length} checked · {practice} queued
        for practice
      </summary>
      <p>
        {legacy
          ? "Showing saved comparisons. Repeat checks and practice scheduling become available when the updated controller starts."
          : "Two drops of more than " +
            Number((tolerance * 100).toFixed(2)) +
            " percentage points on separate sets of layouts trigger extra practice."}
      </p>
      <div className={styles.scroll}>
        <table>
          <thead>
            <tr>
              <th>Skill</th>
              <th>Review</th>
              <th>Change</th>
              <th>Repeat</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((row) => (
              <tr key={row.key}>
                <th scope="row">
                  {row.reference ? (
                    <a
                      title="Open reference run"
                      href={"/?view=training&run=" + row.reference}
                    >
                      {row.label}
                    </a>
                  ) : (
                    row.label
                  )}
                </th>
                <td>{row.round ?? "—"}</td>
                <td>{change(row.delta)}</td>
                <td>{change(row.repeat)}</td>
                <td className={row.practice ? styles.weak : undefined}>
                  {row.pending
                    ? "Checking"
                    : row.practice
                      ? "Practice queued"
                      : row.delta === undefined
                        ? "Awaiting check"
                        : (row.repeat ?? row.delta) + 1e-9 < -tolerance
                          ? "Below tolerance"
                          : "Retained"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function BatchControl({
  current,
  pending,
  limit,
  disabled,
  apply,
  even,
}: {
  current: number;
  pending?: number;
  limit: number;
  disabled: boolean;
  apply: (agents: number) => void;
  even?: number;
}) {
  const [value, setValue] = useState<number>();
  const count = value ?? pending ?? current;
  const valid =
    Number.isInteger(count) &&
    count >= 1 &&
    count <= limit &&
    (!even || (count % 2 === 0 && even % count === 0));
  return (
    <div className={styles.batch}>
      <label>
        Agents per batch
        <input
          type="number"
          value={count || ""}
          min={1}
          max={limit}
          step={even ? 2 : 1}
          onChange={(e) => setValue(Number(e.currentTarget.value))}
        />
      </label>
      <button
        className="secondary"
        disabled={disabled || !valid || count === (pending ?? current)}
        onClick={() => {
          apply(count);
          setValue(undefined);
        }}
      >
        Schedule change
      </button>
      {pending !== undefined && (
        <button
          disabled={disabled}
          className="secondary"
          onClick={() => {
            apply(current);
            setValue(undefined);
          }}
        >
          Cancel change
        </button>
      )}
      <p role="status">
        {!valid
          ? "Use 1 to " +
            limit +
            " agents" +
            (even ? " in an even batch that divides " + even : "") +
            "."
          : pending !== undefined
            ? current +
              " active. " +
              pending +
              " scheduled for the next complete training block."
            : "The population stays intact. Changes wait for the current block and any review to finish."}
      </p>
    </div>
  );
}

export function SkillTimingPanel({
  timing,
  episode,
}: {
  timing: SkillTrialTiming;
  episode: number;
}) {
  const metrics = [
    ["Observation", timing.observationMs],
    ["Policy inference", timing.inferenceMs],
    ["Action application", timing.actionApplyMs],
    ["Dispatch spread", timing.dispatchSpreadMs],
    ["Decision and wait", timing.stepMs],
  ] as const;
  return (
    <details className={styles.review} open>
      <summary>Timing · batch {episode.toLocaleString()}</summary>
      <p>
        {timing.simulationTicks === undefined
          ? "Server ticks unavailable"
          : timing.simulationTicks + " server ticks"}{" "}
        · {(timing.setupMs / 1000).toFixed(2)} s setup ·{" "}
        {(timing.elapsedMs / 1000).toFixed(2)} s running ·{" "}
        {timing.decisions.toLocaleString()} decisions · {timing.lateSteps} late
        wake-ups
      </p>
      <dl className="combat-architecture-stats">
        {metrics.map(
          ([name, values]) =>
            values && (
              <div key={name}>
                <dt>{name}</dt>
                <dd>
                  {values.p50.toFixed(1)} ms{" "}
                  <small>p95 {values.p95.toFixed(1)} ms</small>
                </dd>
              </div>
            ),
        )}
      </dl>
      <p>
        Median and 95th percentile in wall-clock time. A late wake-up exceeds
        the requested wait by at least 50 ms.
      </p>
    </details>
  );
}
