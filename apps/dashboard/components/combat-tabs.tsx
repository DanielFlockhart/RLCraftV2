"use client";

import { Activity, useEffect, useRef, useState, type ReactNode } from "react";

import type { Run } from "@mlcraft/core";
import { CombatArchitectures } from "./combat-architecture";

const tabs = [
  ["full-run", "Full Run"],
  ["performance", "Performance"],
  ["architectures", "Architectures"],
  ["checkpoints", "Checkpoints"],
  ["evaluation", "Evaluation"],
  ["settings", "Settings"],
] as const;

type TrainingTab = (typeof tabs)[number][0];

export function TrainingTabs({
  label = "Combat",
  runs,
  online,
  currentRunId,
  panels,
}: {
  label?: string;
  runs: Run[];
  online: boolean;
  currentRunId?: string;
  panels: Record<Exclude<TrainingTab, "architectures">, ReactNode>;
}) {
  const [active, setActive] = useState<TrainingTab>("full-run");
  const section = useRef<HTMLElement>(null);

  useEffect(() => {
    function readHash() {
      const match = tabs.find(([id]) => window.location.hash === `#${id}`);
      setActive(match?.[0] ?? "full-run");
    }
    readHash();
    window.addEventListener("hashchange", readHash);
    return () => window.removeEventListener("hashchange", readHash);
  }, []);

  function select(id: TrainingTab) {
    const container = section.current;
    if (container && container.getBoundingClientRect().top < 0) {
      container.scrollIntoView({ block: "start" });
    }
    setActive(id);
    const url = new URL(window.location.href);
    url.hash = id === "full-run" ? "" : id;
    window.history.replaceState(null, "", url);
  }

  return (
    <section className="combat-training" ref={section}>
      <div
        className="combat-tabs"
        role="tablist"
        aria-label={label + " training"}
      >
        {tabs.map(([id, label], index) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`combat-tab-${id}`}
            aria-controls={`combat-panel-${id}`}
            aria-selected={active === id}
            tabIndex={active === id ? 0 : -1}
            onClick={() => select(id)}
            onKeyDown={(event) => {
              let next;
              switch (event.key) {
                case "ArrowRight":
                  next = (index + 1) % tabs.length;
                  break;
                case "ArrowLeft":
                  next = (index + tabs.length - 1) % tabs.length;
                  break;
                case "Home":
                  next = 0;
                  break;
                case "End":
                  next = tabs.length - 1;
                  break;
                default:
                  return;
              }
              event.preventDefault();
              const [target] = tabs[next];
              select(target);
              document.getElementById(`combat-tab-${target}`)?.focus();
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {tabs.map(([id]) => (
        <div
          key={id}
          role="tabpanel"
          id={`combat-panel-${id}`}
          aria-labelledby={`combat-tab-${id}`}
          hidden={active !== id}
          tabIndex={0}
        >
          <Activity mode={active === id ? "visible" : "hidden"}>
            <div className="motor-training">
              {id === "architectures" ? (
                <CombatArchitectures
                  runs={runs}
                  online={online}
                  currentRunId={currentRunId}
                />
              ) : (
                panels[id]
              )}
            </div>
          </Activity>
        </div>
      ))}
    </section>
  );
}
