"use client";
import type { ReactNode } from "react";
import { MAX_COMBAT_POPULATION } from "../../../packages/core/src/combat";
import { motorTrialPlan } from "../../../packages/core/src/motor";
import styles from "./skill-training.module.css";
import cards from "./skill-lesson-cards.module.css";

type Settings = {
  agents: number;
  population: number;
  ticksPerEpisode: number;
  tickMs: number;
  seed: number;
};
export const inRange = (value: number, min: number, max: number) =>
  Number.isInteger(value) && value >= min && value <= max;
function fields(maxAgents: number, combat: boolean) {
  return [
    ["population", "Population", 8, MAX_COMBAT_POPULATION],
    ["agents", "Agents per batch", 1, maxAgents],
    [
      "ticksPerEpisode",
      combat ? "Evaluation decisions per trial" : "Decisions per trial",
      1,
      combat ? 100000 : 2000,
    ],
    [
      "tickMs",
      "Decision interval (ms)",
      combat ? 20 : 50,
      combat ? 5000 : 1000,
    ],
    ["seed", "Seed", 0, 2147483647],
  ] as const;
}
export function validSettings(
  values: Settings,
  maxAgents: number,
  combat = false,
) {
  return (
    values.agents <= values.population &&
    fields(maxAgents, combat).every(([key, , min, max]) =>
      inRange(values[key], min, max),
    )
  );
}
export function TrainingFields({
  values,
  change,
  maxAgents,
  combat = false,
  lockPopulation,
  lockTiming,
  children,
}: {
  values: Settings;
  change: (key: keyof Settings, value: number) => void;
  maxAgents: number;
  combat?: boolean;
  lockPopulation?: boolean;
  lockTiming?: boolean;
  children?: ReactNode;
}) {
  const valid = validSettings(values, maxAgents, combat);
  const trial = valid && motorTrialPlan(1, values.agents, values.population);
  return (
    <>
      <div className="input-limit-grid">
        {fields(maxAgents, combat).map(([key, label, min, max]) => (
          <label key={key}>
            <span>{label}</span>
            <input
              type="number"
              min={min}
              max={key === "agents" ? Math.min(max, values.population) : max}
              value={values[key]}
              disabled={
                key === "tickMs" || key === "ticksPerEpisode"
                  ? lockTiming
                  : lockPopulation
              }
              onChange={(event) => change(key, Number(event.target.value))}
            />
          </label>
        ))}
        {children}
      </div>
      {trial ? (
        <p>
          {trial.batches} batches per scenario · {trial.episodesPerEvolution}{" "}
          trial episodes per generation. Two scenarios count toward selection
          and one is held out.
        </p>
      ) : (
        <p role="alert">
          Check population, batch size, timing and seed before training.
        </p>
      )}
    </>
  );
}
export function EvaluationTrials({
  value,
  max,
  change,
}: {
  value: number;
  max: number;
  change: (n: number) => void;
}) {
  return (
    <label>
      Evaluation trials
      <input
        type="number"
        min={1}
        max={max}
        value={value}
        onChange={(e) => change(+e.target.value)}
      />
    </label>
  );
}
export function PlanControls({
  status,
  disabled,
  canResume = true,
  act,
}: {
  status: string;
  disabled: boolean;
  canResume?: boolean;
  act: (action: "pause" | "resume" | "cancel") => void;
}) {
  const running = status === "running";
  return (
    <div className={styles.actions}>
      <button
        className="secondary"
        type="button"
        disabled={disabled || (!running && !canResume)}
        onClick={() => act(running ? "pause" : "resume")}
      >
        {running ? "Pause" : "Resume"} Full Run
      </button>
      {!canResume && !running && (
        <small>
          Population checkpoint unavailable. This Full Run cannot resume.
        </small>
      )}
      {status !== "failed" && (
        <button
          className="secondary"
          type="button"
          disabled={disabled}
          onClick={() => act("cancel")}
        >
          Cancel Full Run
        </button>
      )}
    </div>
  );
}
export function TrainingCard({
  code,
  title,
  status,
  active,
  selected,
  qualified,
  choose,
  children,
}: {
  code: string;
  title: string;
  status: string;
  active?: boolean;
  selected?: boolean;
  qualified?: boolean;
  choose?: () => void;
  children: ReactNode;
}) {
  const heading = (
    <>
      <span className="stage-number">{code}</span>
      <span>{title}</span>
      <span className={cards.status} data-qualified={qualified}>
        {status}
      </span>
    </>
  );
  return (
    <article
      className={"stage-card combat-full-run-card " + cards.card}
      data-active={active}
      data-selected={selected}
    >
      <h4>
        {choose ? (
          <button type="button" aria-pressed={selected} onClick={choose}>
            {heading}
          </button>
        ) : (
          heading
        )}
      </h4>
      {children}
    </article>
  );
}

export function TrainingPanel({
  title,
  children,
  className = "",
}: {
  title: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={["panel", styles.panel, className].filter(Boolean).join(" ")}
    >
      <h3>{title}</h3>
      {children}
    </section>
  );
}

export function PlanHistory<P extends { id: string; status: string }>({
  plans,
  value,
  select,
  describe,
  disabled,
  fresh,
}: {
  plans: P[];
  value?: string;
  select: (id: string) => void;
  describe: (p: P) => string | undefined;
  disabled?: boolean;
  fresh?: string;
}) {
  return (
    <label className="combat-full-run-selector">
      Full Run history
      <select
        disabled={disabled}
        value={value ?? ""}
        onChange={(e) => select(e.target.value)}
      >
        {fresh && <option value="">{fresh}</option>}
        {plans.map((plan) => (
          <option key={plan.id} value={plan.id}>
            {plan.id.slice(0, 8)} · {plan.status} · {describe(plan)}
          </option>
        ))}
      </select>
    </label>
  );
}
export function PlanProgress({
  label,
  value,
  total,
}: {
  label: string;
  value: number;
  total: number;
}) {
  return (
    <progress
      aria-label={label}
      style={{ width: "100%" }}
      max={total}
      value={Math.min(value, total)}
    />
  );
}
