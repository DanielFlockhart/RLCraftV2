"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowUpRight,
  Drumstick,
  Eye,
  FlaskConical,
  Heart,
  Layers3,
  Plus,
  Radio,
  Search,
  Server,
  Users,
} from "lucide-react";
import type { AgentState, Run, Snapshot } from "@mlcraft/core";
import { runName } from "../lib/training-progress";
import { isConnectedAgent, LiveInputs } from "./inputs";
import { MinecraftIcon, stageIcons } from "./minecraft-icon";
import { Badge, format } from "./telemetry";
import ui from "./workspace.module.css";
import styles from "./agent-fleet.module.css";

type FleetProps = {
  serverCount?: number;
  data?: Snapshot;
  agents: AgentState[];
  online: boolean;
  busy: boolean;
  newRun: () => void;
  act: (path: string, body?: unknown) => Promise<unknown>;
};

const inputsPath = "/?view=agents&tab=inputs";
const inputsFor = (id: string) =>
  `${inputsPath}&agent=${encodeURIComponent(id)}`;

export function AgentFleet(props: FleetProps) {
  const { agents, online, busy, newRun, act } = props;
  const params = useSearchParams();
  const router = useRouter();
  const inputs =
    params.get("view") === "inputs" || params.get("tab") === "inputs";
  const selected = params.get("agent") || agents.find(isConnectedAgent)?.id;
  const runId = agents.find((agent) => agent.id === selected)?.runId;
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  return (
    <div className={ui.workspace}>
      <header className={ui.header}>
        <h1>Agent fleet</h1>
        <div className={ui.actions}>
          <Link className="secondary" href="/?view=training&stage=phase0">
            Agent preview <ArrowUpRight size={14} />
          </Link>
          <button
            className="primary"
            disabled={!online || busy}
            onClick={newRun}
          >
            <Plus size={15} /> New training run
          </button>
        </div>
      </header>
      <nav className={styles.tabs} aria-label="Agent fleet views">
        <Link
          href="/?view=agents"
          scroll={false}
          aria-current={!inputs ? "page" : undefined}
        >
          <Users size={16} /> Roster
        </Link>
        <Link
          href={inputsPath}
          scroll={false}
          aria-current={inputs ? "page" : undefined}
        >
          <Radio size={16} /> Agent inputs
        </Link>
      </nav>
      {inputs ? (
        <LiveInputs
          key={selected}
          agents={agents}
          selectedAgentId={selected}
          config={props.data?.runs.find((run) => run.id === runId)?.spec.inputs}
          onSelectAgent={(id) =>
            router.replace(inputsFor(id), { scroll: false })
          }
          online={online}
          act={act}
          busy={busy}
        />
      ) : (
        <Roster
          {...props}
          search={search}
          status={status}
          setSearch={setSearch}
          setStatus={setStatus}
        />
      )}
    </div>
  );
}

