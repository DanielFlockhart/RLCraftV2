import { readFileSync, existsSync, renameSync } from "node:fs";
import { join } from "node:path";

// Windows can briefly deny replacement while a dashboard reader or scanner
// has the old file open. Keep the last good version in place until rename wins.
export function publishPhaseFile(
  temp: string,
  path: string,
  replace = renameSync,
) {
  for (let attempt = 0; ; attempt++) {
    try {
      return replace(temp, path);
    } catch (error) {
      if (
        attempt >= 6 ||
        !["EPERM", "EACCES", "EBUSY"].includes(
          (error as NodeJS.ErrnoException).code ?? "",
        )
      )
        throw error;
      Atomics.wait(
        new Int32Array(new SharedArrayBuffer(4)),
        0,
        0,
        10 * 2 ** attempt,
      );
    }
  }
}

// Only a local training worker can publish a connection. The capability is
// specific to this worker and never sent to a remote host or to the browser.
export function phaseWorker(artifacts: string) {
  try {
    const { pid, port, key } = JSON.parse(
      readFileSync(join(artifacts, "phase-one", "worker.json"), "utf8"),
    );
    if (
      !Number.isSafeInteger(pid) ||
      pid <= 0 ||
      !Number.isInteger(port) ||
      port < 1024 ||
      port > 65535 ||
      typeof key !== "string" ||
      !/^[0-9a-f]{64}$/.test(key)
    )
      return;
    process.kill(pid, 0);
    return { origin: "http://127.0.0.1:" + port, token: key };
  } catch {
    return;
  }
}

export function pairedResults(
  artifacts: string,
  jobs: { id: string; stage?: string; status: string }[],
) {
  return jobs.flatMap((job) => {
    if (
      job.status !== "completed" ||
      job.stage !== "2d" ||
      !/^[0-9a-f-]{36}$/.test(job.id)
    )
      return [];
    const folder = join(artifacts, "perception", job.id, "output");
    if (!existsSync(join(folder, "paired.json"))) return [];
    try {
      const record = JSON.parse(
        readFileSync(join(folder, "paired.json"), "utf8"),
      );
      if (
        !/^[0-9a-f-]{36}$/.test(record.id) ||
        record.perceptionModel !== job.id
      )
        return [];
      const dir = join(artifacts, "datasets", record.id);
      if (!existsSync(join(dir, "job.json"))) return [];
      const reports = ["mlp", "state"].flatMap((network) => {
        try {
          const { splits } = JSON.parse(
            readFileSync(
              join(dir, "benchmark", network, "evaluation.json"),
              "utf8",
            ),
          );
          return ["test", "ood_test"].map((split) => {
            const { rows, actionable_rows, raw_top1, blocked_accuracy } =
              splits[split];
            return {
              network,
              split,
              rows,
              actionable_rows,
              raw_top1,
              blocked_accuracy,
            };
          });
        } catch {
          return [];
        }
      });
      return [
        {
          id: String(record.id),
          model: job.id,
          parameters: record.parameters,
          reports,
        },
      ];
    } catch {
      return [];
    }
  });
}
