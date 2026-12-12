"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type {
  AgentInputFrame,
  GoalMemory,
  AgentState,
  GoalModelJob,
  GoalModelSnapshot,
  GoalPrediction,
} from "@mlcraft/core";
import { PlayerInventory } from "./player-inventory";
import { liveGoalInput, progressionWorldContext } from "../lib/live-goal";
import { GoalWorldInputs } from "./goal-world-inputs";
import progression from "../../../packages/core/src/progression-catalog.json";

const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

export function LiveGoalPrediction({
  agent,
  online,
}: {
  agent: AgentState;
  online: boolean;
}) {
  const [models, setModels] = useState<GoalModelJob[]>([]);
  const [selected, setSelected] = useState("");
  const [frame, setFrame] = useState<
    AgentInputFrame & { goalMemory?: GoalMemory }
  >();
  const [prediction, setPrediction] = useState<GoalPrediction>();
  const [error, setError] = useState("");
  const [slot, setSlot] = useState<number>();
  const [objective, setObjective] = useState("survival_complete");
  const [worldOverrides, setWorldOverrides] = useState<
    Record<string, number | boolean | null>
  >({});
  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const response = await fetch("/api/control/goal-models", {
          signal: controller.signal,
        });
        if (response.ok) {
          const snapshot = (await response.json()) as GoalModelSnapshot;
          setModels(
            snapshot.jobs.filter(
              (job) =>
                job.status === "completed" &&
                job.artifacts.includes("checkpoint.pt"),
            ),
          );
        }
      } catch {}
      if (!controller.signal.aborted) timer = setTimeout(poll, 10000);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [online]);
  useEffect(() => {
    if (
      !online ||
      !["active", "paused", "resetting", "dead"].includes(agent.status)
    ) {
      setFrame(undefined);
      return;
    }
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const response = await fetch(
          `/api/control/runs/${encodeURIComponent(agent.runId)}/agents/${encodeURIComponent(agent.username)}/inputs`,
          { signal: controller.signal },
        );
        if (response.ok) setFrame(await response.json());
        else setFrame(undefined);
      } catch {
        if (!controller.signal.aborted) setFrame(undefined);
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 2000);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [agent.runId, agent.username, agent.status, online]);
  const model = models.find((job) => job.id === selected) ?? models[0];
  const live = useMemo(
    () => (frame ? liveGoalInput(frame, agent) : undefined),
    [frame, agent],
  );
  const fullProgression = model?.modelVersion.startsWith("progression-");
  const worldAware = [
    "progression-1.1.0",
    "progression-1.2.0",
    "progression-1.3.0",
  ].includes(model?.modelVersion ?? "");
  const worldContext = frame ? progressionWorldContext(frame) : {};
  for (const [key, value] of Object.entries(worldOverrides)) {
    if (value === null) delete worldContext[key];
    else worldContext[key] = value;
  }
  const inputJson = live
    ? JSON.stringify(
        fullProgression
          ? {
              objective,
              inventory: live.display,
              storage_inventories: frame?.goalMemory?.storage ?? [],
              context: {
                ...worldContext,
                ...Object.fromEntries(
                  (frame?.goalMemory?.milestones ?? []).map((id) => [
                    "completed:" + id,
                    true,
                  ]),
                ),
                ...Object.fromEntries(
                  (frame?.goalMemory?.sources ?? [])
                    .filter((s) => s.seenAt === frame?.at)
                    .map((s) => ["source:" + s.item, true]),
                ),
                health: live.input.context.health,
                hunger: live.input.context.hunger,
                exploration_allowed: true,
                table_accessible: live.input.context.crafting_table_accessible,
                ...(frame?.goalMemory
                  ? {}
                  : {
                      "source:oak_log": live.input.context.wood_accessible,
                      "source:cobblestone": live.input.context.stone_accessible,
                      "source:raw_iron": live.input.context.iron_accessible,
                    }),
              },
            }
          : live.input,
      )
    : "";
  useEffect(() => {
    setPrediction(undefined);
    setError("");
    if (!model || !inputJson) return;
    const controller = new AbortController();
    async function predict() {
      try {
        const response = await fetch(
          `/api/control/goal-models/${model!.id}/predict`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ example: JSON.parse(inputJson) }),
            signal: controller.signal,
          },
        );
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "Prediction failed");
        if (!controller.signal.aborted) setPrediction(result);
      } catch (cause) {
        if (!controller.signal.aborted) setError((cause as Error).message);
      }
    }
    void predict();
    return () => controller.abort();
  }, [model?.id, inputJson]);
  return (
    <section className="panel agent-goal-panel">
      <div className="agent-goal-heading">
        <div>
          <h2>Live goal prediction</h2>
          <p>
            Phase 1A model ·{" "}
            {fullProgression ? "full progression" : "obtain an iron pickaxe"} ·
            this agent's current inventory
          </p>
        </div>
        {models.length > 1 && (
          <label>
            Model{" "}
            <select
              value={model?.id ?? ""}
              onChange={(event) => setSelected(event.target.value)}
            >
              {models.map((job) => (
                <option key={job.id} value={job.id}>
                  {job.id.slice(0, 8)} ·{" "}
                  {new Date(job.finishedAt ?? job.createdAt).toLocaleString()}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {fullProgression && (
        <label>
          Requested objective{" "}
          <select
            value={objective}
            onChange={(event) => setObjective(event.target.value)}
          >
            <option value="survival_complete">Survival completion</option>
            {progression.steps.map((step) => (
              <option key={step.id} value={step.id}>
                {step.title}
              </option>
            ))}
          </select>
          <p className="world-help">
            {frame?.goalMemory?.storage.length ?? 0} remembered containers ·{" "}
            {frame?.goalMemory?.milestones.length ?? 0} verified milestones.
            Only currently open storage is accessible.
          </p>
        </label>
      )}
      {worldAware && (
        <>
          <GoalWorldInputs
            context={worldContext}
            onChange={(key, value) =>
              setWorldOverrides((previous) => ({
                ...previous,
                ...(key.startsWith("dimension_") && value === true
                  ? {
                      dimension_overworld: false,
                      dimension_nether: false,
                      dimension_end: false,
                    }
                  : {}),
                [key]: value ?? null,
              }))
            }
          />
          {Object.keys(worldOverrides).length > 0 && (
            <button onClick={() => setWorldOverrides({})}>
              Restore observed world state
            </button>
          )}
        </>
      )}
      {!models.length && (
        <p>
          No completed Phase 1A model is available.{" "}
          <Link href="/?view=training&stage=phase1a">Train a goal model</Link>{" "}
          to see predictions.
        </p>
      )}
      {models.length > 0 && !live && (
        <p role="status">
          Waiting for the agent's inventory input. Enable the self.inventory
          channel for this run.
        </p>
      )}
      {live && (
        <div className="goal-prediction-grid">
          <div>
            <PlayerInventory value={live.display} onSelect={setSlot} />
            {slot !== undefined && (
              <p>
                Slot {slot}:{" "}
                {live.display.slots.find((stack) => stack.slot === slot)
                  ?.item ?? "empty"}
              </p>
            )}
            <p className="world-help">
              {live.contextSource}. Only observed nearby resources inform this
              prediction; unobserved resources are treated as unavailable.
            </p>
            {!fullProgression && live.omitted > 0 && (
              <p className="world-help">
                {live.omitted} inventory stack{live.omitted === 1 ? "" : "s"}{" "}
                shown but outside the Phase 1A model's item vocabulary.
              </p>
            )}
            <details>
              <summary>Model input</summary>
              <pre className="dataset-raw-data">
                {JSON.stringify(JSON.parse(inputJson), null, 2)}
              </pre>
            </details>
          </div>
          <div>
            {error && (
              <p className="error-text" role="alert">
                {error}
              </p>
            )}
            {model && !prediction && !error && (
              <p role="status">Predicting from live state…</p>
            )}
            {prediction && (
              <>
                <h3>
                  Prediction:{" "}
                  {prediction.goal ?? prediction.status.toUpperCase()}
                </h3>
                <p>
                  Blocked probability: {percent(prediction.blocked_probability)}
                </p>
                <p className="world-help">
                  {prediction.latency_ms.toFixed(2)} ms inference · ranked goals
                  use the rule-based validity mask.
                </p>
                <table>
                  <thead>
                    <tr>
                      <th>Goal</th>
                      <th>Probability</th>
                    </tr>
                  </thead>
                  <tbody>
                    {prediction.ranked_goals.map((goal) => (
                      <tr key={goal.goal}>
                        <td>{goal.goal}</td>
                        <td>{percent(goal.probability)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!prediction.ranked_goals.length && (
                  <p>No valid progression goal for this observed state.</p>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
