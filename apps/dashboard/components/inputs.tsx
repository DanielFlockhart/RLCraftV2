"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowUpRight,
  Camera,
  Code2,
  Download,
  Layers3,
  Radio,
  Volume2,
} from "lucide-react";
import ui from "./workspace.module.css";
import styles from "./live-inputs.module.css";
import { Badge } from "./telemetry";
import { AgentFeed } from "./fabric";
import { InputChannels, MainInputs, NetworkInputs } from "./input-inspector";
import {
  defaultInputs,
  inputCatalog,
  type PreparationState,
  type AgentInputConfig,
  type AgentInputFrame,
  type AgentInputInspection,
  type AgentState,
} from "@mlcraft/core";
function download(value: unknown, name: string) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function InputEditor({
  value,
  onChange,
}: {
  value?: AgentInputConfig;
  onChange: (value: AgentInputConfig) => void;
}) {
  const config: AgentInputConfig = value ?? defaultInputs;
  const [filter, setFilter] = useState(""),
    [json, setJson] = useState(""),
    [error, setError] = useState("");
  function preset(mode: string) {
    const next: AgentInputConfig = structuredClone(defaultInputs);
    for (const descriptor of inputCatalog.channels)
      next.channels[descriptor.id].enabled =
        mode === "minimal"
          ? [
              "self.pose",
              "self.vitals",
              "self.inventory",
              "self.controls",
            ].includes(descriptor.id)
          : mode === "all"
            ? !["vision.rgb", "audio.capture"].includes(descriptor.id)
            : descriptor.defaultEnabled;
    onChange(next);
  }
  function change(
    id: string,
    patch: Partial<AgentInputConfig["channels"][string]>,
  ) {
    onChange({
      ...config,
      channels: {
        ...config.channels,
        [id]: { ...config.channels[id], ...patch },
      },
    });
  }
  function applyJson() {
    try {
      const next = JSON.parse(json);
      if (!next.channels || !next.limits || typeof next.record !== "boolean")
        throw new Error("Configuration needs channels, limits and record");
      for (const [id, c] of Object.entries(next.channels) as [string, any][]) {
        if (
          !inputCatalog.channels.some((d) => d.id === id) ||
          typeof c.enabled !== "boolean" ||
          !Number.isFinite(c.intervalMs) ||
          (c.fields !== undefined && !Array.isArray(c.fields))
        )
          throw new Error(`Invalid channel ${id}`);
      }
      for (const key of Object.keys(defaultInputs.limits))
        if (!Number.isFinite(next.limits[key]))
          throw new Error(`Invalid limit ${key}`);
      onChange(next);
      setError("");
    } catch (error) {
      setError((error as Error).message);
    }
  }
  return (
    <section className="setup-run input-editor">
      <h3>Agent inputs · player connection only</h3>
      <p>
        Enabled channels and field selections are the only observations supplied
        to the policy and trainer. Reward bookkeeping stays separate.
      </p>
      <div className="input-actions">
        <button type="button" onClick={() => preset("balanced")}>
          Balanced
        </button>
        <button type="button" onClick={() => preset("all")}>
          All native + protocol
        </button>
        <button type="button" onClick={() => preset("minimal")}>
          Minimal
        </button>
        <button
          type="button"
          onClick={() => download(config, "agent-inputs.json")}
        >
          <Download size={14} />
          Export profile
        </button>
        <a href="/api/control/inputs/catalog.json">Download full catalog</a>
      </div>
      <input
        aria-label="Search agent inputs"
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
        placeholder="Find an input: vision, audio, health…"
      />
      <div className="input-channels">
        {inputCatalog.channels
          .filter((d) =>
            `${d.id} ${d.label} ${d.fields.join(" ")}`
              .toLowerCase()
              .includes(filter.toLowerCase()),
          )
          .map((descriptor) => {
            const channel = config.channels[descriptor.id] ?? {
              enabled: false,
              intervalMs: descriptor.defaultIntervalMs,
            };
            return (
              <div key={descriptor.id} className="input-channel">
                <label className="input-switch">
                  <input
                    type="checkbox"
                    checked={channel.enabled}
                    onChange={(event) =>
                      change(descriptor.id, { enabled: event.target.checked })
                    }
                  />
                  <span>
                    <strong>{descriptor.label}</strong>
                    <small>
                      {descriptor.id} · {descriptor.source}
                    </small>
                  </span>
                </label>
                <details>
                  <summary>Fields and sampling</summary>
                  <p>
                    {descriptor.description ||
                      "Real data from this agent connection."}
                  </p>
                  <label>
                    Minimum interval (ms)
                    <input
                      type="number"
                      min={0}
                      max={60000}
                      value={channel.intervalMs}
                      onChange={(event) =>
                        change(descriptor.id, {
                          intervalMs: Number(event.target.value),
                        })
                      }
                    />
                  </label>
                  <div className="input-field-options">
                    {descriptor.fields.map((field) => (
                      <label key={field}>
                        <input
                          type="checkbox"
                          checked={
                            !channel.fields || channel.fields.includes(field)
                          }
                          onChange={(event) => {
                            const fields = channel.fields ?? descriptor.fields;
                            change(descriptor.id, {
                              fields: event.target.checked
                                ? [...fields, field]
                                : fields.filter((item) => item !== field),
                            });
                          }}
                        />
                        {field}
                      </label>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => change(descriptor.id, { fields: undefined })}
                  >
                    All fields
                  </button>
                </details>
              </div>
            );
          })}
      </div>
      <details className="input-limits">
        <summary>Capture limits and recording</summary>
        <p>
          High-resolution vision, large buffers and full packet capture add
          CPU/memory cost per agent. Event losses and unavailable inputs are
          reported explicitly.
        </p>
        <div className="input-limit-grid">
          {Object.entries(config.limits).map(([key, v]) => (
            <label key={key}>
              {key}
              <input
                type="number"
                min={0}
                value={v}
                onChange={(event) =>
                  onChange({
                    ...config,
                    limits: {
                      ...config.limits,
                      [key]: Number(event.target.value),
                    },
                  })
                }
              />
            </label>
          ))}
        </div>
        <label className="input-switch">
          <input
            type="checkbox"
            checked={config.record}
            onChange={(event) =>
              onChange({ ...config, record: event.target.checked })
            }
          />
          Record policy input observations to inputs.jsonl
        </label>
      </details>
      <details className="input-limits">
        <summary>Edit profile JSON</summary>
        <button
          type="button"
          onClick={() => setJson(JSON.stringify(config, null, 2))}
        >
          Load current profile
        </button>
        <textarea
          aria-label="Agent input configuration JSON"
          value={json}
          onChange={(event) => setJson(event.target.value)}
          rows={12}
        />
        <button type="button" onClick={applyJson}>
          Apply JSON
        </button>
        {error && <p role="alert">{error}</p>}
      </details>
      <div className="notice">
        Native vision provides depth and semantic geometry. Server-sound PCM
        uses vanilla audio assets. Prepare them in Agent fleet → Agent inputs.
        Exact RGB is available through the prepared Fabric client backend and
        its live camera. Mineflayer RGB and complete client audio require an
        external capture producer. Missing captures remain unavailable.
      </div>
    </section>
  );
}
function Vision({ frame }: { frame: AgentInputFrame }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const data = frame.channels["vision.geometry"]?.data as any;
  useEffect(() => {
    if (!data?.depth || !canvas.current) return;
    const context = canvas.current.getContext("2d");
    if (!context) return;
    const image = context.createImageData(data.width, data.height);
    for (let i = 0; i < data.depth.length; i++) {
      const value = data.valid[i]
        ? Math.round(
            255 *
              (1 -
                Math.min(1, (data.depth[i] ?? data.distance) / data.distance)),
          )
        : 0;
      image.data[i * 4] = value;
      image.data[i * 4 + 1] = value;
      image.data[i * 4 + 2] = data.valid[i] ? value : 90;
      image.data[i * 4 + 3] = 255;
    }
    context.putImageData(image, 0, 0);
  }, [data]);
  return data?.depth ? (
    <div className={styles.depth}>
      <canvas
        ref={canvas}
        width={data.width}
        height={data.height}
        aria-label="Depth projection"
      />
      <p>
        Depth projection · {data.width} × {data.height}
        {typeof data.fov === "number" && ` · ${data.fov}°`} · brighter pixels
        are closer. Purple marks unknown terrain.
      </p>
    </div>
  ) : null;
}
export function isConnectedAgent(agent: AgentState) {
  return ["active", "paused", "dead", "resetting"].includes(agent.status);
}

export function LiveInputs({
  agents,
  online,
  act,
  selectedAgentId,
  embedded = false,
  busy = false,
  onSelectAgent,
  config,
}: {
  agents: AgentState[];
  online: boolean;
  act?: (path: string, body?: unknown) => Promise<unknown>;
  selectedAgentId?: string;
  embedded?: boolean;
  busy?: boolean;
  onSelectAgent?: (id: string) => void;
  config?: AgentInputConfig;
}) {
  const connected = agents.filter(isConnectedAgent);
  const [frame, setFrame] = useState<AgentInputInspection>(),
    [error, setError] = useState(""),
    [preparation, setPreparation] = useState<PreparationState>();
  const [camera, setCamera] = useState(false);
  const agent = !online
    ? undefined
    : selectedAgentId
      ? connected.find((a) => a.id === selectedAgentId)
      : connected[0];
  useEffect(() => {
    if (!online || !agent) {
      setFrame(undefined);
      return;
    }
    const controller = new AbortController();
    let stopped = false,
      timer: ReturnType<typeof setTimeout>;
    setFrame(undefined);
    setError("");
    async function poll() {
      try {
        const response = await fetch(
          `/api/control/runs/${agent!.runId}/agents/${agent!.username}/inputs`,
          { signal: controller.signal },
        );
        const value = await response.json();
        if (!response.ok) throw new Error(value.error);
        if (!stopped) {
          setFrame(value);
          setError("");
        }
      } catch (error) {
        if (!stopped) {
          setFrame(undefined);
          setError((error as Error).message);
        }
      }
      if (!stopped) timer = setTimeout(poll, 500);
    }
    void poll();
    return () => {
      stopped = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [agent?.id, agent?.runId, agent?.username, agent?.status, online]);
  useEffect(() => {
    if (!online || embedded) return;
    let stopped = false,
      timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const response = await fetch("/api/control/inputs");
        if (response.ok && !stopped)
          setPreparation((await response.json()).preparation);
      } catch {}
      if (!stopped) timer = setTimeout(poll, 2000);
    }
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [online, embedded]);
  const samples = Object.entries(frame?.channels ?? {});
  const ready = samples.filter(
    ([, sample]) => sample.status === "ready",
  ).length;
  const geometry = frame?.channels["vision.geometry"]?.data;
  const hasDepth = !!(
    geometry &&
    typeof geometry === "object" &&
    "depth" in geometry &&
    Array.isArray(geometry.depth) &&
    Array.isArray(geometry.valid) &&
    typeof geometry.width === "number" &&
    typeof geometry.height === "number" &&
    typeof geometry.distance === "number" &&
    geometry.distance > 0
  );
  const tools = (
    <div className={ui.actions}>
      {agent && frame?.networkInputs && (
        <a className={styles.jump} href="#network-inputs">
          {frame.networkInputs.names.length} network inputs{" "}
          <ArrowDown size={14} />
        </a>
      )}
      <a className="secondary" href="/api/control/inputs/catalog.json">
        <Code2 size={15} />
        JSON catalog
      </a>
      <button
        className="secondary"
        disabled={!agent || !frame}
        onClick={() => download(frame, "agent-observation.json")}
      >
        <Download size={15} />
        Export inputs
      </button>
    </div>
  );
  return (
    <div className={ui.workspace}>
      {embedded ? (
        tools
      ) : (
        <div className={ui.line}>
          <h2>Live observations</h2>
          {tools}
        </div>
      )}
      {!embedded && online && connected.length > 0 && (
        <div className={`panel ${styles.toolbar}`}>
          <div className={styles.agent}>
            <label>
              Connected agent · {connected.length}
              <select
                aria-label="Connected agent"
                value={agent?.id ?? ""}
                onChange={(event) => onSelectAgent?.(event.target.value)}
              >
                {!agent && (
                  <option disabled value="">
                    Select an agent
                  </option>
                )}
                {connected.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.username} · {a.runId.slice(0, 8)} · {a.status}
                  </option>
                ))}
              </select>
            </label>
            {agent && (
              <Link
                href={`/agents/${encodeURIComponent(agent.runId)}/${encodeURIComponent(agent.username)}`}
                className="secondary"
                aria-label={`Inspect ${agent.username}`}
                title="Open agent details"
              >
                <ArrowUpRight size={16} />
              </Link>
            )}
          </div>
          <div>
            <span>Channels ready</span>
            <strong>{frame ? `${ready} / ${samples.length}` : "—"}</strong>
          </div>
          <div>
            <span>Training step</span>
            <strong>{frame?.tick.toLocaleString() ?? "—"}</strong>
          </div>
          <div>
            <span>Frame</span>
            <strong>{frame?.sequence.toLocaleString() ?? "—"}</strong>
          </div>
          <div>
            <span>Sampled at</span>
            <strong>
              {frame ? new Date(frame.at).toLocaleTimeString() : "—"}
            </strong>
          </div>
        </div>
      )}
      {!agent ? (
        <section className={`panel ${ui.empty} ${styles.idle}`}>
          <Radio size={26} />
          <h3>
            {!online
              ? "Inputs offline"
              : selectedAgentId && !embedded
                ? "Agent disconnected"
                : "No connected agent"}
          </h3>
          <p>
            {!online
              ? "Waiting for the control service."
              : embedded
                ? "Live inputs require an active connection."
                : connected.length
                  ? "Select another connected agent above to see its inputs."
                  : "Start a training run or open the agent preview to inspect inputs."}
          </p>
        </section>
      ) : (
        <div className={styles.layout} key={agent.id}>
          <div className={styles.left}>
            {(!embedded || hasDepth) && (
              <section className={`panel ${styles.visual}`}>
                <div className={ui.line}>
                  <h2>Agent view</h2>
                  {!embedded && hasDepth && (
                    <div className={styles.tabs}>
                      <button
                        aria-pressed={!camera}
                        onClick={() => setCamera(false)}
                      >
                        <Layers3 size={14} />
                        Depth
                      </button>
                      <button
                        aria-pressed={camera}
                        onClick={() => setCamera(true)}
                      >
                        <Camera size={14} />
                        Camera
                      </button>
                    </div>
                  )}
                </div>
                {frame && hasDepth && (!camera || embedded) ? (
                  <Vision frame={frame} />
                ) : !frame && !error ? (
                  <p>Loading agent view…</p>
                ) : (
                  !embedded && (
                    <AgentFeed key={agent.id} agent={agent} online={online} />
                  )
                )}
              </section>
            )}
            {frame && (
              <section className={`panel ${styles.health}`}>
                <h3>Frame diagnostics</h3>
                {embedded && (
                  <p>
                    Frame {frame.sequence} · Step {frame.tick} ·{" "}
                    {new Date(frame.at).toLocaleTimeString()}
                  </p>
                )}
                <div className={ui.line}>
                  Lost events{" "}
                  <strong data-warning={frame.diagnostics.droppedEvents > 0}>
                    {frame.diagnostics.droppedEvents.toLocaleString()}
                  </strong>
                </div>
                <div className={ui.line}>
                  Dropped bytes{" "}
                  <strong data-warning={frame.diagnostics.droppedBytes > 0}>
                    {frame.diagnostics.droppedBytes.toLocaleString()}
                  </strong>
                </div>
              </section>
            )}
          </div>
          {frame ? (
            <MainInputs frame={frame} />
          ) : (
            <p role="status" className={ui.empty}>
              {error || "Waiting for agent inputs…"}
            </p>
          )}
        </div>
      )}
      {agent && frame?.networkInputs && (
        <NetworkInputs inputs={frame.networkInputs} />
      )}
      {(!embedded || (agent && frame)) && (
        <InputChannels
          frame={agent ? frame : undefined}
          config={config}
          embedded={embedded}
        />
      )}
      {!embedded && (
        <div className={`panel ${styles.audio}`}>
          <Volume2 size={18} />
          <div>
            <h3>Vanilla audio assets</h3>
            <p>{preparation?.error || "Used for server sound samples."}</p>
          </div>
          {preparation?.status && <Badge status={preparation.status} />}
          <button
            className="secondary"
            disabled={
              !online || busy || !act || preparation?.status === "running"
            }
            onClick={() => act?.("inputs/prepare", {})}
          >
            Prepare audio assets
          </button>
        </div>
      )}
    </div>
  );
}
