"use client";
import {secondaryPhase} from "../../../packages/core/src/training-rotation";

import { useState, useRef, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Cpu,
  FlaskConical,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Server,
  Square,
  Users,
} from "lucide-react";
import type { Run, Snapshot } from "@mlcraft/core";
import {
  active,
  runName,
  runStage,
  trialCount,
} from "../lib/training-progress";
import { ArchiveStatus } from "./archive";
import { Badge, Chart, format } from "./telemetry";
import { MinecraftIcon, stageIcons } from "./minecraft-icon";
import styles from "./workspace.module.css";

const pageSize = 8;

export function Overview({
  serverCount,
  mining,
  data,
  metrics,
  selected,
  focus,
  setSelected,
  online,
  busy,
  newRun,
  act,
  children,
}: {
  serverCount?: number;
  mining?: Snapshot;
  data?: Snapshot;
  metrics: Snapshot["metrics"];
  selected: string;
  focus?: Run;
  setSelected: (id: string) => void;
  online: boolean;
  busy: boolean;
  newRun: () => void;
  act: (path: string) => Promise<unknown>;
  children: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(0);
  const inspector = useRef<HTMLDivElement>(null);
  const runs = data?.runs ?? [];
  const matching = runs.filter(
    (run) =>
      (status === "all" ||
        (status === "active" ? active(run.status) : status === run.status)) &&
      [
        run.id,
        runName(run),
        run.spec.stage,
        run.spec.component,
        run.spec.mode,
        run.status,
      ].some((field) =>
        field.toLowerCase().includes(query.trim().toLowerCase()),
      ),
  );
  const pages = Math.ceil(matching.length / pageSize);
  const index = Math.min(page, Math.max(0, pages - 1));
  const tableRuns = matching.slice(index * pageSize, (index + 1) * pageSize);
  function selectRun(id: string) {
    setSelected(id);
    requestAnimationFrame(() =>
      inspector.current?.scrollIntoView({ block: "start" }),
    );
  }
  const stage = focus && runStage(focus);
  const dual = serverCount !== undefined;
  const miningFocus = dual && secondaryPhase(focus?.spec.skill?.network.slice(0,2) ?? "");
  const hostMetrics = (miningFocus ? mining : data)?.hostMetrics ?? [];
  const host = hostMetrics.at(-1);
  const scope = dual ? (miningFocus ? "Secondary" : "Primary") + " " : "";
  const capacity = online ? data?.capacity : undefined;
  const samples = metrics.filter(
    (metric) => (!metric.kind || metric.kind === "interaction-trial") && metric.runId === focus?.id,
  );
  const last = samples.at(-1);
  const stats = [
    {
      name: dual ? "Minecraft servers" : "Minecraft server",
      value: dual ? `${serverCount} / 2` : online ? data?.server.status : "Offline",
      note: dual ? "Servers running" : data?.server.pid ? `Process ${data.server.pid}` : "Server & logs",
      icon: Server,
      href: "/?view=server",
    },
    {
      name: "Active agents",
      value: capacity?.activeAgents,
      note: capacity ? `of ${capacity.maxAgents} slots` : "Agent fleet",
      icon: Users,
      href: "/?view=agents",
    },
    {
      name: "Active runs",
      value: capacity?.activeRuns,
      note: capacity
        ? `${runs.filter((run) => run.status === "queued").length} queued · ${capacity.maxRuns} workers`
        : "Training stages",
      icon: FlaskConical,
      href: "/?view=training",
    },
    {
      name: dual ? scope + "control memory" : "Control memory",
      value: online && host ? `${format(host.memoryMb, 0)} MB` : undefined,
      note:
        online && host
          ? `${format(host.cpuPercent)}% CPU`
          : "Awaiting telemetry",
      icon: Cpu,
    },
  ];
  return (
    <div className={styles.workspace}>
      <header className={styles.header}>
        <h1>Overview</h1>
        <div className={styles.actions}>
          <Link className="secondary" href="/?view=training">
            Training stages <ArrowUpRight size={15} />
          </Link>
          <button
            className="primary"
            onClick={newRun}
            disabled={!online || busy}
          >
            <Plus size={16} />
            New training run
          </button>
        </div>
      </header>
      <div className={styles.stats}>
        {stats.map(({ icon: Icon, name, value, note, href }) => {
          const body = (
            <>
              <div>
                <Icon size={16} />
                {name}
                {href && <ArrowUpRight size={14} />}
              </div>
              <strong>{value ?? "—"}</strong>
              <small>{note}</small>
            </>
          );
          return href ? (
            <Link key={name} className={styles.stat} href={href}>
              {body}
            </Link>
          ) : (
            <div key={name} className={styles.stat}>
              {body}
            </div>
          );
        })}
      </div>
      <section>
        <div className={styles.sectionTitle}>
          <h2>Performance</h2>
          <div className={styles.actions}>
            {focus && <Badge status={focus.status} />}
            <select
              aria-label="Performance run"
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
            >
              <option value="">
                {runs.some((r) => r.status === "running")
                  ? "Latest active run"
                  : "Latest run"}
              </option>
              {selected && !runs.some((r) => r.id === selected) && (
                <option value={selected}>{selected.slice(0, 8)}</option>
              )}
              {runs.map((run) => (
                <option key={run.id} value={run.id}>
                  {runName(run)} · {run.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className={styles.charts}>
          <section className="panel">
            <div className="panel-heading">
              <div>
                <h3>Agent throughput</h3>
                {focus ? (
                  stage ? (
                    <Link href={`/?view=training&stage=${stage}`}>
                      {runName(focus)} <ArrowUpRight size={12} />
                    </Link>
                  ) : (
                    <p>{runName(focus)}</p>
                  )
                ) : (
                  <p>No run selected</p>
                )}
              </div>
              <strong>
                {last ? format(last.stepsPerSecond) : "—"}{" "}
                <small>steps/s</small>
              </strong>
            </div>
            <Chart
              data={samples as unknown as Array<Record<string, number>>}
              field="stepsPerSecond"
              label="Steps / second"
            />
          </section>
          <section className="panel">
            <div className="panel-heading">
              <div>
                <h3>CPU usage</h3>
                <p>{dual ? scope + "control service" : "Control service"}</p>
              </div>
              <strong>
                {host ? format(host.cpuPercent) : "—"} <small>% CPU</small>
              </strong>
            </div>
            <Chart
              data={
                hostMetrics as unknown as Array<
                  Record<string, number>
                >
              }
              field="cpuPercent"
              label="CPU percent"
              color="#b4a0f5"
            />
          </section>
        </div>
      </section>
      <div ref={inspector} className={styles.inspector}>
        {children}
      </div>
      <section>
        <div className={styles.sectionTitle}>
          <h2>
            Training runs <span className="count">{matching.length}</span>
          </h2>
          <div className={styles.actions}>
            <label className={styles.search}>
              <Search size={15} />
              <input
                type="search"
                aria-label="Search runs"
                placeholder="Search runs…"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(0);
                }}
              />
            </label>
            <select
              aria-label="Run status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(0);
              }}
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              {[
                "running",
                "queued",
                "paused",
                "pausing",
                "completed",
                "cancelled",
                "interrupted",
                "failed",
              ].map((value) => (
                <option key={value} value={value}>
                  {value[0].toUpperCase() + value.slice(1)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className={`panel ${styles.history}`}>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Run / stage</th>
                  <th>Status</th>
                  <th>Progress</th>
                  <th>Agents</th>
                  <th>Mode</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {tableRuns.map((run) => (
                  <tr
                    key={run.id}
                    className={selected === run.id ? "selected" : ""}
                  >
                    <td>
                      <button
                        className="run-link"
                        onClick={() => selectRun(run.id)}
                      >
                        <MinecraftIcon
                          name={stageIcons[run.spec.stage]}
                          size={21}
                        />
                        {runName(run)} <ArrowUpRight size={13} />
                      </button>
                      <small className="mono">
                        {run.id.slice(0, 8)} ·{" "}
                        {new Date(run.createdAt).toLocaleString()}
                      </small>
                    </td>
                    <td>
                      <Badge status={run.status} />
                    </td>
                    <td>
                      <div className="progress">
                        <i style={{ width: `${run.progress * 100}%` }} />
                      </div>
                      <small>
                        {trialCount(run)}
                        {!run.spec.continuous &&
                          ` · ${format(run.progress * 100, 1)}%`}
                      </small>
                    </td>
                    <td>{run.spec.agents}</td>
                    <td>
                      <span className="mode-tag">{run.spec.mode}</span>
                    </td>
                    <td>
                      <div className="actions">
                        {run.status === "running" && (
                          <button
                            disabled={busy || !online}
                            title="Pause run"
                            aria-label="Pause run"
                            onClick={() => act(`runs/${run.id}/pause`)}
                          >
                            <Pause size={14} />
                          </button>
                        )}
                        {run.status === "paused" && (
                          <button
                            disabled={busy || !online}
                            title="Resume run"
                            aria-label="Resume run"
                            onClick={() => act(`runs/${run.id}/resume`)}
                          >
                            <Play size={14} />
                          </button>
                        )}
                        {active(run.status) ? (
                          <button
                            disabled={busy || !online}
                            title="Cancel run"
                            aria-label="Cancel run"
                            onClick={() => act(`runs/${run.id}/cancel`)}
                          >
                            <Square size={14} />
                          </button>
                        ) : (
                          <button
                            disabled={busy || !online}
                            title="Rerun with same configuration"
                            aria-label="Rerun"
                            onClick={() => act(`runs/${run.id}/rerun`)}
                          >
                            <RefreshCw size={14} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!tableRuns.length && (
            <div className={styles.empty}>
              {runs.length ? (
                <>
                  <p>No matching runs.</p>
                  <button
                    className="secondary"
                    onClick={() => {
                      setStatus("all");
                      setQuery("");
                      setPage(0);
                    }}
                  >
                    Clear filters
                  </button>
                </>
              ) : (
                <p>No training runs yet.</p>
              )}
            </div>
          )}
          {pages > 1 && (
            <div className={styles.pagination}>
              <span>
                {index * pageSize + 1}–{index * pageSize + tableRuns.length} of{" "}
                {matching.length} recent runs
              </span>
              <button
                className="secondary"
                disabled={!index}
                onClick={() => setPage(index - 1)}
              >
                <ChevronLeft size={14} />
                Previous
              </button>
              <button
                className="secondary"
                disabled={index + 1 >= pages}
                onClick={() => setPage(index + 1)}
              >
                Next
                <ChevronRight size={14} />
              </button>
            </div>
          )}
        </div>
      </section>
      <ArchiveStatus
        state={data?.archive}
        disabled={!online || busy}
        sync={() => act("archive/sync")}
      />
    </div>
  );
}
