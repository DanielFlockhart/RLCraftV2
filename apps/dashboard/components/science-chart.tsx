"use client";
import {
  Bar,
  Line,
  ComposedChart,
  CartesianGrid,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type {
  Analysis,
  Point,
  Report,
} from "../../../packages/core/src/analytics";
import styles from "./data-science.module.css";

export const label = (s: string) =>
  s
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ")
    .replace(/^./, (v) => v.toUpperCase());
export function format(v: unknown): string {
  if (v == null) return "—";
  if (typeof v === "number")
    return v.toLocaleString("en-GB", { maximumFractionDigits: 4 });
  return String(v);
}
const colors = [
  "#78e5ab",
  "#8dbffa",
  "#ffbc78",
  "#d2a4ff",
  "#ff8897",
  "#57d1db",
  "#e7db81",
  "#adc399",
];
const short = (x: string | number) =>
  typeof x === "string" && x.length > 14 ? x.slice(0, 11) + "…" : format(x);
type Props = {
  q: Analysis;
  r: Report;
  pick: (p: Point) => void;
  pair: (a: string, b: string) => void;
};
export function ScienceChart({ q, r, pick, pair }: Props) {
  const { points, matrix } = r;
  const names = [...new Set(points.map((p) => p.series))];
  const scatter = q.chart === "scatter";
  const grouped = new Map<string | number, Record<string, string | number>>();
  for (const p of points) {
    const item = grouped.get(p.x) ?? { x: p.x };
    item["y" + names.indexOf(p.series)] = p.value;
    grouped.set(p.x, item);
  }
  if (q.chart === "heatmap" && matrix.length) {
    const axes = [...new Set(matrix.map((cell) => cell.a))],
      w = 72,
      h = 36;
    return (
      <svg
        viewBox={`0 0 ${155 + axes.length * w} ${105 + axes.length * h}`}
        className={styles.plot}
      >
        {axes.map((a, i) => (
          <g key={a} fill="#bbcec4" fontSize="10">
            <text x="145" y={112 + i * h} textAnchor="end">
              {short(label(a))}
            </text>
            <text transform={`translate(${180 + i * w} 83) rotate(-42)`}>
              {short(label(a))}
            </text>
          </g>
        ))}
        {matrix.map(({ a, b, r: v }) => (
          <g
            key={a + "-" + b}
            transform={`translate(${150 + axes.indexOf(b) * w},${90 + axes.indexOf(a) * h})`}
            onClick={() => pair(a, b)}
            style={{ cursor: "pointer" }}
          >
            <title>
              {label(a)} × {label(b)} · Pearson {format(v)}
            </title>
            <rect
              width={w - 3}
              height={h - 3}
              rx="3"
              fill={(v ?? 0) < 0 ? "#ff927d" : "#61dbb0"}
              opacity={0.07 + Math.abs(v ?? 0) * 0.66}
            />
            <text
              fill="white"
              fontSize="12"
              x={w / 2}
              y="21"
              textAnchor="middle"
            >
              {v?.toFixed(2) ?? "—"}
            </text>
          </g>
        ))}
      </svg>
    );
  }
  if (!points.length)
    return (
      <div className={styles.empty}>
        No matching measurements. Try another metric or clear the filters.
      </div>
    );
  if (q.chart === "box" && r.stats) {
    const { min, max } = r.stats;
    const x = (v: number) => 175 + (520 * (v - min)) / (max - min || 1);
    return (
      <svg
        className={styles.plot}
        viewBox={`0 0 800 ${points.length * 34 + 36}`}
      >
        {points.map((p, i) => {
          const b = p.box!;
          return (
            <g
              key={i}
              transform={`translate(0,${i * 34 + 16})`}
              fill="#bbcec4"
              fontSize="12"
              onClick={() => pick(p)}
              style={{ cursor: "pointer" }}
            >
              <title>
                {p.series} · {p.x} · Min / Q1 / median / Q3 / max ·{" "}
                {[b.min, b.q1, b.median, b.q3, b.max].map(format).join(" / ")}
              </title>
              <text x="2" y="4">
                {short(p.x)} {p.series !== "All" ? short(p.series) : ""}
              </text>
              <path
                d={`M${x(b.min)},-6 v12 m0,-6 H${x(b.max)} m0,-6 v12`}
                stroke="#7aada0"
              />
              <rect
                x={x(b.q1)}
                y="-9"
                width={Math.max(2, x(b.q3) - x(b.q1))}
                height="18"
                fill="#29996b"
              />
              <path
                d={`M${x(b.median)},-10 v20`}
                stroke="white"
                strokeWidth="2"
              />
              <text x="710" y="4">
                {format(b.median)}
              </text>
            </g>
          );
        })}
      </svg>
    );
  }
  const visible = names.slice(0, 8);
  const tick = (v: string | number) =>
    q.chart !== "histogram" && q.x === "at" && typeof v === "number"
      ? new Date(v).toLocaleString("en-GB")
      : short(v);
  return (
    <>
      <div style={{ height: 305 }}>
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <ComposedChart
            data={[...grouped.values()]}
            margin={{ top: 15, bottom: 16, right: 28, left: 4 }}
          >
            <CartesianGrid stroke="#293b34" vertical={false} />
            <XAxis
              type={scatter ? "number" : "category"}
              dataKey="x"
              tickFormatter={tick}
              tick={{ fill: "#9ab1a4", fontSize: 10 }}
              minTickGap={24}
              domain={["auto", "auto"]}
              tickLine={false}
            />
            <YAxis
              width={78}
              tickFormatter={short}
              tick={{ fill: "#9ab1a4", fontSize: 10 }}
              axisLine={false}
              tickLine={false}
              domain={q.chart === "line" ? ["auto", "auto"] : undefined}
            />
            <Tooltip
              cursor={{ fill: "#a0ffcc0b", stroke: "#669080" }}
              contentStyle={{
                background: "#12221c",
                border: "1px solid #334b40",
                borderRadius: 6,
              }}
              formatter={(v) => format(v)}
              labelFormatter={(v) =>
                tick(typeof v === "number" ? v : String(v))
              }
            />
            {visible.map((name, i) => {
              const dataKey = "y" + i,
                color = colors[i];
              const props = {
                dataKey,
                name: name === "All" ? label(q.y) : name,
                fill: color,
                isAnimationActive: false,
              };
              const click = (entry: any) => {
                if (!entry) return;
                const point = points.find(
                  (p) =>
                    p.series === name && p.x === (entry.payload?.x ?? entry.x),
                );
                if (point) pick(point);
              };
              if (scatter)
                return (
                  <Scatter
                    key={name}
                    {...props}
                    data={points
                      .filter((p) => p.series === name)
                      .map((p) => ({ x: p.x, [dataKey]: p.value }))}
                    onClick={click}
                  />
                );
              if (q.chart === "line")
                return (
                  <Line
                    key={name}
                    {...props}
                    stroke={color}
                    strokeWidth={2.2}
                    connectNulls
                    dot={points.length < 50}
                    activeDot={{
                      r: 6,
                      onClick: (a, b) => click((a as any)?.payload ? a : b),
                    }}
                  />
                );
              return (
                <Bar
                  key={name}
                  {...props}
                  maxBarSize={52}
                  radius={[3, 3, 0, 0]}
                  onClick={click}
                />
              );
            })}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className={styles.row}>
        {visible.map((name, i) => (
          <span key={name} style={{ color: colors[i] }}>
            ● {name === "All" ? label(q.y) : name}
          </span>
        ))}
        {names.length > 8 && (
          <span>First 8 series shown · narrow filters for more</span>
        )}
      </div>
    </>
  );
}
