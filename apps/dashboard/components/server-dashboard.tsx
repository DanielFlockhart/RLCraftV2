"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ChevronRight,
  Globe2,
  Pause,
  Play,
  Search,
  Settings2,
  Square,
  Terminal,
} from "lucide-react";
import type { LogEntry, Snapshot } from "@mlcraft/core";
import { MinecraftIcon } from "./minecraft-icon";
import { Badge, format } from "./telemetry";
import { TrainingWorlds } from "./worlds";

type Props = {
  mining?: boolean;
  data?: Snapshot;
  online: boolean;
  busy: boolean;
  canStartServer: boolean;
  act: (path: string, body?: unknown) => Promise<unknown>;
  scope: string;
  runLogs?: LogEntry[] | null;
};

const tabs = [
  { id: "activity", label: "Activity & logs", Icon: Terminal },
  { id: "worlds", label: "Training worlds", Icon: Globe2 },
  { id: "setup", label: "Setup & plugins", Icon: Settings2 },
] as const;

function selectScope(scope: string) {
  const params = new URLSearchParams({ view: "server" });
  if (new URLSearchParams(window.location.search).get("server") === "3c")
    params.set("server", "3c");
  if (scope === "minecraft") params.set("source", scope);
  else if (scope !== "all") params.set("run", scope);
  window.history.replaceState(null, "", "/?" + params);
}

export function ServerDashboard({
  mining,
  data,
  online,
  busy,
  canStartServer,
  act,
  scope,
  runLogs,
}: Props) {
  const [tab, setTab] = useState<(typeof tabs)[number]["id"]>("activity");
  const [sourceJar, setSourceJar] = useState("");
  const server = online ? data?.server : undefined;
  return (
    <>
      <section className="server-panel">
        <div className="server-visual">
          <MinecraftIcon name="furnace" size={42} />
        </div>
        <div className="server-identity">
          <div>
            <h1>Minecraft server</h1>
            <Badge status={server?.status ?? "unknown"} />
          </div>
          <p>
            {server?.pid ? `Process ${server.pid}` : "Managed runtime"} ·{" "}
            {server?.tps !== undefined ? (
              `${format(server.tps)} TPS`
            ) : server?.status === "running" ? (
              <>
                Send <code>tps</code> to sample tick rate
              </>
            ) : (
              "TPS unavailable"
            )}
          </p>
        </div>
        <div className="server-actions">
          <button
            className="primary"
            disabled={!canStartServer}
            onClick={() => act("server/start")}
          >
            <Play size={14} /> Start server
          </button>
          <button
            className="secondary"
            disabled={
              busy ||
              !(server?.status === "running" || server?.status === "starting")
            }
            onClick={() => act("server/stop")}
          >
            <Square size={14} /> Stop server
          </button>
        </div>
      </section>
      {server?.error && <div className="notice error">{server.error}</div>}
      <div className="server-tabs">
        {tabs.map(({ id, label, Icon }) => (
          <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>
            <Icon size={16} />
            {label}
            {id === "setup" &&
              data?.preparation &&
              data.preparation.status !== "idle" && (
                <Badge status={data.preparation.status} />
              )}
          </button>
        ))}
      </div>
      <div hidden={tab !== "activity"}>
        <ActivityConsole
          data={data}
          online={online}
          busy={busy}
          act={act}
          scope={scope}
          runLogs={runLogs}
          visible={tab === "activity"}
        />
      </div>
      <div hidden={tab !== "worlds"}>
        <TrainingWorlds
          mining={mining}
          online={online}
          serverStatus={server?.status}
          act={act}
        />
      </div>
      <div hidden={tab !== "setup"}>
        <div className="notice">
          <span>
            For a new server, prepare the runtime below or run{" "}
            <code>npm run server:prepare</code>, then accept the EULA in{" "}
            <code>runtime/server/eula.txt</code>. The original server and worlds
            remain separate.
          </span>
        </div>
        <section className="panel world-panel">
          <div className="panel-heading">
            <div>
              <h3>Prepare server and training plugin</h3>
              <p>
                Install or update the viewer protection and inventory setup
                plugin while Minecraft is stopped.
              </p>
            </div>
          </div>
          <div className="form-grid">
            <label>
              Optional source Paper jar path
              <input
                value={sourceJar}
                onChange={(e) => setSourceJar(e.target.value)}
                placeholder="Use the existing runtime jar or default source"
              />
            </label>
          </div>
          <p className="world-help">
            The source path is on the runtime machine and is used only when its
            server jar is missing. Existing worlds and EULA acceptance are
            preserved.
          </p>
          <div className="world-actions">
            <button
              className="secondary"
              disabled={
                busy ||
                !online ||
                data?.preparation?.status === "running" ||
                ["running", "starting", "stopping"].includes(
                  data?.server.status ?? "",
                )
              }
              onClick={() =>
                act(
                  "server/prepare",
                  sourceJar.trim() ? { sourceJar: sourceJar.trim() } : {},
                )
              }
            >
              Prepare/update server
            </button>
            <span className="muted">{data?.preparation?.status ?? "idle"}</span>
          </div>
          {data?.preparation?.error && (
            <p className="error-text">{data.preparation.error}</p>
          )}
          <p className="world-help">
            See preparation messages in Activity & logs under All activity.
            Start Minecraft after completion to load the plugin. Starting
            inventory support:{" "}
            {data?.server.setupReady ? "ready" : "not loaded"}. Arena support:{" "}
            {data?.server.arenaReady ? "ready" : "not loaded"}. Training rules
            support: {data?.server.rulesReady ? "ready" : "not loaded"}.
          </p>
        </section>
      </div>
    </>
  );
}

