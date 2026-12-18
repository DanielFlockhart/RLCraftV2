"use client";

import { useState } from "react";
import gameRewards from "../../../packages/core/src/game-rewards.json";
import Link from "next/link";
import { Play } from "lucide-react";
import {
  lessons,
  fullGameLesson,
  skillScenarios,
  skillScenarioGroups,
  operations,
} from "../../../packages/core/src/curriculum";
import { stageCode } from "../lib/training-stages";
import {
  generalistIds,
  phaseGeneralist,
} from "../../../packages/core/src/phase3";
import { useSelectorTraining } from "./use-selector-training";
import { SelectorPreview } from "./skill-selector";
import s from "./curriculum.module.css";

const sharedScenarios = skillScenarios.filter(s=>lessons.some(l=>l.id===s.id)).length;
const setup = "/?view=training&stage=phase4r";
const short = (id?: string) => id?.slice(0, 8);

export function SelectorReinforcement({
  online,
  physical,
  onConfigure,
}: {
  online: boolean;
  physical: boolean;
  onConfigure?: () => void;
}) {
  const phase = physical ? "7B" : "10";
  const { supported, models, configs, jobs, busy, error, warn, act } =
    useSelectorTraining(online, phase);
  const [agent, choose] = useState("");
  const [lesson, pick] = useState(physical ? "all" : "");
  const [trials, count] = useState(physical ? 3 : 16);
  const [seed, reseed] = useState(42);
  const candidates = models.filter(
    (m) =>
      m.kind === "skill-selector" &&
      m.status === "completed" &&
      (!physical || m.method !== "reinforce" || m.stage === "7B"),
  );
  const agents = configs.filter(
    (c) =>
      candidates.some((m) => m.id === c.arbitration?.model) &&
      generalistIds.filter((n) => c.sources[n]).length >= 2,
  );
  const config = agents.find((c) => c.id === agent);
  const available = (physical ? skillScenarios : lessons).filter(
    (l) =>
      !l.blocked &&
      (physical || l.steps.length >= 2) &&
      l.networks.every((n) => config?.sources[n]),
  );
  const group = skillScenarioGroups.find((g) => g.name === lesson);
  const selected = available.filter(
    (l) =>
      l.id === lesson ||
      (physical && (lesson === "all" || group?.lessons.includes(l))),
  );
  const fullGame=!physical && lesson===fullGameLesson;
  const active = jobs.some((j) => ["running", "paused"].includes(j.status));
  const training = models.some((m) => m.status === "running");
  const batches = jobs.filter(
    (j) => !j.speedrun && j.fineTuneSelector && (j.mode === "Skill scenarios") === physical,
  );
  const disabled = busy || !online || !supported;

  return (
    <div className={s.workspace}>
      <section className={s.banner}>
        <div className={s.line}>
          <h3>{physical ? "Choose the right skill" : "Combine skills over longer attempts"}</h3>
          <span className={s.pill}>
            {physical ? "7B" : "10"} · Trains the selector
          </span>
        </div>
        <p>
          {physical ? (
            <>
              Start with a <Link href="/?view=training&stage=phase4b">7A selector</Link> or a saved 7B candidate.
              Train on {skillScenarios.length} short scenarios, such as pausing mining to eat and then returning to work.
            </>
          ) : (
            <>
              Choose a saved agent with a{" "}
              <Link href="/?view=training&stage=phase4b">
                pretrained selector
              </Link>{" "}
              or a{" "}
              <Link href="/?view=training&stage=phase4r">7B checkpoint</Link>.
              The selector learns when to switch skills as the agent progresses towards the End.
            </>
          )}{" "}
          Each batch saves a new selector. Specialist skills and input models stay frozen.
        </p>
        <div className={s.stats}>
          <div>
            <small>Completed</small>
            <strong>+1</strong>
          </div>
          <div>
            <small>Survived but failed</small>
            <strong>−0.6</strong>
          </div>
          <div>
            <small>Died</small>
            <strong>−1</strong>
          </div>
          <div>
            <small>Per decision</small>
            <strong>−0.005</strong>
          </div>
        </div>
        <p>
          {physical ? (
            <>{sharedScenarios} of these exercises also appear in <Link href="/?view=training&stage=phase9">Phase 9</Link>.
              Here, rewards train the selector. In Phase 9, held-out trials test the saved agent for qualification.</>
          ) : (
            <>Scenarios use the curriculum world. Full-game attempts use fresh survival worlds on the dedicated simulation server.
              Test a saved candidate in <Link href="/?view=training&stage=phase9">Phase 9</Link>.</>
          )}
        </p>
        {fullGame && (
          <details className={s.course} open>
            <summary>Progress rewards · once per world</summary>
            {Object.entries(gameRewards).map(([id, rule]) => (
              <div key={id}><strong>{rule.label}</strong><span>+{rule.bonus.toFixed(2)}</span></div>
            ))}
            <p>Only verified progress counts. Dying or dropping items does not reset these rewards.</p>
          </details>
        )}
        {!online ? (
          <p role="status">Controller offline</p>
        ) : (
          supported === false && (
            <p role="status">
              Restart the controller to enable Phase {phase} selector training.
            </p>
          )
        )}
      </section>
      {error && (
        <div className={s.problem} role="alert">
          {error} <button onClick={() => warn("")}>Dismiss</button>
        </div>
      )}
      <section className={s.card}>
        <h3>
          {physical ? "Scenario training" : "Progression training"}
        </h3>
        <p>
          Save an agent with a trained selector and at least two specialist skills
          in{" "}
          <Link href={setup + "&configure=1"} onNavigate={onConfigure}>
            Phase 7B Configuration
          </Link>
          . Prepare the curriculum world for arena scenarios only.
        </p>
        <div className={s.form}>
          <label>
            Saved agent
            <select
              value={agent}
              onChange={(e) => {
                choose(e.target.value);
                pick(physical ? "all" : "");
              }}
            >
              <option value="">
                {agents.length ? "Choose an agent" : "No eligible agents"}
              </option>
              {agents.map((c) => (
                <option value={c.id} key={c.id}>
                  {c.name} · {short(c.arbitration?.model)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Scenario
            <select value={lesson} onChange={(e) => {
              if (e.target.value === fullGameLesson) count(1);
              pick(e.target.value);
            }}>
              {physical ? (
                <>
                  <option value="all">
                    All compatible scenarios ({available.length})
                  </option>
                  {skillScenarioGroups.map((group) => {
                    const total = group.lessons.filter((l) =>
                      available.includes(l),
                    ).length;
                    return (
                      <option
                        key={group.name}
                        value={group.name}
                        disabled={!total}
                      >
                        {group.name} ({total})
                      </option>
                    );
                  })}
                </>
              ) : (
                <option value="">
                  {config && !available.length
                    ? "Missing skill checkpoints"
                    : "Choose a scenario"}
                </option>
              )}
              {!physical && <option value={fullGameLesson}>Full game · fresh survival worlds</option>}
              {available.map((l) => (
                <option key={l.id} value={l.id}>
                  {physical ? l.name : l.id + " · " + l.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {fullGame ? "Fresh worlds" : physical ? "Episodes per scenario" : "Episodes"}
            <input
              type="number"
              min={1}
              max={200}
              value={trials}
              onChange={(e) => count(+e.target.value)}
            />
          </label>
          <label>
            Seed
            <input
              type="number"
              min={0}
              max={2147483647}
              value={seed}
              onChange={(e) => reseed(+e.target.value)}
            />
          </label>
        </div>
        {physical && (
          <>
            <div className={s.stats}>
              <div>
                <small>Scenarios in course</small>
                <strong>{skillScenarios.length}</strong>
              </div>
              <div>
                <small>Compatible with agent</small>
                <strong>{available.length}</strong>
              </div>
              <div>
                <small>Selected</small>
                <strong>{selected.length}</strong>
              </div>
              <div>
                <small>Total episodes</small>
                <strong>{selected.length * trials}</strong>
              </div>
            </div>
            <p>
              Choose all compatible scenarios, a group or a single scenario.
              Each scenario uses fresh seeds. The selector learns from
              successful and failed attempts.
            </p>
            {skillScenarioGroups.map((group) => (
              <details key={group.name} className={s.course}>
                <summary>
                  {group.name} · {group.lessons.length}
                </summary>
                {group.lessons.map((l) => {
                  const needed = [
                    ...new Set(
                      l.networks
                        .filter((n) => !config?.sources[n])
                        .map((n) => stageCode(phaseGeneralist(n).slice(0, 2))),
                    ),
                  ];
                  return (
                    <div key={l.id}>
                      <div>
                        <strong>{l.name}</strong>
                        <small>
                          {l.name !== l.objective
                            ? l.objective
                            : l.steps
                                .map((op) => operations[op][2])
                                .join(" → ")}
                          {l.events?.length ? " · " + l.events.join(" + ") : ""}
                        </small>
                      </div>
                      <span>
                        {needed.length
                          ? (config ? "Missing " : "Requires ") +
                            needed.join(", ")
                          : selected.includes(l)
                            ? "Selected"
                            : "Available"}
                      </span>
                    </div>
                  );
                })}
              </details>
            ))}
          </>
        )}
        <div className={s.line}>
          <button
            className={s.primary}
            disabled={
              disabled ||
              active ||
              training ||
              !config ||
              (!fullGame && !selected.length) ||
              !Number.isInteger(trials) ||
              trials < 1 ||
              trials > 200 ||
              !Number.isInteger(seed) ||
              seed < 0 ||
              seed > 2147483647
            }
            onClick={() =>
              act("/runs", {
                composition: agent,
                lesson: fullGame ? fullGameLesson : selected[0].id,
                scenarios: physical ? selected.map((l) => l.id) : undefined,
                mode: physical ? "Skill scenarios" : "End-to-end",
                trials,
                seed,
                agents: 1,
                ticks: fullGame ? 100000 : 300,
                difficulty: 2,
              })
            }
          >
            <Play size={14} />
            Start Phase {phase} training
          </button>
          {active || training ? (
            <small>Another run is active</small>
          ) : (
            <small>{fullGame ? "1 agent · up to 100,000 control steps per world · reserves simulation server" : "1 agent · difficulty 2 · 300 ticks per skill"}</small>
          )}
        </div>
      </section>
      <section className={s.card}>
        <h3>Selector history</h3>
        {!batches.length && (
          <p>
            No reinforcement learning batches yet. The supervised selector is
            unchanged.
          </p>
        )}
        {batches.map((j) => {
          const model = models.find(
            (m) => m.method === "reinforce" && m.runs?.includes(j.id),
          );
          const collected = j.cursor >= j.queue.length;
          return (
            <div key={j.id} className={s.card}>
              <div className={s.line}>
                <h3>
                  {physical
                    ? collected
                      ? j.queue.length + " scenarios"
                      : "Scenario " +
                        (j.cursor + 1) +
                        " / " +
                        j.queue.length +
                        " · " +
                        skillScenarios.find((l) => l.id === j.queue[j.cursor])
                          ?.name
                    : j.queue[0] === "10.survival" ? "Full-game progression" : "Progression scenario · " + j.queue[0]}{" "}
                  · {j.compositions[0].name}
                </h3>
                <span className={s.pill}>
                  {model
                    ? "Selector update " + model.status
                    : collected
                      ? "Update required"
                      : "Episodes · " + j.status}
                </span>
              </div>
              <p>
                Parent {short(j.compositions[0].arbitration?.model)} ·{" "}
                {j.trials * j.agents * j.queue.length} episodes · seed {j.seed}
              </p>
              {j.fullGame && (
                <details className={s.course}>
                  <summary>Fresh worlds completed · {j.results.length} / {j.queue.length}</summary>
                  {j.results.map((r, i) => (
                    <div key={i}>
                      <strong>World {i + 1} · +{r.progress?.reduce((sum,e)=>sum+gameRewards[e.id].bonus,0).toFixed(2) ?? "0.00"}</strong>
                      <span>{r.progress?.map(e=>gameRewards[e.id].label).join(", ") || "No milestones earned"}</span>
                    </div>
                  ))}
                </details>
              )}
              {physical && j.results.length > 0 && (
                <details className={s.course}>
                  <summary>
                    Scenario results · {j.results.length} / {j.queue.length}
                  </summary>
                  {j.results.map((r) => (
                    <div key={r.lesson}>
                      <strong>
                        {skillScenarios.find((l) => l.id === r.lesson)?.name}
                      </strong>
                      <span>
                        {r.success.toFixed(0)}% completed ·{" "}
                        {r.survival.toFixed(0)}% survived
                      </span>
                    </div>
                  ))}
                </details>
              )}
              {(model?.error || (!model && j.reason)) && (
                <p role="alert">{model?.error || j.reason}</p>
              )}
              <div className={s.line}>
                {!collected && ["running", "paused"].includes(j.status) && (
                  <button
                    disabled={disabled}
                    onClick={() => act("/runs/" + j.id + "/cancel")}
                  >
                    Cancel batch
                  </button>
                )}
                {!collected &&
                  ["blocked", "interrupted", "failed"].includes(j.status) && (
                    <button
                      disabled={disabled || active || training}
                      onClick={() => act("/runs/" + j.id + "/retry")}
                    >
                      Retry episodes
                    </button>
                  )}
                {j.status === "paused" && (
                  <button
                    disabled={disabled}
                    onClick={() => act("/runs/" + j.id + "/resume")}
                  >
                    Resume batch
                  </button>
                )}
                {model?.status === "running" && (
                  <button
                    disabled={disabled}
                    onClick={() => act("/models/" + model.id + "/cancel")}
                  >
                    Cancel update
                  </button>
                )}
                {collected &&
                  j.status !== "running" &&
                  model?.status !== "completed" &&
                  model?.status !== "running" && (
                    <button
                      disabled={disabled || active || training}
                      onClick={() =>
                        act("/models", { kind: "selector-rl", runs: [j.id] })
                      }
                    >
                      Retry update
                    </button>
                  )}
              </div>
              {model?.status === "completed" && (
                <>
                  <div className={s.stats}>
                    <div>
                      <small>Candidate</small>
                      <strong>{short(model.id)}</strong>
                    </div>
                    <div>
                      <small>Training decisions</small>
                      <strong>{model.samples}</strong>
                    </div>
                    <div>
                      <small>Mean reward</small>
                      <strong>{model.meanReward?.toFixed(3)}</strong>
                    </div>
                    <div>
                      <small>Training completion</small>
                      <strong>
                        {((model.successRate ?? 0) * 100).toFixed(1)}%
                      </strong>
                    </div>
                  </div>
                  <p>
                    These results describe the parent’s exploratory attempts.{" "}
                    <Link
                      href={setup + "&selector=" + model.id}
                      onNavigate={onConfigure}
                    >
                      Use the candidate in a new agent
                    </Link>{" "}
                    to evaluate it on held-out scenarios.
                  </p>
                  <details>
                    <summary>Preview candidate decisions</summary>
                    <SelectorPreview model={model} />
                  </details>
                </>
              )}
            </div>
          );
        })}
      </section>
    </div>
  );
}
