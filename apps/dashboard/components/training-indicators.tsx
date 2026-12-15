import { CheckCircle2 } from "lucide-react";
import type { Progress } from "../lib/training-progress";
import styles from "./training-stages.module.css";

export const statusLabels = {
  running: "Training",
  paused: "Paused",
  pausing: "Pausing",
  queued: "Queued",
  cancelled: "Cancelled",
  failed: "Failed",
  interrupted: "Interrupted",
  completed: "Completed",
  ready: "Ready",
  offline: "Offline",
  loading: "Loading",
  unavailable: "Unavailable",
};
const percent = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: 1,
});
export function metricText(metric: NonNullable<Progress["metric"]>) {
  return metric.value ?? percent.format(metric.rate);
}

export function Status({ progress }: { progress: Progress }) {
  const { status, detail } = progress;
  return (
    <span
      className={styles.status}
      data-status={status}
      data-evidence={progress.label}
    >
      {status === "completed" ? <CheckCircle2 size={13} /> : <i />}
      {progress.label ??
        (status === "running" && detail === "Dataset import"
          ? "Importing"
          : statusLabels[status])}
    </span>
  );
}

export function Score({ progress }: { progress: Progress }) {
  const { metric } = progress;
  return (
    <div className={styles.score}>
      <div>
        <span>{metric?.label ?? "Performance"}</span>
        <strong>{metric ? metricText(metric) : "—"}</strong>
      </div>
      <div className={styles.track} aria-hidden="true">
        {metric && (
          <span
            style={{
              width: Math.min(100, Math.max(0, metric.rate * 100)) + "%",
            }}
          />
        )}
      </div>
    </div>
  );
}
