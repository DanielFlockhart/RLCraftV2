"use client";

import { useState } from "react";
import { BrainCircuit, ChevronDown, Search } from "lucide-react";
import type {
  AgentInputConfig,
  AgentInputInspection,
  InputValue,
} from "@mlcraft/core";
import {
  channelGroups,
  featureGroup,
  formatField,
  inspectChannels,
  isObject,
  sampleSummary,
  type ChannelInfo,
} from "../lib/input-inspection";
import { Badge } from "./telemetry";
import ui from "./workspace.module.css";
import styles from "./live-inputs.module.css";

const highlights = [
  ["Health", "self.vitals", "health"],
  ["Hunger", "self.vitals", "food"],
  ["Saturation", "self.vitals", "saturation"],
  ["Oxygen", "self.vitals", "oxygen"],
  ["XP level", "self.experience", "level"],
  ["Position (X, Y, Z)", "self.pose", "position"],
  ["Velocity (X, Y, Z)", "self.pose", "velocity"],
  ["Yaw / pitch (rad)", "self.pose", "yaw", "pitch"],
  ["On ground", "self.pose", "onGround"],
  ["In water", "self.physics", "isInWater"],
  ["In lava", "self.physics", "isInLava"],
  ["Horizontal collision", "self.physics", "isCollidedHorizontally"],
  ["Vertical collision", "self.physics", "isCollidedVertically"],
  ["Dimension", "world.game", "dimension"],
  ["Game mode", "world.game", "gameMode"],
  ["Time of day", "world.time", "timeOfDay"],
  ["Raining", "world.weather", "raining"],
  ["Held item", "self.inventory", "heldItem"],
  ["Hotbar index", "self.inventory", "quickBarSlot"],
  ["Inventory", "self.inventory", "slots"],
  ["Equipment", "self.inventory", "equipment"],
  ["Visible entities", "entities.visible", "entities"],
  ["Nearby blocks", "world.blocks", "blocks"],
];

