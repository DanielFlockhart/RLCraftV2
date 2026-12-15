"use client";

import { useEffect, useState } from "react";
import { ArrowRight, BrainCircuit } from "lucide-react";
import {
  selectorLessons,
  type SelectorJob,
  type SkillPrediction,
} from "../../../packages/core/src/skill-selector";
import { generalistIds, networkPhase } from "../../../packages/core/src/phase3";
import { components } from "../lib/training-progress";
import { stageCode } from "../lib/training-stages";
import styles from "./skill-selector.module.css";

export function SelectorFlow() {
  return (
    <div className={styles.flow} aria-label="Skill classifier architecture">
      <div>
        <small>Decision inputs</small>
        <strong>Goals · player state · inventory</strong>
        <span>Vision, entities &amp; local terrain</span>
        <span>Memory, plans &amp; risk forecasts</span>
      </div>
      <ArrowRight size={17} />
      <div>
        <small>Neural skill selector</small>
        <strong>64 hidden units · ReLU</strong>
        <span>7A · {selectorLessons.length} supervised lessons</span>
        <span>7B · Minecraft reinforcement learning</span>
        <span>10 · End-to-end update</span>
      </div>
      <ArrowRight size={17} />
      <div>
        <small>12 outputs · Softmax</small>
        <div className={styles.codes}>
          {generalistIds.map((id) => (
            <b key={id} title={components[networkPhase(id)][0]}>
              {stageCode(id.slice(0, 2))}
            </b>
          ))}
        </div>
      </div>
    </div>
  );
}

export function SelectorPreview({ model }: { model: SelectorJob }) {
  const [lesson, select] = useState(
    selectorLessons.findIndex((l) => l.name === "Prepare planks"),
  );
  const [step, pick] = useState(0);
  const [group, filter] = useState("All scenarios");
  const [data, setData] = useState<{
    lesson: number;
    scores: SkillPrediction[];
  }>();
  const [error, warn] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    warn("");
    fetch("/api/skill-selector?model=" + model.id + "&lesson=" + lesson, {
      signal: controller.signal,
    })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw Error(result.error);
        if (!controller.signal.aborted) setData({ lesson, scores: result[0] });
      })
      .catch((e) => {
        if (!controller.signal.aborted) warn(e.message);
      });
    return () => controller.abort();
  }, [model.id, lesson]);
  const section = selectorLessons[lesson];
  const result = data?.lesson === lesson ? data.scores[step] : undefined;
  const [situation, target] = section.steps[step];
  return (
    <div className={styles.preview}>
      {model.practiceRows === 0 && (
        <p>
          This model learned from generated observations. Attach trained
          perception and memory encoders during practice to collect their
          features for retraining.
        </p>
      )}
      <div className={styles.tools}>
        <h3>
          <BrainCircuit size={18} /> Test a decision
        </h3>
        <select
          aria-label="Scenario group"
          value={group}
          onChange={(e) => {
            const value = e.target.value;
            filter(value);
            select(
              selectorLessons.findIndex(
                (l) =>
                  value === "All scenarios" ||
                  (l.channel ?? "Integration") === value,
              ),
            );
            pick(0);
          }}
        >
          {[
            "All scenarios",
            ...new Set(selectorLessons.map((l) => l.channel ?? "Integration")),
          ].map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        <select
          aria-label="Integration lesson"
          value={lesson}
          onChange={(e) => {
            select(Number(e.target.value));
            pick(0);
          }}
        >
          {selectorLessons.map(
            (l, i) =>
              (group === "All scenarios" ||
                (l.channel ?? "Integration") === group) && (
                <option key={i} value={i}>
                  {l.name}
                </option>
              ),
          )}
        </select>
        <select
          aria-label="Decision step"
          value={step}
          onChange={(e) => pick(Number(e.target.value))}
        >
          {section.steps.map(([s], i) => (
            <option key={i} value={i}>
              Step {i + 1} · {s.objective || "Goal probabilities"}
            </option>
          ))}
        </select>
      </div>
      <p>
        Saved model · synthetic observation ·{" "}
        {Object.entries(situation)
          .filter(([, v]) => v !== "")
          .map(([key, value]) => {
            if (key === "localMap")
              return situation.localMap?.[36] === 0
                ? "Gap around player"
                : "Solid ground";
            if (key === "recentPlans")
              return situation.recentPlans?.at(-1)?.[5]
                ? "Repeated mining failures"
                : "No recent failures";
            if (key === "proposed") return situation.proposed?.join(" → ");
            if (value && typeof value === "object")
              return (
                key +
                " · " +
                (Object.entries(value)
                  .map(
                    ([name, n]) =>
                      name +
                      " " +
                      n +
                      (key === "seen" || key === "remembered" ? " blocks" : ""),
                  )
                  .join(", ") || "empty")
              );
            return key + " " + String(value);
          })
          .join(" · ")}
      </p>
      {error ? (
        <p role="status">{error}</p>
      ) : !result ? (
        <p>Loading model scores…</p>
      ) : (
        <>
          <div className={styles.scores}>
            {result.ranking.map(({ network, probability }, i) => (
              <div key={network} data-winner={!i}>
                <span>
                  {stageCode(network.slice(0, 2))} ·{" "}
                  {components[networkPhase(network)][0]}
                </span>
                <strong>{(probability * 100).toFixed(1)}%</strong>
                <progress
                  value={probability}
                  max={1}
                  aria-label={components[networkPhase(network)][0]}
                />
              </div>
            ))}
          </div>
          <p>
            Selected <strong>{stageCode(result.selected!.slice(0, 2))}</strong>{" "}
            · Expected {stageCode(target.slice(0, 2))} · All networks available
            for this preview
          </p>
        </>
      )}
    </div>
  );
}
