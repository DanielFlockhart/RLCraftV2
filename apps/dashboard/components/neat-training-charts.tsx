"use client";

import { memo, useState, type ReactNode } from "react";
import {
  CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";

export type NeatChartPoint = {
  point: number;
  label: number;
  value: number | null;
  firstLabel?: number;
  weight?: number;
};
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
  weight?: (row: T) => number,
): NeatChartSeries {
  return {
    axis,
    points: rows.map((row, index) => ({
      point: index + 1, label: label(row), value: value(row) ?? null, weight: weight?.(row),
    })),
    ...(boundaries ? { boundaries } : {}),
  };
}

function MetricCard({
  title, description, label, color, series, suffix = "", controls, hideDots = false,
}: NeatExtraChart & { controls?: ReactNode; hideDots?: boolean }) {
  const rows = series.points;
  return <div className="neat-chart-card">
    <div className="neat-chart-heading">
      <h4>{title}</h4>
      {controls}
    </div>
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
            labelFormatter={(point) => {
              const row = rows[Number(point) - 1];
              if (row?.firstLabel !== undefined && row.firstLabel !== row.label)
                return `${series.axis}s ${row.firstLabel.toLocaleString()}–${row.label.toLocaleString()}`;
              return `${series.axis} ${row?.label ?? point}`;
            }}
            formatter={(value) => [`${Number(value).toFixed(2)}${suffix}`, label]}
          />
          {series.boundaries?.map((boundary) => <ReferenceLine key={`${boundary.x}-${boundary.label}`}
            x={boundary.x} stroke="#aab8ad" strokeDasharray="4 4"
            label={{ value: boundary.label, fill: "#cbd8cf", fontSize: 10 }} />)}
          <Line dataKey="value" name={label} type="monotone" stroke={color} strokeWidth={2}
            dot={hideDots ? false : { r: 2 }} isAnimationActive={false} connectNulls={false} />
        </LineChart>
      </ResponsiveContainer>
    </div> : <div className="chart-empty">{series.emptyMessage ?? `Waiting for ${title.toLowerCase()}…`}</div>}
  </div>;
}

const trialPointLimit = 100;

function groupTrials(points: NeatChartPoint[], trialsPerPoint: number): NeatChartPoint[] {
  const groups: NeatChartPoint[] = [];
  for (let start = 0; start < points.length; start += trialsPerPoint) {
    const end = Math.min(start + trialsPerPoint, points.length);
    let total = 0;
    let totalWeight = 0;
    for (let index = start; index < end; index++) {
      const { value, weight = 1 } = points[index];
      if (value === null) continue;
      total += value * weight;
      totalWeight += weight;
    }
    groups.push({
      point: groups.length + 1,
      firstLabel: points[start].label,
      label: points[end - 1].label,
      value: totalWeight ? total / totalWeight : null,
    });
  }
  return groups;
}

const TrialMetricCard = memo(function TrialMetricCard({ series, overviewLabel, ...card }:
  NeatExtraChart & { overviewLabel?: string }) {
  const [view, setView] = useState("overview");
  if (!overviewLabel || series.points.length <= trialPointLimit) return <MetricCard {...card} series={series} />;

  const overview = view === "overview";
  const trialsPerPoint = Math.ceil(series.points.length / trialPointLimit);
  const points = overview
    ? groupTrials(series.points, trialsPerPoint)
    : series.points.slice(-trialPointLimit).map((row, index) => ({ ...row, point: index + 1 }));

  return <MetricCard {...card}
    description={overview ? `${overviewLabel} across up to ${trialsPerPoint.toLocaleString()} completed trials per point` : card.description}
    series={{ ...series, points }} hideDots={overview}
    controls={<select aria-label={`${card.title} view`} value={view} onChange={(event) => setView(event.target.value)}>
      <option value="overview">Overview</option>
      <option value="recent">Last {trialPointLimit} trials</option>
    </select>}
  />;
});

/** Standard NEAT history cards. Stage-specific charts can be added without
 * changing the shared trial, reward, fitness, and species presentation. */
export function NeatTrainingCharts({
  outcome, reward, condenseReward = false, fitness, species, extras = [], children,
}: {
  outcome: { name: string; description: string; series: NeatChartSeries; overviewLabel?: string };
  reward: NeatChartSeries;
  condenseReward?: boolean;
  fitness?: NeatChartSeries;
  species?: NeatChartSeries;
  extras?: NeatExtraChart[];
  children?: ReactNode;
}) {
  return <div className="neat-chart-grid">
    <TrialMetricCard title={`Trial ${outcome.name} rate`} description={outcome.description}
      label={`${outcome.name} %`} color="#72e0ac" series={outcome.series} suffix="%"
      overviewLabel={outcome.overviewLabel} />
    <TrialMetricCard title="Population reward" description="Mean reward in each completed trial episode"
      label="Mean reward" color="#e8b875" series={reward} overviewLabel={condenseReward ? "Mean reward" : undefined} />
    {fitness && <MetricCard title="Generation best fitness" description="Best genome in each completed NEAT generation"
      label="Best fitness" color="#b4a0f5" series={fitness} />}
    {species && <MetricCard title="Species history" description="Surviving species after each generation"
      label="Species" color="#79c9ef" series={species} />}
    {extras.map((chart) => <MetricCard key={chart.title} {...chart} />)}
    {children}
  </div>;
}