function ActivityConsole({
  data,
  online,
  busy,
  act,
  scope,
  runLogs,
  visible,
}: Omit<Props, "canStartServer"> & { visible: boolean }) {
  const [query, setQuery] = useState("");
  const [level, setLevel] = useState("all");
  const [command, setCommand] = useState("");
  const [paused, setPaused] = useState<LogEntry[]>();
  const panel = useRef<HTMLDivElement>(null);
  const isRun = scope !== "minecraft" && scope !== "all";
  const source = isRun ? runLogs : data?.logs;
  const logs = paused ?? source ?? [];
  const search = query.trim().toLowerCase();
  const matches = logs.filter(
    (entry) =>
      (scope !== "minecraft" || entry.source === "minecraft") &&
      (level === "all" || entry.level === level) &&
      (!search ||
        `${entry.source} ${entry.message} ${entry.runId ?? ""}`
          .toLowerCase()
          .includes(search)),
  );
  const latest = matches.at(-1);
  useEffect(() => {
    const node = panel.current;
    if (node && visible && !paused) node.scrollTop = node.scrollHeight;
  }, [visible, paused, scope, latest?.id, latest?.at, query, level]);
  useEffect(() => setPaused(undefined), [scope]);
  const canSend =
    online && !busy && data?.server.status === "running" && command.trim();
  return (
    <section
      className="panel activity-console"
      aria-label="Activity and server console"
    >
      <div className="log-filters">
        <select
          aria-label="Log source or training run"
          value={scope}
          onChange={(e) => selectScope(e.target.value)}
        >
          <option value="all">All activity</option>
          <option value="minecraft">Minecraft console</option>
          <optgroup label="Training runs">
            {isRun && !data?.runs.some((run) => run.id === scope) && (
              <option value={scope}>Run {scope.slice(0, 8)}</option>
            )}
            {data?.runs.map((run) => (
              <option key={run.id} value={run.id}>
                {run.spec.preview
                  ? "Preview"
                  : (run.spec.locomotion ??
                    run.spec.interaction ??
                    run.spec.combat ??
                    run.spec.motor ??
                    run.spec.stage)}{" "}
                · {run.id.slice(0, 8)} · {run.status}
              </option>
            ))}
          </optgroup>
        </select>
        <label>
          <Search size={15} />
          <input
            type="search"
            aria-label="Search logs"
            placeholder="Search messages, sources or run IDs…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <select
          aria-label="Log level"
          value={level}
          onChange={(e) => setLevel(e.target.value)}
        >
          <option value="all">All levels</option>
          <option value="info">Info</option>
          <option value="warn">Warning</option>
          <option value="error">Error</option>
        </select>
        <button
          type="button"
          className="secondary"
          onClick={() => setPaused(paused ? undefined : logs)}
        >
          {paused ? (
            <>
              <ArrowDown size={14} /> Resume live
            </>
          ) : (
            <>
              <Pause size={14} /> Pause feed
            </>
          )}
        </button>
      </div>
      <div className="log-summary">
        <span>
          <span
            className={`dot ${paused ? "pending" : online ? "live" : "offline"}`}
          />
          {paused ? "Paused" : online ? "Live" : "Disconnected"}
        </span>
        <span>
          {matches.length} of {logs.length} recent entries
        </span>
        {(search || level !== "all") && (
          <button
            onClick={() => {
              setQuery("");
              setLevel("all");
            }}
          >
            Clear filters
          </button>
        )}
      </div>
      <div
        ref={panel}
        className="log-panel"
        tabIndex={0}
        aria-label="Log entries"
        onScroll={(event) => {
          const node = event.currentTarget;
          if (
            !paused &&
            visible &&
            node.scrollHeight - node.scrollTop - node.clientHeight > 24
          )
            setPaused(logs);
        }}
      >
        {matches.length ? (
          matches.map((entry) => (
            <div className="log-line" key={entry.id}>
              <time title={new Date(entry.at).toLocaleString()}>
                {new Date(entry.at).toLocaleTimeString()}
              </time>
              <span className={`log-level ${entry.level}`}>{entry.level}</span>
              <span className="log-source">{entry.source}</span>
              <span>{entry.message}</span>
            </div>
          ))
        ) : (
          <p>
            {source === null
              ? "Run logs unavailable. Retrying…"
              : !source && online
                ? "Loading logs…"
                : search || level !== "all"
                  ? "No matching log entries."
                  : "No recent entries for this source."}
          </p>
        )}
      </div>
      <form
        className="console-input"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!canSend) return;
          if (await act("server/command", { command })) {
            setCommand("");
            setQuery("");
            setLevel("all");
            setPaused(undefined);
            if (scope !== "minecraft") selectScope("minecraft");
          }
        }}
      >
        <ChevronRight size={16} />
        <input
          aria-label="Minecraft console command"
          placeholder={
            online && data?.server.status === "running"
              ? "Enter a Minecraft command…"
              : "Start Minecraft to send commands"
          }
          value={command}
          disabled={!online || busy || data?.server.status !== "running"}
          onChange={(e) => setCommand(e.target.value)}
          maxLength={1000}
        />
        <button className="primary" disabled={!canSend}>
          Send command
        </button>
      </form>
    </section>
  );
}
