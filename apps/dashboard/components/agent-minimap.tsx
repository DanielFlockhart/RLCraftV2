"use client";
import { useEffect, useRef, useState } from "react";
import { Crosshair, Maximize, Minus, Plus, X } from "lucide-react";
import type {
  AgentState,
  Run,
  TerrainFrame,
  TerrainLayer,
} from "@mlcraft/core";
import {
  legend,
  mapKey,
  mergeTerrain,
  readAtlas,
  saveAtlas,
  tileColor,
  worldKey,
  type Tiles,
} from "../lib/minimap";
import styles from "./agent-minimap.module.css";

type Target = { id: string; runId: string; username: string; world: string };
type Sample = Pick<TerrainFrame, "position" | "dimension" | "yaw"> & {
  world: string;
  at: number;
};
type Point = { x: number; z: number };

function useTerrain(roster: string, layer: TerrainLayer, follow: string) {
  const [atlas] = useState(readAtlas);
  const [samples, setSamples] = useState<Record<string, Sample | null>>({});
  useEffect(() => {
    const save = () => saveAtlas(atlas);
    window.addEventListener("pagehide", save);
    return () => {
      window.removeEventListener("pagehide", save);
      save();
    };
  }, [atlas]);
  useEffect(() => {
    const targets: Target[] = JSON.parse(roster);
    if (!targets.length) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>,
      cursor = 0;
    async function poll() {
      if (!document.hidden) {
        const batch = new Set<Target>();
        const tracked = targets.find((t) => t.id === follow);
        if (tracked) batch.add(tracked);
        // Bound requests even during large population runs.
        while (batch.size < Math.min(4, targets.length))
          batch.add(targets[cursor++ % targets.length]);
        await Promise.all(
          [...batch].map(async ({ id, runId, username, world }) => {
            let sample: Sample | null = null;
            try {
              const response = await fetch(
                "/api/control/runs/" +
                  runId +
                  "/agents/" +
                  username +
                  "/terrain/" +
                  layer,
                { cache: "no-store", signal: controller.signal },
              );
              if (!response.ok) throw Error("Terrain unavailable");
              const { frame }: { frame?: TerrainFrame } = await response.json();
              if (controller.signal.aborted) return;
              if (frame) {
                mergeTerrain(atlas, world, layer, frame);
                sample = {
                  world,
                  dimension: frame.dimension,
                  position: frame.position,
                  yaw: frame.yaw,
                  at: Date.now(),
                };
              }
            } catch {
              /* Keep the agent's snapshot coordinates available. */
            }
            if (!controller.signal.aborted)
              setSamples((old) => ({ ...old, [id]: sample }));
          }),
        );
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 1200);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [atlas, roster, layer, follow]);
  return { samples, atlas };
}

function draw(
  canvas: HTMLCanvasElement,
  tiles: Tiles | undefined,
  center: Point,
  scale: number,
  level?: number,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { clientWidth: w, clientHeight: h } = canvas;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.scale(dpr, dpr);
  const left = w / 2 - center.x * scale,
    top = h / 2 - center.z * scale;
  ctx.fillStyle = legend.Unexplored;
  ctx.fillRect(0, 0, w, h);
  const colors = new Map<string, string>();
  if (tiles)
    for (const tile of tiles.values()) {
      const x = Math.round(left + tile.x * scale),
        z = Math.round(top + tile.z * scale);
      if (x + scale < 0 || x > w || z + scale < 0 || z > h) continue;
      const width = Math.round(left + (tile.x + 1) * scale) - x,
        height = Math.round(top + (tile.z + 1) * scale) - z;
      if (!colors.has(tile.name)) colors.set(tile.name, tileColor(tile.name));
      ctx.fillStyle = colors.get(tile.name)!;
      ctx.fillRect(x, z, width, height);
      const north = tiles.get(tile.x + "," + (tile.z - 1));
      const slope = north ? Math.sign(tile.y - north.y) : 0;
      // Darken walls at foot level so a stone tunnel reads against stone walls.
      const wall = level !== undefined && tile.y >= level;
      if (wall || slope) {
        ctx.fillStyle = wall
          ? "#04091985"
          : slope > 0
            ? "#ffffff32"
            : "#00000033";
        ctx.fillRect(x, z, width, height);
      }
    }
  const step = 16 * scale * Math.max(1, Math.ceil(32 / (16 * scale)));
  ctx.fillStyle = "#d5eee818";
  for (let x = left % step; x < w; x += step)
    ctx.fillRect(Math.floor(x), 0, 1, h);
  for (let z = top % step; z < h; z += step)
    ctx.fillRect(0, Math.floor(z), w, 1);
}

export function AgentMinimap({
  agents,
  runs,
  onClose,
}: {
  agents: AgentState[];
  runs: Run[];
  onClose?: () => void;
}) {
  const inline = !onClose;
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 680, h: 410 });
  const [layer, setLayer] = useState<TerrainLayer>("surface");
  const [selected, setSelected] = useState("");
  const [follow, setFollow] = useState("");
  const [pan, setPan] = useState<Point>();
  const [zoom, setZoom] = useState<number>();
  const [hover, setHover] = useState<Point>();
  const drag = useRef<{ x: number; y: number; start: Point } | null>(null);
  const located = agents.flatMap((agent) => {
    const run = runs.find((r) => r.id === agent.runId);
    if (
      !run ||
      !agent.position ||
      !["active", "paused", "resetting"].includes(agent.status)
    )
      return [];
    const { id, runId, username, position } = agent;
    return [
      {
        id,
        runId,
        username,
        position,
        world: worldKey(run),
        label:
          run.spec.simulation?.agent?.name ??
          run.world?.levelName ??
          run.id.slice(0, 8),
      },
    ];
  });
  const roster = JSON.stringify(
    located.map(({ id, runId, username, world }) => ({
      id,
      runId,
      username,
      world,
    })),
  );
  const { samples, atlas } = useTerrain(roster, layer, follow);
  const markers = located.map((agent) => {
    const latest = samples[agent.id];
    const sample = latest?.world === agent.world ? latest : undefined;
    return {
      ...agent,
      dimension: sample?.dimension,
      yaw: sample?.yaw,
      position:
        sample && Date.now() - sample.at < 2500
          ? sample.position
          : agent.position,
    };
  });
  const focus = markers.find((m) => m.id === selected) ?? markers[0];
  useEffect(() => {
    if (inline && focus) setFollow(focus.id);
  }, [focus?.id, inline]);
  const level =
    layer === "underground" && focus ? Math.floor(focus.position.y) : undefined;
  const group = markers.filter(
    (m) =>
      m.world === focus.world &&
      m.dimension === focus.dimension &&
      (level === undefined || Math.floor(m.position.y) === level),
  );
  const tiles = focus?.dimension
    ? atlas.get(mapKey(focus.world, focus.dimension, layer, focus.position.y))
    : undefined;
  const xs = group.map((m) => m.position.x),
    zs = group.map((m) => m.position.z);
  const dx = group.length ? Math.max(...xs) - Math.min(...xs) : 0,
    dz = group.length ? Math.max(...zs) - Math.min(...zs) : 0;
  const tracked = group.find((m) => m.id === follow);
  const center =
    tracked?.position ??
    pan ??
    (group.length
      ? { x: Math.min(...xs) + dx / 2, z: Math.min(...zs) + dz / 2 }
      : { x: 0, z: 0 });
  const scale =
    zoom ??
    Math.min(
      10,
      size.w / ((tracked ? 0 : dx) + 24),
      size.h / ((tracked ? 0 : dz) + 24),
      Math.max(size.w, size.h) / 76,
    );
  function changeZoom(factor: number) {
    setZoom(Math.min(48, Math.max(Math.min(scale, 0.5), scale * factor)));
  }
  function fit() {
    setPan(undefined);
    setFollow("");
    setZoom(undefined);
  }
  function choose(id: string) {
    setSelected(id);
    setFollow(id);
    setPan(undefined);
    setZoom(undefined);
  }
  useEffect(() => {
    const modal = dialog.current,
      plot = canvas.current!;
    modal?.showModal();
    const observer = new ResizeObserver(() =>
      setSize({ w: plot.clientWidth, h: plot.clientHeight }),
    );
    observer.observe(plot);
    return () => {
      observer.disconnect();
      modal?.close();
    };
  }, []);
  useEffect(() => {
    if (!focus || (selected && focus.id !== selected)) {
      setSelected("");
      fit();
    }
  }, [focus?.id, selected]);
  useEffect(() => {
    if (canvas.current) draw(canvas.current, tiles, center, scale, level);
  }, [tiles, samples, size, center.x, center.z, scale, level]);
  const cursor = hover
    ? {
        x: Math.floor(center.x + (hover.x - size.w / 2) / scale),
        z: Math.floor(center.z + (hover.z - size.h / 2) / scale),
      }
    : undefined;
  const tile = cursor ? tiles?.get(cursor.x + "," + cursor.z) : undefined;
  const loading = focus && samples[focus.id] === undefined;
  const content = (
    <div className={styles.body}>
      <div className={styles.heading}>
        <div>
          <h2>{inline && focus ? focus.label : "Agent minimap"}</h2>
          <p>
            {focus
              ? [
                  inline ? "" : focus.label,
                  focus.dimension?.replaceAll("_", " ") ??
                    (loading ? "Locating agents…" : "Coordinates only"),
                  inline
                    ? `X ${focus.position.x.toFixed(1)} · Y ${focus.position.y.toFixed(1)} · Z ${focus.position.z.toFixed(1)}`
                    : group.length + " of " + located.length + " agents",
                  !inline && level !== undefined ? "Y " + level : "",
                ]
                  .filter(Boolean)
                  .join(" · ")
              : "Waiting for a connected Minecraft agent"}
          </p>
        </div>
        {onClose && (
          <button onClick={onClose} aria-label="Close minimap">
            <X size={18} />
          </button>
        )}
      </div>
      <div className={styles.toolbar}>
        <div className={styles.switcher}>
          {(["surface", "underground"] as const).map((mode) => (
            <button
              key={mode}
              aria-pressed={layer === mode}
              onClick={() => setLayer(mode)}
            >
              {mode === "surface" ? "Surface" : "Underground"}
            </button>
          ))}
        </div>
        <div className={styles.controls}>
          <button aria-label="Zoom out" onClick={() => changeZoom(1 / 1.5)}>
            <Minus size={16} />
          </button>
          <button aria-label="Zoom in" onClick={() => changeZoom(1.5)}>
            <Plus size={16} />
          </button>
          <button onClick={fit} title="Fit agents on this map">
            <Maximize size={14} /> Fit
          </button>
          <button
            disabled={!focus}
            aria-pressed={!!tracked}
            onClick={() => (tracked ? fit() : choose(focus.id))}
          >
            <Crosshair size={14} /> Follow
          </button>
        </div>
      </div>
      <div className={styles.plot}>
        <canvas
          ref={canvas}
          role="img"
          aria-label="Top-down terrain and agent positions. North is negative Z."
          tabIndex={0}
          onWheel={(e) => changeZoom(e.deltaY > 0 ? 1 / 1.2 : 1.2)}
          onKeyDown={(e) => {
            const delta: Record<string, number[]> = {
              ArrowLeft: [-1, 0],
              ArrowRight: [1, 0],
              ArrowUp: [0, -1],
              ArrowDown: [0, 1],
            };
            if (delta[e.key]) {
              e.preventDefault();
              const [x, z] = delta[e.key];
              setFollow("");
              setPan({
                x: center.x + (x * 48) / scale,
                z: center.z + (z * 48) / scale,
              });
            }
          }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { x: e.clientX, y: e.clientY, start: center };
          }}
          onPointerMove={(e) => {
            setHover({ x: e.nativeEvent.offsetX, z: e.nativeEvent.offsetY });
            if (!drag.current) return;
            const { x, y, start } = drag.current;
            setPan({
              x: start.x - (e.clientX - x) / scale,
              z: start.z - (e.clientY - y) / scale,
            });
            setFollow("");
            setZoom(scale);
          }}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
          onPointerLeave={() => setHover(undefined)}
        />
        {group.map((m) => (
          <button
            key={m.id}
            className={styles.marker}
            title={"Follow " + m.username}
            aria-label={"Follow " + m.username}
            data-active={m.id === focus.id}
            style={{
              left: size.w / 2 + (m.position.x - center.x) * scale,
              top: size.h / 2 + (m.position.z - center.z) * scale,
            }}
            onClick={() => choose(m.id)}
          >
            {m.yaw === undefined ? (
              <i />
            ) : (
              <svg
                viewBox="0 0 24 24"
                style={{ transform: "rotate(" + -m.yaw + "rad)" }}
              >
                <path d="M12 2 21 21 12 17 3 21Z" />
              </svg>
            )}
            <span>{m.username}</span>
          </button>
        ))}
        <span className={styles.north}>↑ N</span>
        <span className={styles.readout}>
          {cursor
            ? (tile
                ? tile.name === "air"
                  ? "No floor"
                  : tile.name.replaceAll("_", " ") + " · Y " + tile.y
                : "Unexplored") +
              " · X " +
              cursor.x +
              " Z " +
              cursor.z
            : "Drag to pan · Scroll to zoom"}
        </span>
        {!focus && (
          <p className={styles.empty}>
            No connected agents have reported a position yet.
          </p>
        )}
      </div>
      <div className={styles.legend}>
        {Object.entries(legend).map(([name, color]) => (
          <span key={name}>
            <i style={{ backgroundColor: color }} />
            {name}
          </span>
        ))}
      </div>
      {focus && (
        <p className={styles.note}>
          {!focus.dimension
            ? loading
              ? "Loading terrain…"
              : "Terrain unavailable for this agent. Showing its reported position."
            : !tiles?.size
              ? "Waiting for loaded chunks…"
              : layer === "surface"
                ? "Highest block in each explored column. Select an agent to follow it."
                : "Slice at the selected agent’s feet. Dark blocks mark walls. Floors are visible up to 12 blocks below."}
        </p>
      )}
      {!inline && (
        <div className={styles.list}>
          {markers.map((m) => (
            <button
              key={m.id}
              aria-pressed={m.id === tracked?.id}
              onClick={() => choose(m.id)}
            >
              <strong>{m.username}</strong>
              <span>
                {m.label} ·{" "}
                {m.dimension?.replaceAll("_", " ") ??
                  (samples[m.id] === null ? "Coordinates only" : "Locating…")}
              </span>
              <span>
                X {m.position.x.toFixed(1)} · Y {m.position.y.toFixed(1)} · Z{" "}
                {m.position.z.toFixed(1)}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
  if (!onClose)
    return (
      <section aria-label="Simulation minimap" className={styles.inline}>
        {content}
      </section>
    );
  return (
    <dialog
      className={styles.dialog}
      ref={dialog}
      aria-label="Agent minimap"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      {content}
    </dialog>
  );
}
