"use client";
import { useEffect, useState, useRef } from "react";

type Action = (route: string, body?: unknown) => Promise<unknown>;
function useTrainingResource<T>(
  route: string,
  online: boolean,
  revision: number,
  interval: number,
  trigger?: string,
) {
  const [data, setData] = useState<T>();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const response = await fetch("/api/control/" + route, {
          cache: "no-store",
          signal,
        });
        if (!response.ok) throw Error("Training history unavailable");
        const value: T = await response.json();
        if (!signal.aborted) {
          setData(value);
          setReady(true);
        }
      } catch {
        if (!signal.aborted) setReady(false);
      }
      if (!signal.aborted && interval) timer = setTimeout(poll, interval);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [route, online, revision, interval, trigger]);
  return { data, setData, ready: online && ready };
}

// Actions across all tabs share a lock. Keep the last readable history while
// offline and cancel old requests when the phase or checkpoint list changes.
export function useTrainingWorkspace<P, R>(
  online: boolean,
  act: Action,
  base: string,
  history: string,
  runKey?: string,
) {
  const [revision, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const plans = useTrainingResource<P[]>(
    base + "/full-runs",
    online,
    revision,
    3000,
  );
  const records = useTrainingResource<R>(
    base + "/" + history,
    online,
    revision,
    runKey === undefined ? 5000 : 0,
    runKey,
  );
  async function request(route: string, body: unknown = {}) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      return await act(route, body);
    } finally {
      pending.current = false;
      setBusy(false);
      refresh((n) => n + 1);
    }
  }
  async function perform(route: string, body?: unknown) {
    await request(route, body);
  }
  return {
    busy,
    perform,
    request,
    plans: plans.data ?? [],
    records: records.data,
    setRecords: records.setData,
    plansReady: plans.ready,
    ready: plans.ready && records.ready,
  };
}
