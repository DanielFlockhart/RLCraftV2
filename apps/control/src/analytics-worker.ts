import { parentPort, workerData } from "node:worker_threads";
import { indexHistory } from "./analytics-index.ts";
import { analyse } from "./analytics-query.ts";
import type {
  Analysis,
  Row,
  Source,
} from "../../../packages/core/src/analytics.ts";
const port = parentPort!;
const index = indexHistory(
  workerData.dataDir,
  workerData.artifactDir,
  (status) => port.postMessage({ status }),
);
let current: Source | undefined,
  rows: Row[] = [];
let exportKey = "",
  exportRows: Row[] = [];
port.on(
  "message",
  ({ id, q, download }: { id: number; q?: Analysis; download?: boolean }) => {
    try {
      if (!q) {
        current = undefined;
        rows = [];
        exportKey = "";
        exportRows = [];
        index.refresh();
        return;
      }
      if (current !== q.source) {
        exportKey = "";
        exportRows = [];
        rows = [];
        current = undefined;
        rows = index.load(q.source);
        current = q.source;
      }
      if (download) {
        const key = JSON.stringify([current, q.filters, q.from, q.to]);
        if (key !== exportKey) {
          exportKey = key;
          const tests = Object.entries(q.filters);
          exportRows = rows.filter(
            (r) =>
              (!q.from || Number(r.at) >= q.from) &&
              (!q.to || Number(r.at) < q.to) &&
              tests.every(([key, v]) => String(r[key]) === v),
          );
        }
        const offset = q.offset ?? 0;
        port.postMessage({
          id,
          result: {
            rows: exportRows.slice(offset, offset + 5000),
            total: exportRows.length,
          },
        });
      } else
        port.postMessage({
          id,
          result: analyse(rows, q, index.counts, index.overview),
        });
    } catch (error) {
      console.error(error);
      port.postMessage({ id, error: "Could not read analysis data." });
    }
  },
);