function Roster({
  serverCount,
  data,
  agents,
  online,
  busy,
  act,
  search,
  setSearch,
  status,
  setStatus,
}: FleetProps & {
  search: string;
  status: string;
  setSearch: (value: string) => void;
  setStatus: (value: string) => void;
}) {
  const capacity = online ? data?.capacity : undefined;
  const runs = data?.runs ?? [];
  const connected = agents.filter(isConnectedAgent).length;
  const queued = runs.filter((run) => run.status === "queued").length;
  const query = search.trim().toLowerCase();
  const membersByRun = Map.groupBy(agents, (agent) => agent.runId);
  const groups = runs
    .map((run) => {
      const members = membersByRun.get(run.id) ?? [];
      const matchesRun = [run.id, runName(run), run.spec.mode].some((s) =>
        s.toLowerCase().includes(query),
      );
      const shown = members.filter(
        (a) =>
          (status === "all" || a.status === status) &&
          (matchesRun || a.username.toLowerCase().includes(query)),
      );
      return { run, shown, total: members.length };
    })
    .filter(({ shown }) => shown.length);

  const stats = [
    {
      label: "Connected agents",
      value: online ? connected : undefined,
      note: `${agents.filter((a) => a.status === "active").length} active · ${agents.filter((a) => a.status === "paused").length} paused`,
      icon: Users,
    },
    {
      label: "Agent slots",
      value: capacity && `${capacity.activeAgents} / ${capacity.maxAgents}`,
      note:
        capacity && `${capacity.maxAgents - capacity.activeAgents} slots free`,
      icon: Layers3,
    },
    {
      label: "Active runs",
      value: capacity?.activeRuns,
      note: `${queued} queued · ${capacity?.maxRuns} workers`,
      icon: FlaskConical,
    },
    {
      label: serverCount === undefined ? "Minecraft server" : "Minecraft servers",
      value: serverCount === undefined ? data?.server.status : `${serverCount} / 2`,
      note: serverCount !== undefined ? "Servers running" : data?.server.pid
        ? `Process ${data.server.pid}`
        : "Managed Java process",
      icon: Server,
    },
  ];
  return (
    <>
      <div className={ui.stats}>
        {stats.map(({ label, value, note, icon: Icon }) => (
          <div className={ui.stat} key={label}>
            <div>
              <Icon size={16} />
              {label}
            </div>
            <strong>{value ?? "—"}</strong>
            <small>{capacity ? note : "Awaiting telemetry"}</small>
          </div>
        ))}
      </div>
      <section>
        <div className={ui.sectionTitle}>
          <h2>Agents by run</h2>
          {online && agents.length > 0 && (
            <div className={ui.actions}>
              <label className={ui.search}>
                <Search size={15} />
                <input
                  type="search"
                  placeholder="Search agents or runs…"
                  aria-label="Search agents or runs"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </label>
              <select
                aria-label="Agent status"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                <option value="all">All statuses</option>
                {[
                  "active",
                  "paused",
                  "connecting",
                  "resetting",
                  "dead",
                  "failed",
                  "stopped",
                ].map((value) => (
                  <option key={value} value={value}>
                    {value[0].toUpperCase() + value.slice(1)}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
        {!online || !agents.length ? (
          <div className={`panel ${ui.empty}`}>
            <Users size={26} />
            <h3>{!online ? "Fleet offline" : "No agents connected"}</h3>
            <p>
              {!online
                ? "Waiting for the control service."
                : capacity?.activeRuns || queued
                  ? "Agents will appear as they connect to their runs."
                  : "Start a training run or open Agent preview to inspect a single agent."}
            </p>
          </div>
        ) : !groups.length ? (
          <div className={`panel ${ui.empty}`}>
            <h3>No matching agents</h3>
            <button
              className="secondary"
              onClick={() => {
                setSearch("");
                setStatus("all");
              }}
            >
              Clear filters
            </button>
          </div>
        ) : (
          groups.map(({ run, shown, total }) => (
            <section className={`panel ${styles.run}`} key={run.id}>
              <header>
                <MinecraftIcon name={stageIcons[run.spec.stage]} size={23} />
                <h3>{runName(run)}</h3>
                <Badge status={run.status} />
                <span>
                  {run.id.slice(0, 8)} ·{" "}
                  {shown.length !== total && `${shown.length} of `}
                  {total} {total === 1 ? "agent" : "agents"}
                </span>
                <Link
                  href={`/?view=training&run=${encodeURIComponent(run.id)}`}
                >
                  View run <ArrowUpRight size={14} />
                </Link>
              </header>
              {shown.map((agent) => (
                <AgentRow
                  key={agent.id}
                  agent={agent}
                  run={run}
                  busy={busy}
                  act={act}
                />
              ))}
            </section>
          ))
        )}
      </section>
    </>
  );
}

function AgentRow({
  agent,
  run,
  busy,
  act,
}: Pick<FleetProps, "busy" | "act"> & { agent: AgentState; run: Run }) {
  const inventory =
    Object.entries(agent.inventory ?? {})
      .map(([item, count]) => `${item} ×${count}`)
      .join(", ") || "Empty";
  const position =
    agent.position &&
    [agent.position.x, agent.position.y, agent.position.z]
      .map((v) => v.toFixed(1))
      .join(", ");
  const canWatch =
    run.spec.mode === "minecraft" &&
    ["active", "paused"].includes(agent.status);
  return (
    <div className={styles.row}>
      <div className={styles.identity}>
        <Link
          prefetch={false}
          aria-label={`Inspect ${agent.username}`}
          title={`View state and perspective · Inventory: ${inventory}`}
          href={`/agents/${encodeURIComponent(run.id)}/${encodeURIComponent(agent.username)}`}
        >
          {agent.username} <ArrowUpRight size={13} />
        </Link>
        <Badge status={agent.status} />
      </div>
      <div className={styles.vitals}>
        <span>
          <Heart size={14} aria-label="Health" />
          {agent.health}/20
        </span>
        <span>
          <Drumstick size={14} aria-label="Hunger" />
          {agent.food === undefined ? "—" : `${agent.food}/20`}
        </span>
      </div>
      <div>
        <span>{agent.ticks.toLocaleString()} ticks</span>
        <span>Reward {format(agent.reward)}</span>
      </div>
      <div className={styles.location}>
        <span>{position ? `XYZ · ${position}` : "Position unavailable"}</span>
        <span>Inventory · {inventory}</span>
      </div>
      <div className={styles.actions}>
        {isConnectedAgent(agent) && (
          <Link
            prefetch={false}
            href={inputsFor(agent.id)}
            aria-label={`Inputs for ${agent.username}`}
          >
            <Radio size={14} /> Inputs
          </Link>
        )}
        {canWatch && (
          <button
            disabled={busy}
            title="Watch as ChilledVibe"
            aria-label={`Watch ${agent.username} as ChilledVibe`}
            onClick={() =>
              void act(`runs/${run.id}/watch`, { username: agent.username })
            }
          >
            <Eye size={14} /> Watch
          </button>
        )}
      </div>
    </div>
  );
}
