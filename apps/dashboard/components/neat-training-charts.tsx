"use client";

import type { ReactNode } from "react";
import {
  CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";

export type NeatChartPoint = { point: number; label: number; value: number | null };
export type NeatChartSeries = {
  points: NeatChartPoint[];
  axis: "Trial" | "Generation" | "Sample";
  boundaries?: Array<{ x: number; label: string }>;
  emptyMessage?: string;
};
export type NeatExtraChart = {
  title: string;
  description: string;
  label: string;
  color: string;
  series: NeatChartSeries;
  suffix?: string;
};

export function neatChartSeries<T>(
  rows: T[], axis: NeatChartSeries["axis"],
  label: (row: T) => number, value: (row: T) => number | null | undefined,
  boundaries?: NeatChartSeries["boundaries"],
): NeatChartSeries {
  return {
    axis,
    points: rows.map((row, index) => ({ point: index + 1, label: label(row), value: value(row) ?? null })),
    ...(boundaries ? { boundaries } : {}),
  };
}

function MetricCard({ title, description, label, color, series, suffix = "" }: NeatExtraChart) {
  const rows = series.points;
  return <div className="neat-chart-card">
    <h4>{title}</h4>
    <p>{description}</p>
    {rows.some((row) => row.value !== null) ? <div className="chart">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 10, right: 12, left: -18, bottom: 0 }}>
          <CartesianGrid stroke="#25332f" vertical={false} strokeDasharray="3 5" />
          <XAxis dataKey="point" stroke="#788b82" fontSize={10}
            tickFormatter={(point) => String(rows[Number(point) - 1]?.label ?? point)} />
          <YAxis stroke="#788b82" fontSize={10} />
          <Tooltip
            contentStyle={{ background: "#17231d", border: "1px solid #35483c", borderRadius: 8, fontSize: 12 }}
            labelFormatter={(point) => `${series.axis} ${rows[Number(point) - 1]?.label ?? point}`}
            formatter={(value) => [`${Number(value).toFixed(2)}${suffix}`, label]}
          />
          {series.boundaries?.map((boundary) => <ReferenceLine key={`${boundary.x}-${boundary.label}`}
            x={boundary.x} stroke="#aab8ad" strokeDasharray="4 4"
            label={{ value: boundary.label, fill: "#cbd8cf", fontSize: 10 }} />)}
          <Line dataKey="value" name={label} type="monotone" stroke={color} strokeWidth={2}
            dot={{ r: 2 }} isAnimationActive={false} connectNulls={false} />
        </LineChart>
      </ResponsiveContainer>
    </div> : <div className="chart-empty">{series.emptyMessage ?? `Waiting for ${title.toLowerCase()}…`}</div>}
  </div>;
}

/** Standard NEAT history cards. Stage-specific charts can be added without
 * changing the shared trial, reward, fitness, and species presentation. */
export function NeatTrainingCharts({
  outcome, reward, fitness, species, extras = [], children,
}: {
  outcome: { name: string; description: string; series: NeatChartSeries };
  reward: NeatChartSeries;
  fitness?: NeatChartSeries;
  species?: NeatChartSeries;
  extras?: NeatExtraChart[];
  children?: ReactNode;
}) {
  return <div className="neat-chart-grid">
    <MetricCard title={`Trial ${outcome.name} rate`} description={outcome.description}
      label={`${outcome.name} %`} color="#72e0ac" series={outcome.series} suffix="%" />
    <MetricCard title="Population reward" description="Mean reward in each completed trial episode"
      label="Mean reward" color="#e8b875" series={reward} />
    {fitness && <MetricCard title="Generation best fitness" description="Best genome in each completed NEAT generation"
      label="Best fitness" color="#b4a0f5" series={fitness} />}
    {species && <MetricCard title="Species history" description="Surviving species after each generation"
      label="Species" color="#79c9ef" series={species} />}
    {extras.map((chart) => <MetricCard key={chart.title} {...chart} />)}
    {children}
  </div>;
}