export function MainInputs({ frame }: { frame: AgentInputInspection }) {
  const rows = highlights.flatMap(([label, id, ...fields]) => {
    const sample = frame.channels[id];
    const data = sample?.data;
    if (
      sample?.status !== "ready" ||
      !isObject(data) ||
      !fields.some((key) => Object.hasOwn(data, key))
    )
      return [];
    return [
      {
        label,
        value: fields
          .map((key) =>
            Object.hasOwn(data, key) ? formatField(key, data[key]) : "—",
          )
          .join(" / "),
      },
    ];
  });
  const controls = frame.channels["self.controls"];
  const keys =
    controls?.status === "ready" && isObject(controls.data)
      ? Object.entries(controls.data).filter(([, v]) => typeof v === "boolean")
      : [];
  return (
    <section className={`panel ${styles.readings}`}>
      <h2>Main inputs</h2>
      {rows.length > 0 && (
        <dl>
          {rows.map(({ label, value }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {keys.length > 0 && (
        <div className={styles.controls}>
          <h3>Controls</h3>
          {keys.map(([key, pressed]) => (
            <span
              key={key}
              data-pressed={pressed}
              aria-label={key + (pressed ? " pressed" : " released")}
            >
              {key}
            </span>
          ))}
        </div>
      )}
      {!rows.length && !keys.length && (
        <p>
          No player or world readings in this frame. Check channel availability
          below.
        </p>
      )}
    </section>
  );
}

export function NetworkInputs({
  inputs,
}: {
  inputs: NonNullable<AgentInputInspection["networkInputs"]>;
}) {
  const [search, setSearch] = useState("");
  const [nonzero, setNonzero] = useState(false);
  const [group, setGroup] = useState("");
  const groups = [...new Set(inputs.names.map(featureGroup))];
  const query = search.trim().toLowerCase().replaceAll(" ", "_");
  const features = inputs.names
    .map((name, i) => ({ name, value: inputs.values[i] }))
    .filter(
      ({ name, value }) =>
        (!group || featureGroup(name) === group) &&
        name.toLowerCase().includes(query) &&
        (!nonzero || value !== 0),
    );
  return (
    <section id="network-inputs" className={`panel ${styles.network}`}>
      <div className={ui.line}>
        <div>
          <h2>
            <BrainCircuit size={18} /> Network inputs
          </h2>
          <p>
            Last decision at step {inputs.tick.toLocaleString()} ·{" "}
            {features.length} of {inputs.names.length} values after
            preprocessing
          </p>
        </div>
        <div className={ui.actions}>
          <label>
            <input
              type="checkbox"
              checked={nonzero}
              onChange={(e) => setNonzero(e.target.checked)}
            />{" "}
            Non-zero only
          </label>
          <select
            aria-label="Network input group"
            value={group}
            onChange={(e) => setGroup(e.target.value)}
          >
            <option value="">All groups</option>
            {groups.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
          <label className={ui.search}>
            <Search size={15} />
            <input
              type="search"
              placeholder="Find a network input…"
              aria-label="Search network inputs"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
        </div>
      </div>
      {features.length ? (
        <dl tabIndex={0} aria-label="Last network input values">
          {features.map(({ name, value }, i) => (
            <div key={i} title={name + " = " + value}>
              <dt>{name.replaceAll("_", " ")}</dt>
              <dd data-zero={value === 0}>
                {Number.isFinite(value) ? Number(value.toPrecision(4)) : "—"}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className={ui.empty}>No matching network inputs.</p>
      )}
    </section>
  );
}

export function InputChannels({
  frame,
  config,
  embedded,
}: {
  frame?: AgentInputInspection;
  config?: AgentInputConfig;
  embedded: boolean;
}) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [filter, setFilter] = useState("");
  const channels = inspectChannels(frame, config).filter(
    (c) => !embedded || c.sample,
  );
  const query = search.trim().toLowerCase();
  const shown = channels.filter(
    (c) =>
      (!category || c.group === category) &&
      (!filter || c.status === filter) &&
      c.search.includes(query),
  );
  const statuses = [...new Set(channels.map((c) => c.status))];
  return (
    <section className={`panel ${styles.channels}`}>
      <div className={ui.line}>
        <div>
          <h2>
            Input channels · {shown.length} / {channels.length}
          </h2>
          {!embedded && (
            <p>
              {config
                ? `${channels.filter((c) => c.setting?.enabled).length} enabled for this run. Change the profile when creating a new run.`
                : frame
                  ? "Channels absent from this frame are marked missing."
                  : "Browse the full catalog. Connect an agent to see live values."}
            </p>
          )}
        </div>
        <div className={ui.actions}>
          <label className={ui.search}>
            <Search size={15} />
            <input
              type="search"
              placeholder="Find a channel or field…"
              aria-label="Search input channels"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <select
            aria-label="Input category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">All categories</option>
            {channelGroups
              .filter((group) => channels.some((c) => c.group === group))
              .map((group) => (
                <option key={group}>{group}</option>
              ))}
          </select>
          {(statuses.length > 1 || filter) && (
            <select
              aria-label="Channel status"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="">All statuses</option>
              {[...new Set([...statuses, ...(filter ? [filter] : [])])].map(
                (status) => (
                  <option key={status} value={status}>
                    {status[0].toUpperCase() + status.slice(1)} (
                    {channels.filter((c) => c.status === status).length})
                  </option>
                ),
              )}
            </select>
          )}
        </div>
      </div>
      {!shown.length && (
        <div className={ui.empty} role="status">
          <p>
            {channels.length
              ? "No matching channels."
              : "No input channels enabled."}
          </p>
          {channels.length > 0 && (
            <button
              className="secondary"
              onClick={() => {
                setSearch("");
                setCategory("");
                setFilter("");
              }}
            >
              Clear filters
            </button>
          )}
        </div>
      )}
      {channelGroups.map((group) => {
        const entries = shown.filter((c) => c.group === group);
        return (
          entries.length > 0 && (
            <div key={group}>
              <h3 className={styles.group}>
                {group} · {entries.length}
              </h3>
              <div className={styles.channelGrid}>
                {entries.map((channel) => (
                  <Channel key={channel.id} channel={channel} />
                ))}
              </div>
            </div>
          )
        );
      })}
    </section>
  );
}

function compactMedia(id: string, data: InputValue) {
  if (!isObject(data)) return data;
  const omitted = "Media bytes omitted. Export inputs to inspect.";
  if ((id === "vision.rgb" || id === "audio.capture") && isObject(data.frame))
    return { ...data, frame: { ...data.frame, data: omitted } };
  if (id === "audio.pcm" && data.data != null)
    return { ...data, data: omitted };
  return data;
}

function Channel({ channel }: { channel: ChannelInfo }) {
  const [open, setOpen] = useState(false);
  const [raw, setRaw] = useState(false);
  const { id, label, status, setting, fields, sample } = channel;
  const values =
    sample?.status === "ready" && isObject(sample.data)
      ? sample.data
      : undefined;
  return (
    <details
      className={styles.channel}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        <div>
          <strong>{label}</strong>
          <small>
            {sample
              ? sampleSummary(id, sample)
              : status === "disabled"
                ? "Off for this run"
                : status === "waiting"
                  ? "Waiting for a frame"
                  : status === "missing"
                    ? "No sample received"
                    : fields.join(" · ")}
          </small>
        </div>
        {status === "catalog" ? (
          <span className={styles.default}>
            {channel.defaultOn ? "Default" : "Opt-in"}
          </span>
        ) : (
          <Badge status={status} />
        )}
        <ChevronDown size={15} />
      </summary>
      {open && (
        <div className={styles.sample}>
          <p>
            <code>{id}</code> · {sample?.source ?? channel.source} ·{" "}
            {setting?.intervalMs ?? channel.defaultIntervalMs} ms interval
            {sample && (
              <>
                {" "}
                · {new Date(sample.sampledAt).toLocaleTimeString()}{" "}
                {sample.durationMs != null &&
                  ` · ${sample.durationMs.toFixed(2)} ms`}
              </>
            )}
          </p>
          {channel.description && <p>{channel.description}</p>}
          <dl>
            {fields.map((field) => {
              const present = values && Object.hasOwn(values, field);
              const disabled =
                status === "disabled" ||
                (setting?.fields && !setting.fields.includes(field));
              return (
                <div key={field}>
                  <dt>{field}</dt>
                  <dd>
                    {present
                      ? formatField(field, values[field])
                      : disabled
                        ? "Off"
                        : status === "catalog"
                          ? "—"
                          : "No sample"}
                  </dd>
                </div>
              );
            })}
          </dl>
          {sample?.data != null && (
            <details onToggle={(event) => setRaw(event.currentTarget.open)}>
              <summary>Raw sample</summary>
              {raw && (
                <pre>
                  {JSON.stringify(compactMedia(id, sample.data), null, 2)}
                </pre>
              )}
            </details>
          )}
        </div>
      )}
    </details>
  );
}
