"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpRight,
  Box,
  Database,
  Eye,
  FlaskConical,
  Layers3,
  Play,
  Square,
} from "lucide-react";

type Job = {
  id: string;
  kind: "dataset" | "model";
  status: string;
  createdAt: number;
  datasetId?: string;
  error?: string;
  logs: string[];
};
type Metrics = {
  test: {
    foreground_mean_iou: number | null;
    classes: Record<
      string,
      {
        iou: number | null;
        precision: number | null;
        recall: number | null;
        support_pixels: number;
      }
    >;
  };
};
const percent = (value: number | null) =>
  value == null ? "—" : `${(value * 100).toFixed(1)}%`;

export function SegmentationTraining({ online }: { online: boolean }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [error, setError] = useState("");
  const [pollError, setPollError] = useState("");
  const [datasetId, setDatasetId] = useState("");
  const [train, setTrain] = useState(200);
  const [validation, setValidation] = useState(50);
  const [test, setTest] = useState(50);
  const [epochs, setEpochs] = useState(5);
  const [batchSize, setBatchSize] = useState(4);
  const [device, setDevice] = useState("cpu");
  const [busy, setBusy] = useState(false);
  const [reportId, setReportId] = useState("");
  const [report, setReport] = useState<Metrics>();

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/control/segmentation", {
        cache: "no-store",
      });
      if (!res.ok)
        throw new Error(
          "Could not load segmentation jobs. Check that the control service is up to date.",
        );
      setJobs((await res.json()).jobs);
      setPollError("");
    } catch (e) {
      setPollError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 3000);
    return () => clearInterval(timer);
  }, [refresh]);

  async function start(route: string, body: object) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/control/segmentation/${route}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = await res.json();
      if (!res.ok)
        throw new Error(result.message ?? result.error ?? "Request failed");
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function showReport(id: string) {
    if (reportId === id) {
      setReportId("");
      return;
    }
    try {
      const res = await fetch(
        `/api/control/segmentation/${id}/artifacts/evaluation.json`,
      );
      if (!res.ok) throw new Error("Evaluation unavailable");
      setReport(await res.json());
      setReportId(id);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const running = jobs.some((job) => job.status === "running");
  const datasets = jobs.filter(
    (job) => job.kind === "dataset" && job.status === "completed",
  );
  const models = jobs.filter(
    (job) => job.kind === "model" && job.status === "completed",
  );
  const blocked = !online || busy || running || Boolean(pollError);

  return (
    <div className="segmentation-page">
      <section className="panel segmentation-overview">
        <div className="segmentation-overview-main">
          <div className="segmentation-icon">
            <Eye size={22} aria-hidden="true" />
          </div>
          <div>
            <span className="segmentation-kicker">
              PHASE 2B0 · SUPERVISED LEARNING
            </span>
            <h3>Mob segmentation</h3>
            <p>
              Train a visual model to recognize mobs in Minecraft frames. Start
              with a labelled dataset, then train and evaluate a model.
            </p>
            <div
              className="segmentation-tags"
              aria-label="Supported mob classes"
            >
              {[
                "Creeper",
                "Zombie",
                "Skeleton",
                "Spider",
                "Cow",
                "Pig",
                "Sheep",
              ].map((name) => (
                <span key={name}>{name}</span>
              ))}
            </div>
          </div>
        </div>
        <div className="segmentation-overview-meta">
          <div>
            <span>DATASETS</span>
            <strong>{datasets.length}</strong>
            <small>ready to train</small>
          </div>
          <div>
            <span>MODELS</span>
            <strong>{models.length}</strong>
            <small>completed</small>
          </div>
          <div>
            <span>INPUT</span>
            <strong>256 × 192</strong>
            <small>RGB frames</small>
          </div>
        </div>
      </section>

      {(error || pollError) && (
        <div className="notice error" role="alert">
          {error || pollError}
        </div>
      )}
      {!online && (
        <div className="notice" role="status">
          The control service is offline. Connect it to start an import or
          training job.
        </div>
      )}
      {running && (
        <div className="segmentation-running" role="status">
          <span className="dot live" /> A segmentation job is running. You can
          follow its progress below.
        </div>
      )}

      <div className="segmentation-workflow">
        <section className="panel segmentation-card">
          <div className="segmentation-card-header">
            <span className="segmentation-step">01</span>
            <div>
              <span className="segmentation-kicker">PREPARE DATA</span>
              <h3>Import dataset</h3>
              <p>Choose how many images to import from each source split.</p>
            </div>
          </div>
          <div className="segmentation-source">
            <Database size={17} aria-hidden="true" />
            <div>
              <strong>Minecraft Mobs</strong>
              <span>Hugging Face · Java 1.21.11 · CC BY-NC 4.0</span>
            </div>
            <a
              href="https://huggingface.co/datasets/OlleOltorp/minecraft-mobs"
              target="_blank"
              rel="noreferrer"
              aria-label="Open Minecraft Mobs dataset on Hugging Face"
            >
              <ArrowUpRight size={16} />
            </a>
          </div>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void start("datasets", { train, validation, test });
            }}
          >
            <div className="segmentation-fields segmentation-splits">
              <label>
                Training images
                <input
                  type="number"
                  min={1}
                  max={39158}
                  required
                  value={train}
                  onChange={(e) => setTrain(Number(e.target.value))}
                />
              </label>
              <label>
                Validation images
                <input
                  type="number"
                  min={1}
                  max={5120}
                  required
                  value={validation}
                  onChange={(e) => setValidation(Number(e.target.value))}
                />
              </label>
              <label>
                Test images
                <input
                  type="number"
                  min={1}
                  max={5583}
                  required
                  value={test}
                  onChange={(e) => setTest(Number(e.target.value))}
                />
              </label>
            </div>
            <p className="segmentation-help">
              The source’s location-based splits are preserved. Small imports
              are useful for testing the workflow.
            </p>
            <div className="segmentation-card-footer">
              <span>
                {(train + validation + test).toLocaleString()} images requested
              </span>
              <button type="submit" className="primary" disabled={blocked}>
                <ArrowDownToLine size={15} /> Import images
              </button>
            </div>
          </form>
        </section>

        <section className="panel segmentation-card">
          <div className="segmentation-card-header">
            <span className="segmentation-step">02</span>
            <div>
              <span className="segmentation-kicker">TRAIN & EVALUATE</span>
              <h3>Train a model</h3>
              <p>Select an imported dataset and configure your training run.</p>
            </div>
          </div>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void start("models", { datasetId, epochs, batchSize, device });
            }}
          >
            <div className="segmentation-fields segmentation-model-fields">
              <label className="segmentation-full">
                Training dataset
                <select
                  required
                  value={datasetId}
                  onChange={(e) => setDatasetId(e.target.value)}
                >
                  <option value="">
                    {datasets.length
                      ? "Select a completed dataset"
                      : "Import a dataset to get started"}
                  </option>
                  {datasets.map((job) => (
                    <option value={job.id} key={job.id}>
                      {new Date(job.createdAt).toLocaleString()} ·{" "}
                      {job.id.slice(0, 8)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Epochs
                <input
                  type="number"
                  min={1}
                  max={1000}
                  required
                  value={epochs}
                  onChange={(e) => setEpochs(Number(e.target.value))}
                />
              </label>
              <label>
                Batch size
                <input
                  type="number"
                  min={1}
                  max={32}
                  required
                  value={batchSize}
                  onChange={(e) => setBatchSize(Number(e.target.value))}
                />
              </label>
              <label>
                Device
                <select
                  value={device}
                  onChange={(e) => setDevice(e.target.value)}
                >
                  <option value="cpu">CPU</option>
                  <option value="cuda">CUDA</option>
                </select>
              </label>
            </div>
            <p className="segmentation-help">
              The best checkpoint is selected using validation foreground IoU,
              then evaluated on the test split.
            </p>
            <div className="segmentation-card-footer">
              <span>
                {datasets.length
                  ? `${datasets.length} dataset${datasets.length === 1 ? "" : "s"} available`
                  : "A completed dataset is required"}
              </span>
              <button
                type="submit"
                className="primary"
                disabled={blocked || !datasetId}
              >
                <Play size={15} /> Train model
              </button>
            </div>
          </form>
        </section>
      </div>

      <details className="segmentation-notes panel">
        <summary>Dataset and setup notes</summary>
        <div>
          <p>
            The source uses Minecraft 1.21.11; evaluate on labelled local 1.18.1
            frames before relying on predictions. Live agent inference is not
            connected yet.
          </p>
          <p>
            Install PyTorch and the additional dependencies on the control host:{" "}
            <code>
              python -m pip install -r
              scripts/learning/segmentation-requirements.txt
            </code>
            . Downloads can use substantial disk space.
          </p>
        </div>
      </details>

      <section className="panel segmentation-history">
        <div className="segmentation-history-header">
          <div>
            <span className="segmentation-kicker">ACTIVITY</span>
            <h3>Segmentation jobs</h3>
            <p>Track imports, training runs and their results.</p>
          </div>
          <span className="segmentation-job-count">
            {jobs.length} {jobs.length === 1 ? "job" : "jobs"}
          </span>
        </div>
        {jobs.length === 0 ? (
          <div className="segmentation-empty">
            <Layers3 size={22} aria-hidden="true" />
            <strong>No jobs yet</strong>
            <span>Import a dataset to begin your first segmentation run.</span>
          </div>
        ) : (
          <div className="segmentation-job-list">
            {jobs.map((job) => (
              <article className="segmentation-job" key={job.id}>
                <div className="segmentation-job-top">
                  <div className="segmentation-job-identity">
                    <span className="segmentation-job-icon">
                      {job.kind === "dataset" ? (
                        <Database size={16} />
                      ) : (
                        <Box size={16} />
                      )}
                    </span>
                    <div>
                      <strong>
                        {job.kind === "dataset"
                          ? "Dataset import"
                          : "Model training"}
                      </strong>
                      <span>
                        {new Date(job.createdAt).toLocaleString()} ·{" "}
                        {job.id.slice(0, 8)}
                        {job.datasetId
                          ? ` · Dataset ${job.datasetId.slice(0, 8)}`
                          : ""}
                      </span>
                    </div>
                  </div>
                  <span className={`badge ${job.status}`}>
                    <span />
                    {job.status}
                  </span>
                </div>
                {job.error && (
                  <p className="segmentation-job-error" role="alert">
                    {job.error}
                  </p>
                )}
                <div className="segmentation-job-actions">
                  {job.status === "running" && (
                    <button
                      disabled={busy}
                      onClick={() => void start(`${job.id}/cancel`, {})}
                    >
                      <Square size={13} /> Cancel job
                    </button>
                  )}
                  {job.status === "completed" && job.kind === "model" && (
                    <button onClick={() => void showReport(job.id)}>
                      <FlaskConical size={14} />{" "}
                      {reportId === job.id
                        ? "Hide test metrics"
                        : "View test metrics"}
                    </button>
                  )}
                  {job.status === "completed" &&
                    (job.kind === "dataset"
                      ? ["dataset.json"]
                      : [
                          "evaluation.json",
                          "config.json",
                          "history.jsonl",
                          "checkpoint.pt",
                        ]
                    ).map((file) => (
                      <a
                        key={file}
                        href={`/api/control/segmentation/${job.id}/artifacts/${file}`}
                      >
                        <ArrowDownToLine size={13} />
                        {file}
                      </a>
                    ))}
                </div>
                {reportId === job.id && report && (
                  <div className="segmentation-report">
                    <div className="segmentation-report-title">
                      <div>
                        <strong>Test split performance</strong>
                        <span>Per-class metrics on the source dataset</span>
                      </div>
                      <div>
                        <strong>
                          {percent(report.test.foreground_mean_iou)}
                        </strong>
                        <span>foreground mean IoU</span>
                      </div>
                    </div>
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Class</th>
                            <th>IoU</th>
                            <th>Precision</th>
                            <th>Recall</th>
                            <th>Labelled pixels</th>
                          </tr>
                        </thead>
                        <tbody>
                          {Object.entries(report.test.classes).map(
                            ([name, value]) => (
                              <tr key={name}>
                                <td>{name}</td>
                                <td>{percent(value.iou)}</td>
                                <td>{percent(value.precision)}</td>
                                <td>{percent(value.recall)}</td>
                                <td>{value.support_pixels.toLocaleString()}</td>
                              </tr>
                            ),
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
                {job.logs.length > 0 && (
                  <details className="segmentation-job-log">
                    <summary>View job log</summary>
                    <pre>{job.logs.join("\n")}</pre>
                  </details>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
