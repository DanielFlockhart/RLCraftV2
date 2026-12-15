"use client";
import { useState } from "react";
import Link from "next/link";
import { Play } from "lucide-react";
import { SelectorFlow, SelectorPreview } from "./skill-selector";
import { useSelectorTraining } from "./use-selector-training";
import { curriculumCode } from "../lib/training-stages";
import s from "./curriculum.module.css";

const arena = "/?view=training&stage=phase4r";
const short = (id: string) => id.slice(0, 8);
const pct = (v: number) => v.toFixed(1) + "%";

export function SelectorPretraining({ online }: { online: boolean }) {
  const {
    models: selectors,
    jobs,
    supported: supportsSelector,
    busy,
    act,
    error,
    warn,
  } = useSelectorTraining(online, "7A");
  const [practice, setPractice] = useState<string[]>([]);
  const practiceJobs = jobs.filter(
    (j) =>
      j.mode === "Practice" && !j.fineTuneSelector && j.status === "completed",
  );

  return (
    <div className={s.workspace}>
      {error && (
        <div className={s.problem} role="alert">
          {error} <button onClick={() => warn("")}>Dismiss</button>
        </div>
      )}
      <section className={s.banner}>
        <div className={s.line}>
          <h3>Neural skill selector</h3>
          <span className={s.pill}>Phase 7A</span>
        </div>
        <p>
          The same goal can require different skills. To get wood, the agent
          might mine a tree, pick up a dropped log or retrieve one from a
          remembered cache. A threat can interrupt any of those choices.
        </p>
        <SelectorFlow />
        <div className={s.form} aria-label="Scenario coverage">
          <div>
            <small>State and perception</small>
            <p>
              Health, hunger, air, inventory, visible entities, distances and a
              5 × 5 × 5 map.
            </p>
          </div>
          <div>
            <small>Goals</small>
            <p>
              Current objective, competing priorities and the full progression
              goal vocabulary.
            </p>
          </div>
          <div>
            <small>Memory and proposed steps</small>
            <p>
              Landmarks, recall, eight recent observations, proposed steps and
              predicted risk, success and duration.
            </p>
          </div>
        </div>
        <p>
          Next, <Link href={arena}>7B · Reinforcement learning</Link> uses real
          Minecraft outcomes to refine a copy of this selector. Phase 10 updates
          it again during end-to-end training.
        </p>
        <div className={s.line}>
          <button
            className={s.primary}
            disabled={
              busy ||
              !online ||
              selectors.some((m) => m.status === "running") ||
              !supportsSelector
            }
            onClick={() =>
              act("/models", { kind: "skill-selector", runs: practice })
            }
          >
            <Play size={14} /> Train classifier
          </button>
          <small>
            24 epochs · CPU ·{" "}
            {practice.length
              ? practice.length + " practice runs + synthetic lessons"
              : "Synthetic lessons only"}
          </small>
        </div>
        {supportsSelector === false && online && (
          <p role="status">
            The running controller needs a restart to train or attach a new
            classifier. Saved model previews are available now.
          </p>
        )}
        <details>
          <summary>Include saved practice data</summary>
          <p>
            Only successful practice episodes with recorded context are
            eligible. Evaluation and comparison runs are excluded. Missing
            encoder features remain masked. To include learned perception and
            memory vectors, select recordings made with those encoders attached.
          </p>
          {!practiceJobs.length && (
            <p>
              No completed practice datasets yet. You can pre-train with the
              generated lessons alone.
            </p>
          )}
          {practiceJobs.map((j) => (
            <label key={j.id} className={s.line}>
              <input
                type="checkbox"
                checked={practice.includes(j.id)}
                onChange={(e) =>
                  setPractice(
                    e.target.checked
                      ? [...practice, j.id]
                      : practice.filter((k) => k !== j.id),
                  )
                }
              />
              {curriculumCode(j.queue[0])} · {j.compositions[0].name} ·{" "}
              {j.trials} trials · {short(j.id)} ·{" "}
              {["goal", "perception", "memory"]
                .filter((k) => j.compositions[0].sources[k])
                .join(" + ") || "No attached encoders"}
            </label>
          ))}
        </details>
      </section>
      {selectors
        .filter((m) => m.kind === "skill-selector" && m.method !== "reinforce")
        .map((m) => (
          <section className={s.card} key={m.id}>
            <div className={s.line}>
              <h3>Classifier {short(m.id)}</h3>
              <span className={s.pill}>{m.status}</span>
              {m.status === "running" && (
                <button onClick={() => act("/models/" + m.id + "/cancel")}>
                  Cancel
                </button>
              )}
              {m.status === "completed" && (
                <Link href={arena + "&selector=" + m.id}>
                  Use in a new 7B agent
                </Link>
              )}
            </div>
            {m.error && <p role="alert">{m.error}</p>}
            {m.status === "completed" && (
              <>
                <div className={s.stats}>
                  <div>
                    <small>Training decisions</small>
                    <strong>{m.samples?.toLocaleString()}</strong>
                  </div>
                  <div>
                    <small>From practice</small>
                    <strong>{m.practiceRows}</strong>
                  </div>
                  <div>
                    <small>Synthetic validation</small>
                    <strong>{pct((m.accuracy ?? 0) * 100)}</strong>
                  </div>
                  <div>
                    <small>Held-out examples</small>
                    <strong>{m.validation}</strong>
                  </div>
                </div>
                <p>
                  Validation measures skill choices in generated scenarios. Test
                  the model in Minecraft to measure task completion and
                  survival.
                </p>
                {m.inputs && m.contextAccuracy ? (
                  <details>
                    <summary>Input coverage and validation by scenario</summary>
                    <p>
                      Training decisions with each input present. Zero means the
                      model had no examples for that input.
                    </p>
                    <div className={s.form}>
                      {Object.entries(m.inputs).map(([key, count]) => (
                        <div key={key}>
                          <small>{key}</small>
                          <div>
                            {count.toLocaleString()}{" "}
                            {key === "Goal vocabulary"
                              ? "distinct goals"
                              : "decisions"}
                          </div>
                        </div>
                      ))}
                    </div>
                    <p>Held-out accuracy by scenario</p>
                    <div className={s.form}>
                      {Object.entries(m.contextAccuracy).map(([key, rate]) => (
                        <div key={key}>
                          <small>{key}</small>
                          <div>{pct(rate * 100)}</div>
                        </div>
                      ))}
                    </div>
                  </details>
                ) : (
                  <p>
                    This checkpoint predates the expanded curriculum. Train a
                    new classifier to learn from entity distances, remembered
                    locations and planner history.
                  </p>
                )}
                <SelectorPreview model={m} />
              </>
            )}
          </section>
        ))}
    </div>
  );
}
