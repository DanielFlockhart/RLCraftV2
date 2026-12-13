import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir, writeFile, access } from "node:fs/promises";
import { spawn, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const dir = await mkdtemp(join(tmpdir(), "mlcraft-test-"));
process.env.DATA_DIR = dir;
process.env.SERVER_DIR = join(dir, "server");
process.env.ARTIFACT_DIR = join(dir, "separate-artifact-volume");
process.env.MAX_CONCURRENT_RUNS = "1";
process.env.MAX_AGENTS = "4";
process.env.AGENT_BACKENDS_FILE = fileURLToPath(
  new URL("../examples/backends/backends.example.json", import.meta.url),
);
const { createApp, runSchema } = await import("../apps/control/src/app.js");
const { Store } = await import("../apps/control/src/store.js");
const { MotorNeat } = await import("../packages/agents/src/motor-neat.js");
const { token } = await import("../apps/control/src/config.js");
const { DEFAULT_AGENT_SETUP } = await import("@mlcraft/core");
const { interactionArena, interactionSetup } =
  await import("../packages/core/src/interaction.js");
const { app, store, server, worlds } = createApp(
  new Store(join(dir, "test.sqlite")),
);
const headers = { authorization: `Bearer ${token}` };
before(async () => {
  await app.ready();
});
after(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});
const post = (url: string, payload: Record<string, unknown> = {}) =>
  app.inject({ method: "POST", url, headers, payload });
test("Phase 12 cannot start before consistent full-game wins", async () => {
  const history = await app.inject({ method: "GET", url: "/speedruns", headers });
  assert.equal(history.statusCode, 200);
  assert.equal(history.json().ready, false);
  assert.equal(history.json().wins, 0);
  const start = await post("/runs", {
    stage: "survival",
    speedrun: true,
    agents: 1,
    episodes: 1,
  });
  assert.equal(start.statusCode, 400);
  assert.match(start.body, /Consistent full-game finishes/);
});

async function waitFor(id: string, status: string, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const run = store.getRun(id);
    if (run?.status === status) return run;
    if (run?.status === "failed") throw new Error(run.error);
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(
    `Timed out waiting for ${status}: ${JSON.stringify(store.getRun(id))}`,
  );
}
const base = {
  stage: "movement",
  mode: "simulator",
  agents: 2,
  episodes: 2,
  ticksPerEpisode: 5,
  tickMs: 20,
  seed: 42,
};
test("saved ten-stage interaction Full Runs remain valid after the aiming curriculum changes", () => {
  const spec = runSchema.parse({
    stage: "interaction",
    interaction: "A3",
    interactionFullRunStage: 9,
    mode: "minecraft",
    arena: interactionArena("A3", true),
    setup: interactionSetup("A3"),
  });
  assert.equal(spec.interaction, "A3");
  assert.equal(spec.interactionFullRunStage, 9);
});
test("goal model API authenticates and validates training requests", async () => {
  assert.equal((await app.inject({ url: "/goal-models" })).statusCode, 401);
  const response = await app.inject({ url: "/goal-models", headers });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().defaults.width, 128);
  assert.equal(response.json().jobs.length, 0);
  assert.equal(
    (await post("/goal-models", { datasetId: "../../outside" })).statusCode,
    400,
  );
  assert.equal(
    (await post("/goal-models/not-a-model/predict", { example: {} }))
      .statusCode,
    400,
  );
});
test("dataset API authenticates and exposes only registered generators", async () => {
  assert.equal(
    (await app.inject({ method: "GET", url: "/datasets" })).statusCode,
    401,
  );
  const res = await app.inject({ method: "GET", url: "/datasets", headers });
  assert.equal(res.statusCode, 200);
  assert.ok(
    res
      .json()
      .generators.some(
        (generator: { id: string }) => generator.id === "phase1a",
      ),
  );
  assert.ok(
    res
      .json()
      .generators.some(
        (generator: { id: string }) => generator.id === "progression",
      ),
  );
  assert.equal(res.json().generators[0].script, undefined);
  assert.equal(
    (await post("/datasets", { generatorId: "unregistered-script" }))
      .statusCode,
    400,
  );
  assert.equal(
    (
      await post("/datasets", {
        generatorId: "phase1a",
        parameters: { seed: -1 },
      })
    ).statusCode,
    400,
  );
  assert.equal((await post("/datasets/not-an-id/cancel")).statusCode, 400);
});
test(
  "dataset API generates downloadable results and reruns into a new version",
  {
    skip:
      spawnSync(
        process.env.PYTHON_PATH ??
          (process.platform === "win32" ? "python" : "python3"),
        ["--version"],
      ).status !== 0,
  },
  async () => {
    const created = await post("/datasets", {
      generatorId: "phase1a",
      parameters: { trainSize: 8, validationSize: 2, testSize: 2, oodSize: 1 },
    });
    assert.equal(created.statusCode, 200);
    const id = created.json().id;
    const deadline = Date.now() + 15000;
    let job;
    do {
      await new Promise((r) => setTimeout(r, 50));
      const state = await app.inject({
        method: "GET",
        url: "/datasets",
        headers,
      });
      job = state.json().jobs.find((item: { id: string }) => item.id === id);
    } while (job.status === "running" && Date.now() < deadline);
    assert.equal(job.status, "completed", job.error);
    const download = `/datasets/${id}/artifacts/train.jsonl`;
    assert.equal(
      (await app.inject({ method: "GET", url: download })).statusCode,
      401,
    );
    const csv = await app.inject({ method: "GET", url: download, headers });
    assert.equal(csv.statusCode, 200);
    assert.match(String(csv.headers["content-type"]), /application\/x-ndjson/);
    assert.match(String(csv.headers["content-disposition"]), /attachment/);
    assert.equal(csv.body.trim().split("\n").length, 8);
    const exampleUrl = `/datasets/${id}/examples?split=train&offset=2&limit=2`;
    assert.equal(
      (await app.inject({ method: "GET", url: exampleUrl })).statusCode,
      401,
    );
    const examples = await app.inject({
      method: "GET",
      url: exampleUrl,
      headers,
    });
    assert.equal(examples.statusCode, 200);
    assert.equal(examples.json().total, 8);
    assert.equal(examples.json().examples[0].index, 2);
    assert.equal(examples.json().examples[0].data.schema_version, 2);
    assert.deepEqual(
      examples.json().examples.map((entry: { data: unknown }) => entry.data),
      csv.body
        .trim()
        .split("\n")
        .slice(2, 4)
        .map((line) => JSON.parse(line)),
    );
    assert.equal(
      (
        await app.inject({
          method: "GET",
          url: `/datasets/${id}/examples?split=unknown`,
          headers,
        })
      ).statusCode,
      400,
    );
    assert.equal(
      (
        await app.inject({
          method: "GET",
          url: `/datasets/${id}/examples?offset=-1`,
          headers,
        })
      ).statusCode,
      400,
    );
    assert.equal(
      (
        await app.inject({
          method: "GET",
          url: `/datasets/${id}/artifacts/job.json`,
          headers,
        })
      ).statusCode,
      400,
    );
    const repeat = await post(`/datasets/${id}/rerun`);
    assert.equal(repeat.statusCode, 200);
    assert.notEqual(repeat.json().id, id);
    await post(`/datasets/${repeat.json().id}/cancel`);
  },
);
test("Progress API is authenticated, complete, filterable and rejects invalid scope", async () => {
  assert.equal(
    (await app.inject({ method: "GET", url: "/progress" })).statusCode,
    401,
  );
  const res = await app.inject({ method: "GET", url: "/progress", headers });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().catalog.steps.length, 75);
  assert.equal(res.json().scope, "all-runs");
  assert.equal(res.json().supportedVersion, true);
  assert.equal(res.json().attributionReady, false);
  assert.equal(
    (
      await app.inject({
        method: "GET",
        url: "/progress?runId=invalid",
        headers,
      })
    ).statusCode,
    400,
  );
  const empty = await app.inject({
    method: "GET",
    url: "/progress?runId=11111111-1111-4111-8111-111111111111",
    headers,
  });
  assert.equal(empty.statusCode, 200);
  assert.equal(empty.json().scope, "run");
  assert.deepEqual(empty.json().summaries, []);
});
test("Phase 3 specialists validate requests before world preparation and respect active combat plans", async () => {
  const settings = {
    network: "3E.1",
    step: 0,
    population: 8,
    agents: 1,
    generations: 1,
    ticksPerEpisode: 40,
    seed: 42,
  };
  assert.equal(
    (await post("/phase3/skills", { ...settings, step: 4 })).statusCode,
    400,
  );
  assert.equal(
    (await post("/phase3/skills", { ...settings, network: "3X.7" })).statusCode,
    400,
  );
  assert.equal(
    (await post("/phase3/skills", { ...settings, evaluate: true })).statusCode,
    400,
  );
  const freshCombat = await post("/phase3/skills", { ...settings, network: "3D.1" });
  assert.equal(freshCombat.statusCode, 400);
  assert.match(freshCombat.json().error, /general PvP checkpoint/);
  const getPlans = store.combatFullRuns;
  store.combatFullRuns = () => [
    { status: "running" } as import("@mlcraft/core").CombatFullRun,
  ];
  try {
    const blocked = await post("/phase3/skills", settings);
    assert.match(blocked.json().error, /owns the server/);
  } finally {
    store.combatFullRuns = getPlans;
  }
});

test("client preparation and live feed routes require authentication and valid active ownership", async () => {
  assert.equal((await app.inject({ url: "/clients" })).statusCode, 401);
  const clients = await app.inject({ url: "/clients", headers });
  assert.equal(clients.statusCode, 200);
  assert.equal(clients.json().version, "1.18.1");
  assert.equal(clients.json().maxClients, 2);
  const route =
    "/runs/11111111-1111-4111-8111-111111111111/agents/rl_111111_0/feed";
  const terrain = route.replace("/feed", "/terrain/surface");
  assert.equal((await app.inject({ url: terrain })).statusCode, 401);
  assert.equal((await app.inject({ url: terrain, headers })).statusCode, 400);
  assert.equal(
    (await app.inject({ url: terrain.replace("surface", "other"), headers })).statusCode,
    400,
  );
  assert.equal((await app.inject({ url: route })).statusCode, 401);
  assert.equal((await app.inject({ url: route, headers })).statusCode, 400);
  assert.equal(
    (
      await app.inject({
        url: route.replace("rl_111111_0", "ChilledVibe"),
        headers,
      })
    ).statusCode,
    400,
  );
  const over = await post("/runs", {
    ...base,
    mode: "minecraft",
    backend: "fabric",
    agents: 3,
  });
  assert.equal(over.statusCode, 400);
  assert.match(over.json().error, /renderer capacity/);
});
test("backend catalog is authenticated and module/sidecar swaps run through the same worker lifecycle", async () => {
  assert.equal((await app.inject({ url: "/backends" })).statusCode, 401);
  const response = await app.inject({ url: "/backends", headers });
  assert.equal(response.statusCode, 200, response.body);
  assert.deepEqual(
    response
      .json()
      .backends.map((entry: any) => entry.descriptor.id)
      .sort(),
    [
      "fabric",
      "mineflayer",
      "module-simulator",
      "sidecar-simulator",
      "simulator",
    ],
  );
  assert.equal(
    (await post("/runs", { ...base, backend: "not-installed" })).statusCode,
    400,
  );
  assert.equal(
    (await post("/runs", { ...base, backend: "mineflayer" })).statusCode,
    400,
  );
  assert.equal(
    (
      await post("/runs", {
        ...base,
        backend: "simulator",
        module: "untrusted.js",
      })
    ).statusCode,
    400,
  );
  for (const backend of ["module-simulator", "sidecar-simulator"]) {
    const createdResponse = await post("/runs", {
      ...base,
      backend,
      agents: 1,
      episodes: 2,
      ticksPerEpisode: 2,
      setup: {
        ...DEFAULT_AGENT_SETUP,
        items: [{ item: "minecraft:stone", count: 4, slot: 0 }],
      },
    });
    assert.equal(createdResponse.statusCode, 201, createdResponse.body);
    const created = createdResponse.json();
    await waitFor(created.id, "completed");
    const artifact = await app.inject({
      url: `/runs/${created.id}/artifacts/config.json`,
      headers,
    });
    assert.equal(artifact.json().spec.backend, backend);
    assert.equal(artifact.json().backend.descriptor.id, backend);
    assert.match(artifact.json().backend.revision, /^[a-f0-9]{64}$/);
    assert.ok(
      store
        .logs(created.id)
        .some((entry) => entry.message.includes("Agent backend:")),
    );
  }
});
test("model endpoints inspect registered factories and persist actual runtime snapshots", async () => {
  assert.equal((await app.inject({ url: "/models" })).statusCode, 401);
  assert.equal(
    (await app.inject({ url: "/models/stage/unknown", headers })).statusCode,
    404,
  );
  assert.equal(
    (await app.inject({ url: "/models/run/invalid", headers })).statusCode,
    404,
  );
  const previewResponse = await app.inject({
    url: "/models/stage/movement",
    headers,
  });
  assert.equal(previewResponse.statusCode, 200, previewResponse.body);
  const preview = previewResponse.json();
  assert.equal(preview.source, "configured");
  assert.match(preview.codeVersion, /^[a-f0-9]{64}$/);
  assert.equal(preview.variants[0].inspection.parameters, 0);
  assert.equal(preview.variants[0].inspection.status, "placeholder");
  const interactionPreview = await app.inject({
    url: "/models/stage/interaction",
    headers,
  });
  assert.equal(interactionPreview.statusCode, 200, interactionPreview.body);
  assert.equal(
    interactionPreview.json().variants[0].inspection.implementation,
    "InteractionNeatPolicy",
  );
  assert.ok(
    interactionPreview.json().variants[0].inspection.trainableParameters > 0,
  );
  const created = (await post("/runs", { ...base, startPaused: true })).json();
  await waitFor(created.id, "paused");
  const live = await app.inject({ url: `/models/run/${created.id}`, headers });
  assert.equal(live.statusCode, 200, live.body);
  const snapshot = live.json();
  assert.equal(snapshot.source, "runtime");
  assert.equal(snapshot.runId, created.id);
  assert.equal(snapshot.episode, 1);
  assert.equal(snapshot.tick, 0);
  assert.equal(snapshot.variants[0].agents.length, 2);
  assert.equal(snapshot.variants[1].role, "trainer");
  const artifact = await app.inject({
    url: `/runs/${created.id}/artifacts/models.json`,
    headers,
  });
  assert.equal(artifact.statusCode, 200);
  assert.deepEqual(artifact.json().variants, snapshot.variants);
  await post(`/runs/${created.id}/cancel`);
  await waitUntil(
    () =>
      !store
        .agents()
        .some(
          (agent) => agent.runId === created.id && agent.status !== "stopped",
        ),
    "model worker shutdown",
  );
  const recovered = createApp(new Store(join(dir, "test.sqlite")));
  try {
    const fromDisk = await recovered.app.inject({
      url: `/models/run/${created.id}`,
      headers,
    });
    assert.equal(fromDisk.statusCode, 200, fromDisk.body);
    assert.deepEqual(fromDisk.json().variants, snapshot.variants);
    const currentPreview = await recovered.app.inject({
      url: "/models/stage/movement?fresh=1",
      headers,
    });
    assert.equal(currentPreview.statusCode, 200);
    const stillHistorical = await recovered.app.inject({
      url: `/models/run/${created.id}`,
      headers,
    });
    assert.deepEqual(
      stillHistorical.json(),
      fromDisk.json(),
      "current model preview must not replace a saved runtime model",
    );
  } finally {
    await recovered.app.close();
  }
});
test("selected inputs reach agents and recordings without leaking unselected fields", async () => {
  const { defaultInputs } = await import("@mlcraft/core");
  const profile: import("@mlcraft/core").AgentInputConfig =
    structuredClone(defaultInputs);
  for (const channel of Object.values(profile.channels))
    channel.enabled = false;
  profile.channels["self.vitals"] = {
    enabled: true,
    intervalMs: 0,
    fields: ["health"],
  };
  profile.record = true;
  const catalog = await app.inject({ url: "/inputs/catalog.json", headers });
  assert.equal(catalog.statusCode, 200);
  assert.equal(catalog.json().clientboundPlayPackets.length, 104);
  assert.equal(
    (
      await post("/runs", {
        ...base,
        inputs: {
          ...profile,
          channels: { unknown: { enabled: true, intervalMs: 0 } },
        },
      })
    ).statusCode,
    400,
  );
  const run = (
    await post("/runs", {
      ...base,
      agents: 1,
      startPaused: true,
      inputs: profile,
    })
  ).json();
  await waitFor(run.id, "paused");
  const username = store.agents(run.id)[0].username;
  const frame = await app.inject({
    url: `/runs/${run.id}/agents/${username}/inputs`,
    headers,
  });
  assert.equal(frame.statusCode, 200, frame.body);
  assert.deepEqual(frame.json().channels["self.vitals"].data, { health: 20 });
  assert.deepEqual(Object.keys(frame.json().channels), ["self.vitals"]);
  assert.equal(
    (
      await app.inject({
        url: `/runs/${run.id}/agents/ChilledVibe/inputs`,
        headers,
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (
      await post(`/runs/${run.id}/agents/${username}/capture`, {
        kind: "rgb",
        encoding: "rgb8",
        sequence: 1,
        capturedAt: Date.now(),
        width: 10,
        height: 10,
        data: "AAAA",
      })
    ).statusCode,
    400,
  );
  await post(`/runs/${run.id}/resume`);
  await waitFor(run.id, "completed");
  const recorded = await app.inject({
    url: `/runs/${run.id}/artifacts/inputs.jsonl`,
    headers,
  });
  assert.equal(recorded.statusCode, 200);
  const events = recorded.body
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.ok(events.length);
  assert.ok(
    events.every(
      (event) =>
        Object.keys(event.frame.channels).length === 1 && !event.frame.health,
    ),
  );
  const saved = await app.inject({
    url: `/runs/${run.id}/artifacts/config.json`,
    headers,
  });
  assert.deepEqual(saved.json().spec.inputs, profile);
});
async function waitUntil(check: () => boolean, label: string, timeout = 15000) {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeout) throw new Error(`Timed out: ${label}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}
test("manual playback advances exact steps across generations, edits limits live, and ends partial generations", async () => {
  const run = (
    await post("/runs", {
      ...base,
      agents: 1,
      episodes: 4,
      ticksPerEpisode: 8,
      tickMs: 40,
      startPaused: true,
    })
  ).json();
  await waitFor(run.id, "paused");
  assert.equal(store.getRun(run.id)!.timing!.tick, 0);
  assert.equal(
    (await post(`/runs/${run.id}/playback`, { action: "speed", speed: 2 }))
      .statusCode,
    200,
  );
  assert.equal(store.getRun(run.id)!.playback!.speed, 2);
  assert.equal(
    (
      await post(`/runs/${run.id}/playback`, {
        action: "advance",
        unit: "steps",
        value: 3,
      })
    ).statusCode,
    200,
  );
  await waitUntil(
    () =>
      store.getRun(run.id)!.status === "paused" &&
      store.getRun(run.id)!.timing!.tick === 3,
    "three exact manual steps",
  );
  assert.equal(store.agents(run.id)[0].ticks, 3);
  assert.equal(
    (
      await post(`/runs/${run.id}/playback`, {
        action: "length",
        unit: "steps",
        value: 4,
      })
    ).statusCode,
    200,
  );
  assert.equal(
    (
      await post(`/runs/${run.id}/playback`, {
        action: "advance",
        unit: "steps",
        value: 3,
      })
    ).statusCode,
    200,
  );
  await waitUntil(
    () =>
      store.getRun(run.id)!.status === "paused" &&
      store.getRun(run.id)!.episode === 2 &&
      store.getRun(run.id)!.timing!.tick === 2,
    "step budget crossing generation boundary",
  );
  assert.equal(store.agents(run.id)[0].ticks, 6);
  assert.equal(
    (await post(`/runs/${run.id}/playback`, { action: "end-generation" }))
      .statusCode,
    200,
  );
  await waitUntil(
    () =>
      store.getRun(run.id)!.status === "paused" &&
      store.getRun(run.id)!.timing!.phase === "between",
    "partial generation finished",
  );
  assert.equal(store.getRun(run.id)!.episode, 2);
  assert.equal(
    (
      await post(`/runs/${run.id}/playback`, {
        action: "advance",
        unit: "generation",
        value: 1,
      })
    ).statusCode,
    200,
  );
  await waitUntil(
    () =>
      store.getRun(run.id)!.status === "paused" &&
      store.getRun(run.id)!.episode === 3 &&
      store.getRun(run.id)!.timing!.phase === "between",
    "generation boundary pause",
  );
  assert.equal(store.agents(run.id)[0].ticks, 10);
  assert.equal(
    (
      await post(`/runs/${run.id}/playback`, {
        action: "length",
        unit: "seconds",
        value: 0.15,
      })
    ).statusCode,
    200,
  );
  assert.equal((await post(`/runs/${run.id}/resume`)).statusCode, 200);
  await waitFor(run.id, "completed");
  const artifact = await app.inject({
    url: `/runs/${run.id}/artifacts/episodes.jsonl`,
    headers,
  });
  const rows = artifact.body
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(rows[1].endedBy, "manual");
  assert.equal(rows[1].steps, 2);
  assert.ok(rows[3].trainingElapsedMs >= 150);
  const controls = await app.inject({
    url: `/runs/${run.id}/artifacts/controls.jsonl`,
    headers,
  });
  assert.equal(controls.statusCode, 200);
  assert.ok(controls.body.includes('"end-generation"'));
  assert.equal(
    (await post(`/runs/${run.id}/playback`, { action: "speed", speed: 1 }))
      .statusCode,
    400,
  );
});
test("manual time increments auto-pause and live time limits exclude acknowledged pauses", async () => {
  const run = (
    await post("/runs", {
      ...base,
      agents: 1,
      episodes: 1,
      generationSeconds: 0.4,
      startPaused: true,
      tickMs: 20,
    })
  ).json();
  await waitFor(run.id, "paused");
  assert.equal(
    (
      await post(`/runs/${run.id}/playback`, {
        action: "advance",
        unit: "seconds",
        value: 0.1,
      })
    ).statusCode,
    200,
  );
  await waitUntil(
    () =>
      store.getRun(run.id)!.status === "paused" &&
      store.getRun(run.id)!.timing!.trainingElapsedMs! >= 100,
    "manual active time increment",
  );
  const active = store.getRun(run.id)!.timing!.trainingElapsedMs!;
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(store.getRun(run.id)!.timing!.trainingElapsedMs, active);
  assert.equal(
    (await post(`/runs/${run.id}/playback`, { action: "extend", seconds: 0.1 }))
      .statusCode,
    200,
  );
  assert.equal(store.getRun(run.id)!.playback!.generationSeconds, 0.5);
  await post(`/runs/${run.id}/resume`);
  await waitFor(run.id, "completed");
  assert.ok(store.getRun(run.id)!.timing!.trainingElapsedMs! >= 500);
});
test("queued playback survives launch and lowering a paused limit finalizes only completed work", async () => {
  const first = (
    await post("/runs", {
      ...base,
      agents: 1,
      episodes: 2,
      ticksPerEpisode: 8,
      startPaused: true,
    })
  ).json();
  await waitFor(first.id, "paused");
  const second = (
    await post("/runs", {
      ...base,
      agents: 1,
      episodes: 1,
      ticksPerEpisode: 4,
      startPaused: true,
    })
  ).json();
  assert.equal(second.status, "queued");
  assert.equal(
    (await post(`/runs/${second.id}/playback`, { action: "speed", speed: 2 }))
      .statusCode,
    200,
  );
  assert.equal(
    (
      await post(`/runs/${second.id}/playback`, {
        action: "length",
        unit: "steps",
        value: 2,
      })
    ).statusCode,
    200,
  );
  assert.equal(
    (
      await post(`/runs/${second.id}/playback`, {
        action: "advance",
        unit: "steps",
        value: 1,
      })
    ).statusCode,
    400,
  );
  await post(`/runs/${first.id}/playback`, {
    action: "advance",
    unit: "steps",
    value: 3,
  });
  await waitUntil(
    () =>
      store.getRun(first.id)!.status === "paused" &&
      store.getRun(first.id)!.timing!.tick === 3,
    "three completed steps before shortening",
  );
  await post(`/runs/${first.id}/playback`, {
    action: "length",
    unit: "steps",
    value: 2,
  });
  await waitUntil(
    () =>
      store.getRun(first.id)!.status === "paused" &&
      store.getRun(first.id)!.timing!.phase === "between",
    "shortened paused generation finished",
  );
  const artifact = await app.inject({
    url: `/runs/${first.id}/artifacts/episodes.jsonl`,
    headers,
  });
  const completed = JSON.parse(artifact.body.trim());
  assert.equal(completed.steps, 3);
  assert.equal(completed.endedBy, "limit");
  await post(`/runs/${first.id}/cancel`);
  await waitFor(second.id, "paused");
  assert.equal(store.getRun(second.id)!.playback!.speed, 2);
  assert.equal(store.getRun(second.id)!.playback!.ticksPerGeneration, 2);
  await post(`/runs/${second.id}/playback`, {
    action: "advance",
    unit: "generation",
    value: 1,
  });
  await waitFor(second.id, "completed");
  const launch = await app.inject({
    url: `/runs/${second.id}/artifacts/config.json`,
    headers,
  });
  assert.equal(launch.json().spec.ticksPerEpisode, 4);
  assert.equal(launch.json().playback.ticksPerGeneration, 2);
});
test("authorization and invalid input cannot launch workers", async () => {
  assert.equal(
    (await app.inject({ method: "POST", url: "/runs", payload: base }))
      .statusCode,
    401,
  );
  assert.equal((await post("/runs", { ...base, agents: -1 })).statusCode, 400);
  assert.equal(
    (await post("/runs", { ...base, stage: "unknown" })).statusCode,
    400,
  );
  assert.equal((await post("/runs", { ...base, agents: 5 })).statusCode, 400);
  assert.equal((await app.inject({ url: "/health" })).statusCode, 200);
});
test("motor sessions require a prepared superflat world and a selected curriculum", async () => {
  const world = await app.inject({ url: "/phase3a/world", headers });
  assert.equal(world.statusCode, 200);
  assert.equal(world.json().ready, false);
  assert.equal(
    (await post("/runs", { ...base, stage: "motor" })).statusCode,
    400,
  );
  const session = await post("/phase3a/sessions", {
    session: "M0",
    agents: 1,
    episodes: 1,
    ticksPerEpisode: 1,
  });
  assert.equal(session.statusCode, 400);
  assert.match(session.json().error, /Prepare the server first/);
});
test("combat routes expose the curriculum and reject invalid Full Run conditions", async () => {
  assert.equal(
    (await app.inject({ url: "/phase3d/world", headers })).json().ready,
    false,
  );
  const sessions = await app.inject({ url: "/phase3d/sessions", headers });
  assert.equal(sessions.statusCode, 200);
  assert.equal(sessions.json().length, 36);
  assert.equal(
    (await post("/runs", { ...base, stage: "pvp" })).statusCode,
    400,
  );
  const stages = Array.from({ length: sessions.json().length }, (_, index) => ({
    session: `C${index}`,
    agents: 4,
    episodes: 3,
    ticksPerEpisode: 120,
    tickMs: 100,
    seed: 42,
  }));
  assert.equal(
    (await post("/phase3d/full-runs", { stages: stages.slice(1) })).statusCode,
    400,
  );
  assert.equal(
    (
      await post("/phase3d/full-runs", {
        stages: stages.map((stage, index) =>
          index === 4 ? { ...stage, agents: 3 } : stage,
        ),
      })
    ).statusCode,
    400,
  );
  assert.deepEqual(
    (await app.inject({ url: "/phase3d/full-runs", headers })).json(),
    [],
  );
  const oldPlan = {
    id: "00000000-0000-4000-8000-000000000122",
    status: "paused" as const,
    stageIndex: 11,
    stages: stages.slice(0, 12).map((stage) => ({
      ...stage,
      session: stage.session as import("@mlcraft/core").CombatSession,
      runIds: [],
    })),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  store.saveCombatFullRun(oldPlan);
  const extension = await post(`/phase3d/full-runs/${oldPlan.id}/extend`, {
    stages: stages.slice(12),
  });
  assert.equal(extension.statusCode, 200);
  assert.equal(extension.json().stages.length, sessions.json().length);
  assert.equal(extension.json().status, "paused");
  assert.equal(extension.json().stages[12].minWinRate, undefined);
  assert.equal(
    (await post(`/phase3d/full-runs/${oldPlan.id}/cancel`, {})).statusCode,
    200,
  );
});
test("ordered combat curriculum starts after the selected final population checkpoint", async () => {
  const { CombatNeat } = await import("../packages/agents/src/combat-neat.js");
  const { combatCatalogAfter } = await import("../packages/core/src/combat.js");
  const id = "00000000-0000-4000-8000-000000000139";
  const spec = {
    ...base, stage: "pvp", combat: "C0", mode: "minecraft", component: "pipeline",
    agents: 4, combatPopulation: 8, episodes: 6,
  } as const;
  const createdAt = new Date().toISOString();
  store.saveRun({ id, spec, status: "completed", episode: 6, progress: 1, createdAt, updatedAt: createdAt });
  const stages = combatCatalogAfter("C0").map(({ id: session }) => ({
    session, agents: 4, population: 8, episodes: 6, ticksPerEpisode: 120, tickMs: 100, seed: spec.seed,
  }));
  const request = { curriculum: "catalog", sourceRunId: id, stages, duelGenerations: 1 };
  const missing = await post("/phase3d/full-runs", request);
  assert.equal(missing.statusCode, 400);
  assert.match(missing.json().error, /no saved population checkpoint/i);

  const neat = new CombatNeat(spec);
  for (let episode = 1; episode <= spec.episodes; episode++) {
    for (let agent = 0; agent < spec.agents; agent++) neat.assign(agent);
    neat.endEpisode();
  }
  const artifactDir = join(process.env.ARTIFACT_DIR!, id);
  await mkdir(artifactDir, { recursive: true });
  await writeFile(join(artifactDir, "checkpoint.json"), JSON.stringify({ ...neat.checkpoint(), seed: spec.seed }));
  const reordered = await post("/phase3d/full-runs", {
    ...request, stages: [stages[1], stages[0], ...stages.slice(2)],
  });
  assert.equal(reordered.statusCode, 400);
  const response = await post("/phase3d/full-runs", request);
  assert.equal(response.statusCode, 201, response.body);
  const plan = response.json();
  assert.equal(plan.sourceRunId, id);
  assert.equal(plan.curriculum, "catalog");
  const numbered = plan.stages.filter((stage: { duel?: boolean; continuous?: boolean }) => !stage.duel && !stage.continuous);
  const duels = plan.stages.filter((stage: { duel?: boolean }) => stage.duel);
  assert.deepEqual(numbered.map((stage: { session: string }) => stage.session), stages.map((stage) => stage.session));
  assert.equal(duels.length, stages.length - 1);
  assert.ok(plan.stages.every((stage: { continuous?: boolean; duel?: boolean; minWinRate?: number }) =>
    stage.minWinRate === (stage.duel || stage.continuous ? undefined : 0.5)));
  assert.equal(plan.stages.at(-1).continuous, true);

  const transferred = new CombatNeat({
    ...spec, combat: "C1", combatResume: id, combatTransfer: true, episodes: 12,
  }, process.env.ARTIFACT_DIR).checkpoint();
  const graphs = (checkpoint: typeof transferred) =>
    checkpoint.population.map(({ nodes, connections }) => ({ nodes, connections }));
  assert.equal(transferred.episode, 6);
  assert.deepEqual(graphs(transferred), graphs(neat.checkpoint()));
  const persisted = store.combatFullRun(plan.id)!;
  persisted.status = "cancelled";
  store.saveCombatFullRun(persisted);
});
test("the full catalog admits all 72 entries including the final mixed stage", async () => {
  const {combatSessions,insertCombatDuels} = await import("../packages/core/src/combat.js");
  const stages = combatSessions.map(s => ({session:s.id, agents:4, population:8, episodes:6,
    ticksPerEpisode:240,tickMs:100,seed:43,runIds:[]}));
  const plan = [...insertCombatDuels(stages,0,20),{...stages.at(-1)!,continuous:true}];
  assert.equal(plan.length,72);
  for (const [index,stage] of plan.entries()) {
    const spec = runSchema.parse({...base,stage:"pvp",mode:"minecraft",component:"pipeline",agents:4,
      combat:stage.session,combatDuel:stage.duel,continuous:stage.continuous,
      combatFullRunId:"00000000-0000-4000-8000-000000000183", combatFullRunStage:index});
    assert.equal(spec.combatFullRunStage,index);
  }
});
test("ordered combat retries a failed evaluation, respects a saved 70% gate, and enters ongoing mixed combat", async () => {
  const planId = "00000000-0000-4000-8000-000000000181";
  const mobId = "00000000-0000-4000-8000-000000000182";
  const evaluationId = "00000000-0000-4000-8000-000000000183";
  const duelId = "00000000-0000-4000-8000-000000000184";
  const continuedId = "00000000-0000-4000-8000-000000000185";
  const nextEvaluationId = "00000000-0000-4000-8000-000000000186";
  const createdAt = new Date().toISOString();
  const spec = {
    ...base, stage: "pvp", combat: "C1", mode: "minecraft", component: "pipeline",
    agents: 4, combatPopulation: 8, episodes: 6, combatFullRunId: planId, combatFullRunStage: 0,
  } as const;
  const completed = { status: "completed", progress: 1, createdAt, updatedAt: createdAt } as const;
  store.saveRun({ ...completed, id: mobId, spec, episode: 6 });
  store.saveRun({ ...completed, id: duelId, episode: 18, spec: {
    ...spec, combatDuel: true, episodes: 18, combatFullRunStage: 1,
  } });
  for (const id of [mobId,continuedId,duelId]) {
    const dir = join(process.env.ARTIFACT_DIR!,id);
    await mkdir(dir,{recursive:true});
    await writeFile(join(dir,"checkpoint.json"),JSON.stringify({resumeState:{hasChampion:true,diversity:{finalistSlots:[0]}}}));
  }
  const stage = { session: "C1", agents: 4, population: 8, episodes: 6, ticksPerEpisode: 120, tickMs: 100, seed: 42 } as const;
  store.saveCombatFullRun({
    id: planId, curriculum: "catalog", catalogMinWinRate: 0.7, status: "running", stageIndex: 0, createdAt, updatedAt: createdAt,
    stages: [
      { ...stage, runIds: [mobId], startEpisode: 0, evaluationRunId: evaluationId },
      { ...stage, duel: true, runIds: [duelId], startEpisode: 12 },
    ],
  });
  async function saveEvaluation(id:string, source:string, round:number,
    panel:import("@mlcraft/core").CombatPanel, wins:number, status:"completed"|"failed"="completed") {
    const episodes = panel.startsWith("confirm") ? 8 : 4;
    const seed = 42 + round*7919 + (panel.startsWith("repeat") ? 148 : 0);
    const league = panel === "league";
    store.saveRun({...completed,id,status,episode:episodes,spec:{
      ...spec,component:"evaluation",combatSource:source,episodes,seed,
      combatFullRunStage:round===3?1:0,combatCandidate:source===duelId?undefined:0,combatPanel:panel,
      ...(league ? {combatDuel:true,combatOpponent:{session:"C1" as const,runId:continuedId,slot:0}} : {}),
    }});
    const artifactDir = join(process.env.ARTIFACT_DIR!, id);
    await mkdir(artifactDir, { recursive: true });
    await writeFile(join(artifactDir, "combat-trials.jsonl"),
      Array.from({ length: episodes }, (_, index) => JSON.stringify({
        episode: index + 1, trials: 4, wins: Math.max(0,Math.min(4,wins-4*index)),
        scenario:"C1",panel,scenarioSeed:seed+(league ? Math.ceil((index+1)/2) : index+1)*37,
        ...(league ? {wins:1,draws:1,league:{wins:1,draws:1,losses:0,seat:index%2}} : {}),
      })).join("\n"));
  }
  async function waitForPlan(matches: (plan: NonNullable<ReturnType<typeof store.combatFullRun>>) => boolean) {
    for (let attempt = 0; attempt < 550; attempt++) {
      const plan = store.combatFullRun(planId)!;
      if (matches(plan)) return plan;
      if (plan.status === "failed") throw new Error(plan.error);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`Combat plan did not advance: ${JSON.stringify(store.combatFullRun(planId))}`);
  }
  await saveEvaluation("00000000-0000-4000-8000-000000000187",mobId,1,"screen",13);
  await saveEvaluation("00000000-0000-4000-8000-000000000188",mobId,1,"confirmA",22);
  await saveEvaluation(evaluationId,mobId,1,"confirmB",22,"failed");
  const retry = await waitForPlan((plan) => plan.retryAt !== undefined);
  assert.equal(retry.status, "running");
  assert.equal(retry.stageIndex, 0);
  assert.ok(retry.retryAt! > Date.now());
  const evaluation = store.getRun(evaluationId)!;
  store.saveRun({ ...evaluation, status: "completed" });
  store.saveCombatFullRun({ ...retry, retryAt: Date.now() - 1 });

  const training = await waitForPlan((plan) => plan.status === "running" && plan.stages[0].episodes === 12);
  assert.equal(training.stageIndex, 0);
  assert.equal(training.stages[0].minWinRate, 0.7);
  assert.equal(training.stages[0].evaluationWinRate, 22 / 32);
  assert.equal(training.stages[0].evaluationRunId, undefined);

  store.saveRun({ ...completed, id: continuedId, episode: 12, spec: {
    ...spec, combatResume: mobId, episodes: 12,
  } });
  await saveEvaluation("00000000-0000-4000-8000-000000000189",continuedId,2,"screen",14);
  await saveEvaluation("00000000-0000-4000-8000-000000000190",continuedId,2,"confirmA",23);
  await saveEvaluation(nextEvaluationId,continuedId,2,"confirmB",23);
  await saveEvaluation("00000000-0000-4000-8000-000000000191",continuedId,3,"reference",12);
  await saveEvaluation("00000000-0000-4000-8000-000000000192",duelId,3,"regression",9);
  await saveEvaluation("00000000-0000-4000-8000-000000000193",continuedId,3,"repeatReference",13);
  await saveEvaluation("00000000-0000-4000-8000-000000000194",duelId,3,"repeatRegression",9);
  await saveEvaluation("00000000-0000-4000-8000-000000000195",duelId,3,"league",4);
  const mixed = await waitForPlan((plan) => plan.stageIndex === 2);
  assert.equal(mixed.retention?.C1?.practice,true);
  assert.equal(mixed.league?.results[0].change,8);
  assert.equal(mixed.status, "running");
  assert.equal(mixed.stages[0].review?.scores.at(-1)?.runId, nextEvaluationId);
  assert.equal(mixed.stages[0].champion?.runId,continuedId);
  assert.equal(mixed.stages[1].review?.regressionDelta,-3/16);
  assert.equal(mixed.stages[0].evaluationWinRate, 23 / 32);
  assert.equal(mixed.stages[1].minWinRate, undefined);
  assert.equal(mixed.stages[1].evaluationRunId, undefined);
  assert.equal(mixed.stages[2].continuous, true);
  assert.equal((await post(`/phase3d/full-runs/${planId}/cancel`)).statusCode, 200);
});
test("Phase 3C exposes executable targeting and mining sessions", async () => {
  const sessions = await app.inject({ url: "/phase3c/sessions", headers });
  assert.equal(sessions.statusCode, 200);
  assert.deepEqual(
    sessions.json().map((session: { id: string }) => session.id),
    ["A0", "A1", "M0", "M1", "M2", "M3", "M4", "M5"],
  );
  assert.equal(
    (await post("/phase3c/sessions", { session: "P0" })).statusCode,
    400,
  );
  assert.equal(
    (await post("/runs", { ...base, stage: "interaction", interaction: "M0" }))
      .statusCode,
    400,
  );
  const affordance = await post("/phase3c/affordances", {
    request: { skill: "CRAFT", target: { recipe: "iron_pickaxe" } },
    state: {
      inventory: { iron_ingot: 1, stick: 2 },
      workstations: ["crafting_table"],
    },
  });
  assert.equal(affordance.statusCode, 200);
  assert.deepEqual(affordance.json(), {
    executable: false,
    reason: "MISSING_INGREDIENT",
    missing: [{ item: "iron_ingot", count: 2 }],
  });
  const plans = await app.inject({ url: "/phase3c/full-runs", headers });
  assert.equal(plans.statusCode, 200);
  assert.ok(Array.isArray(plans.json()));
  const incomplete = await post("/phase3c/full-runs", {
    agents: 2,
    episodesPerStage: 5,
    ticksPerEpisode: 60,
    tickMs: 100,
    seed: 42,
  });
  assert.equal(incomplete.statusCode, 400);
  assert.match(incomplete.body, /whole NEAT evolutions/);
  const stageGenerations = sessions
    .json()
    .map((session: { id: string }, index: number) => ({
      session: session.id,
      generations: index + 1,
    }));
  const duplicate = await post("/phase3c/full-runs", {
    agents: 2,
    stages: stageGenerations.map(
      (stage: { session: string; generations: number }, index: number) =>
        index === 1 ? { ...stage, session: "A0" } : stage,
    ),
    ticksPerEpisode: 60,
    tickMs: 100,
    seed: 42,
  });
  assert.equal(duplicate.statusCode, 400);
  assert.match(duplicate.body, /ordered Phase 3C stages/);
  const tooMany = await post("/phase3c/full-runs", {
    agents: 2,
    stages: stageGenerations.map(
      (stage: { session: string; generations: number }) =>
        stage.session === "M5" ? { ...stage, generations: 8334 } : stage,
    ),
    ticksPerEpisode: 60,
    tickMs: 100,
    seed: 42,
  });
  assert.equal(tooMany.statusCode, 400);
  assert.match(tooMany.body, /100,000 trial episodes/);
});

test("Phase 3C clears saved models while retaining training history", async () => {
  const id = "00000000-0000-4000-8000-000000000423";
  const now = new Date().toISOString();
  const artifact = join(process.env.ARTIFACT_DIR!, id);
  await mkdir(artifact, { recursive: true });
  for (const file of [
    "checkpoint.json",
    "models.json",
    "models-detail.json",
    "interaction-trials.jsonl",
  ])
    await writeFile(join(artifact, file), "{}\n");
  const spec = runSchema.parse({
    stage: "interaction",
    interaction: "A0",
    mode: "minecraft",
    arena: interactionArena("A0"),
    setup: interactionSetup("A0"),
  });
  store.saveRun({
    id,
    spec,
    status: "completed",
    episode: 3,
    progress: 1,
    createdAt: now,
    updatedAt: now,
  });
  const listed = await app.inject({ url: "/phase3c/saved-models", headers });
  assert.equal(listed.statusCode, 200);
  assert.ok(listed.json().checkpointRunIds.includes(id));
  assert.equal(
    (await post("/phase3c/saved-models/clear", { confirm: "wrong" }))
      .statusCode,
    400,
  );
  store.saveRun({
    id,
    spec,
    status: "paused",
    episode: 3,
    progress: 1,
    createdAt: now,
    updatedAt: now,
  });
  assert.equal(
    (
      await post("/phase3c/saved-models/clear", {
        confirm: "CLEAR INTERACTION CHECKPOINTS",
      })
    ).statusCode,
    409,
  );
  store.saveRun({
    id,
    spec,
    status: "completed",
    episode: 3,
    progress: 1,
    createdAt: now,
    updatedAt: now,
  });
  const cleared = await post("/phase3c/saved-models/clear", {
    confirm: "CLEAR INTERACTION CHECKPOINTS",
  });
  assert.equal(cleared.statusCode, 200);
  assert.ok(cleared.json().removedFiles >= 3);
  for (const file of ["checkpoint.json", "models.json", "models-detail.json"])
    await assert.rejects(access(join(artifact, file)));
  await access(join(artifact, "interaction-trials.jsonl"));
  assert.ok(store.getRun(id));
  assert.ok(
    !(await app.inject({ url: "/phase3c/saved-models", headers }))
      .json()
      .checkpointRunIds.includes(id),
  );
});

test("Phase 3C previous stage reuses the newest population and preserves earlier runs", async () => {
  const sourceId = "00000000-0000-4000-8000-000000000421";
  const oldId = "00000000-0000-4000-8000-000000000420";
  const planId = "00000000-0000-4000-8000-000000000422";
  const now = new Date().toISOString();
  const spec = {
    stage: "interaction",
    interaction: "A1",
    mode: "minecraft",
    component: "pipeline",
    backend: "mineflayer",
    agents: 8,
    episodes: 3,
    ticksPerEpisode: 60,
    tickMs: 100,
    seed: 42,
  } as import("@mlcraft/core").RunSpec;
  const population = new MotorNeat(spec, process.env.ARTIFACT_DIR);
  for (let episode = 0; episode < 3; episode++) {
    for (let index = 0; index < 8; index++) {
      population.assign(index);
      population.observe(index, 1, true);
    }
    population.endEpisode();
  }
  assert.equal(population.checkpoint().generation, 1);
  await mkdir(join(process.env.ARTIFACT_DIR!, sourceId), { recursive: true });
  await writeFile(
    join(process.env.ARTIFACT_DIR!, sourceId, "checkpoint.json"),
    JSON.stringify(population.checkpoint()),
  );
  store.saveRun({
    id: sourceId,
    spec,
    status: "completed",
    episode: 3,
    progress: 1,
    createdAt: now,
    updatedAt: now,
  });
  store.saveInteractionFullRun({
    id: planId,
    status: "paused",
    stageIndex: 1,
    stages: [
      {
        session: "A0",
        agents: 8,
        episodes: 3,
        ticksPerEpisode: 60,
        tickMs: 100,
        seed: 42,
        runIds: [oldId],
      },
      {
        session: "A1",
        agents: 8,
        episodes: 3,
        ticksPerEpisode: 60,
        tickMs: 100,
        seed: 42,
        runIds: [sourceId],
      },
    ],
    createdAt: now,
    updatedAt: now,
  });
  const response = await post(`/phase3c/full-runs/${planId}/previous-stage`);
  assert.equal(response.statusCode, 200);
  for (
    let attempt = 0;
    attempt < 20 && store.interactionFullRun(planId)?.stageIndex !== 0;
    attempt++
  )
    await new Promise((resolve) => setTimeout(resolve, 25));
  const plan = store.interactionFullRun(planId)!;
  assert.equal(plan.stageIndex, 0);
  assert.equal(plan.navigationSourceRunId, sourceId);
  assert.deepEqual(
    plan.stages.map((stage) => stage.runStartIndex),
    [1, 1],
  );
  assert.deepEqual(
    plan.stages.map((stage) => stage.runIds),
    [[oldId], [sourceId]],
  );
  plan.status = "cancelled";
  store.saveInteractionFullRun(plan);
});

test("combat continuation explains a missing population checkpoint", async () => {
  const id = "00000000-0000-4000-8000-000000000123";
  const now = new Date().toISOString();
  store.saveRun({
    id,
    spec: {
      ...base,
      stage: "pvp",
      combat: "C0",
      mode: "minecraft",
      component: "pipeline",
    },
    status: "failed",
    episode: 0,
    progress: 0,
    createdAt: now,
    updatedAt: now,
  });
  const response = await post("/phase3d/resume", {
    runId: id,
    additionalEpisodes: 8,
  });
  assert.equal(response.statusCode, 400);
  assert.match(response.body, /no population checkpoint/i);
  assert.doesNotMatch(response.body, /ENOENT/);
});
test("Full Run rejects incomplete and unsafe stage sequences before launching", async () => {
  const stages = Array.from({ length: 9 }, (_, index) => ({
    session: `M${index}`,
    agents: 4,
    episodes: index === 8 ? 12 : 24,
    ticksPerEpisode: 80,
    tickMs: 100,
    seed: 42 + index,
    backend: "mineflayer",
    minSuccessRate: 0,
    maxAttempts: 1,
  }));
  assert.equal(
    (await post("/phase3a/full-runs", { stages: stages.slice(0, 8) }))
      .statusCode,
    400,
  );
  assert.equal(
    (
      await post("/phase3a/full-runs", {
        stages: stages.map((stage, index) =>
          index === 8 ? { ...stage, seed: stages[7].seed } : stage,
        ),
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (
      await post("/phase3a/full-runs", {
        stages: stages.map((stage, index) =>
          index === 0 ? { ...stage, episodes: 1 } : stage,
        ),
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (
      await post("/phase3a/full-runs", {
        stages: stages.map((stage, index) =>
          index === 3 ? { ...stage, agents: 3 } : stage,
        ),
      })
    ).statusCode,
    400,
  );
  const plans = await app.inject({ url: "/phase3a/full-runs", headers });
  assert.equal(plans.statusCode, 200);
  assert.deepEqual(plans.json(), []);
});
test("default Minecraft admission requires reset support and simulator players cannot be watched", async () => {
  const absentServer = await post("/runs", { stage: "movement", agents: 1 });
  assert.equal(absentServer.statusCode, 400);
  assert.match(absentServer.json().error, /spawning and generation resets/);
  const runResponse = await post("/runs", {
    ...base,
    agents: 1,
    startPaused: true,
  });
  assert.equal(runResponse.statusCode, 201);
  const run = runResponse.json();
  await waitFor(run.id, "paused");
  assert.equal(store.agents(run.id).length, 1);
  assert.equal(store.agents(run.id)[0].ticks, 0);
  assert.ok(store.agents(run.id)[0].position);
  const watch = await post(`/runs/${run.id}/watch`, {
    username: `rl_${run.id.slice(0, 6)}_0`,
  });
  assert.equal(watch.statusCode, 400);
  await post(`/runs/${run.id}/cancel`);
});
test("isolated simulator run completes, persists measurements and exports checkpoint", async () => {
  const response = await post("/runs", base);
  assert.equal(response.statusCode, 201);
  const run = response.json();
  await waitFor(run.id, "completed");
  assert.ok(store.metrics(run.id).length >= 2);
  assert.equal(store.getRun(run.id)?.progress, 1);
  const timing = store.getRun(run.id)!.timing!;
  assert.equal(timing.tick, base.ticksPerEpisode);
  assert.ok(timing.totalElapsedMs >= timing.generationElapsedMs);
  assert.ok(timing.lastGenerationMs! >= base.ticksPerEpisode * base.tickMs);
  assert.equal(timing.advancing, false);
  assert.ok(store.logs(run.id).some((l) => l.message.includes("placeholders")));
  const artifact = await app.inject({
    url: `/runs/${run.id}/artifacts/checkpoint.json`,
    headers,
  });
  assert.equal(artifact.statusCode, 200);
  assert.equal(artifact.json().kind, "placeholder");
  assert.equal(artifact.json().model, null);
  const invalid = await app.inject({
    url: `/runs/${run.id}/artifacts/secret`,
    headers,
  });
  assert.equal(invalid.statusCode, 400);
});
test("pause acknowledges at a tick boundary, resume continues, queue respects capacity and cancellation frees slots", async () => {
  const first = (
    await post("/runs", { ...base, ticksPerEpisode: 1000, tickMs: 50 })
  ).json();
  const second = (await post("/runs", base)).json();
  assert.equal(second.status, "queued");
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal((await post(`/runs/${first.id}/pause`)).statusCode, 200);
  await waitFor(first.id, "paused");
  const pausedTiming = store.getRun(first.id)!.timing!;
  assert.equal(pausedTiming.advancing, false);
  const progress = store.getRun(first.id)!.progress;
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(store.getRun(first.id)!.progress, progress);
  assert.deepEqual(store.getRun(first.id)!.timing, pausedTiming);
  assert.equal((await post(`/runs/${first.id}/resume`)).statusCode, 200);
  await waitFor(first.id, "running");
  assert.equal((await post(`/runs/${first.id}/cancel`)).statusCode, 200);
  assert.equal(store.getRun(first.id)!.status, "cancelled");
  await waitFor(second.id, "completed");
  assert.equal((await post(`/runs/${second.id}/pause`)).statusCode, 400);
});
test("environment component and evaluation execute independently", async () => {
  for (const component of ["environment", "evaluation"]) {
    const run = (await post("/runs", { ...base, component })).json();
    await waitFor(run.id, "completed");
    assert.equal(store.getRun(run.id)?.spec.component, component);
  }
});
test("server start reports missing jar clearly", async () => {
  const response = await post("/server/start");
  assert.equal(response.statusCode, 400);
  assert.match(response.json().error, /jar missing/);
});
test("restart marks orphaned runs interrupted, retains queue and durable history", () => {
  const path = join(dir, "recovery.sqlite");
  const database = new Store(path);
  const now = new Date().toISOString();
  const running = {
    id: "running",
    status: "running" as const,
    spec: {
      ...base,
      component: "pipeline" as const,
      stage: "movement" as const,
      mode: "simulator" as const,
    },
    createdAt: now,
    updatedAt: now,
    episode: 1,
    progress: 0.3,
  };
  database.saveRun(running);
  database.saveRun({ ...running, id: "queued", status: "queued" });
  database.close();
  const reopened = new Store(path);
  reopened.recover();
  assert.equal(reopened.getRun("running")?.status, "interrupted");
  assert.equal(reopened.queued()[0].id, "queued");
  reopened.close();
});
test("server lifecycle observes readiness, samples TPS, rejects multi-line commands and stops its owned process", async () => {
  const { MinecraftServer } = await import("../apps/control/src/server.js");
  await mkdir(join(dir, "server"), { recursive: true });
  await writeFile(join(dir, "server", "server.jar"), "test fixture");
  await writeFile(join(dir, "server", "eula.txt"), "eula=false\n");
  const fixture = join(dir, "fake-server.cjs");
  await writeFile(
    fixture,
    `console.log('Done (0.1s)!');process.stdin.setEncoding('utf8');process.stdin.on('data',s=>{for(const command of s.trim().split(/\\r?\\n/)){if(command==='stop')process.exit(0);if(command==='tps')console.log('TPS from last 1m, 5m, 15m: 20.0, 20.0, 20.0');}});`,
  );
  const server = new MinecraftServer(
    store,
    () => {},
    (_command, _args, options) => spawn(process.execPath, [fixture], options),
  );
  assert.throws(() => server.start(), /EULA/);
  await writeFile(join(dir, "server", "eula.txt"), "eula=true\n");
  async function until(predicate: () => boolean) {
    const start = Date.now();
    while (!predicate()) {
      if (Date.now() - start > 5000)
        throw new Error("Server fixture timed out");
      await new Promise((r) => setTimeout(r, 30));
    }
  }
  try {
    server.start();
    await until(() => server.state.status === "running");
    assert.throws(() => server.start(), /already exists/);
    assert.throws(() => server.command("say hello\nstop"), /Invalid/);
    assert.throws(() => server.command("stop"), /lifecycle/);
    server.command("tps");
    await until(() => server.state.tps === 20);
    await server.stop();
    assert.equal(server.state.status, "stopped");
  } finally {
    await server.stop();
  }
});
test("unsupported Java is retained as the startup error even when Paper exits with code zero", async () => {
  const { MinecraftServer } = await import("../apps/control/src/server.js");
  const fixture = join(dir, "unsupported-java.cjs");
  await writeFile(
    fixture,
    "console.log('Unsupported Java detected (69.0). Only up to Java 17 is supported.');",
  );
  const server = new MinecraftServer(
    store,
    () => {},
    (_command, _args, options) => spawn(process.execPath, [fixture], options),
  );
  server.start();
  const start = Date.now();
  while (
    !store
      .logs()
      .some(
        (l) =>
          l.message === server.state.error &&
          l.message.includes("requires Java 17"),
      )
  ) {
    if (Date.now() - start > 5000)
      throw new Error("Unsupported Java fixture timed out");
    await new Promise((r) => setTimeout(r, 30));
  }
  assert.equal(server.state.status, "failed");
  assert.match(server.state.error!, /requires Java 17/);
  assert.match(server.state.error!, /JAVA_PATH/);
  await server.stop();
});

test("world API blocks changes during server activity and queued Minecraft runs, validates input, and records run world provenance", async () => {
  const settings = {
    type: "survival",
    seed: "123",
    difficulty: "normal",
    gamemode: "survival",
    structures: true,
    flat: {
      biome: "minecraft:plains",
      layers: [{ block: "minecraft:bedrock", height: 1 }],
    },
  };
  server.state = { status: "running" };
  assert.equal(
    (await post("/worlds", { name: "Protected", settings })).statusCode,
    400,
  );
  server.state = { status: "stopped" };
  const now = new Date().toISOString();
  const id = "44444444-4444-4444-8444-444444444444";
  store.saveRun({
    id,
    spec: {
      ...base,
      stage: "movement",
      mode: "minecraft",
      component: "pipeline",
    },
    status: "queued",
    episode: 0,
    progress: 0,
    createdAt: now,
    updatedAt: now,
  });
  assert.equal(
    (await post("/worlds", { name: "Protected", settings })).statusCode,
    400,
  );
  store.saveRun({ ...store.getRun(id)!, status: "cancelled" });
  assert.equal(
    (
      await post("/worlds", {
        name: "Invalid",
        settings: { ...settings, seed: "\nserver-ip=evil" },
      })
    ).statusCode,
    400,
  );
  const response = await post("/worlds", { name: "Survival trial", settings });
  assert.equal(response.statusCode, 200, response.body);
  const catalog = response.json();
  const context = await worlds.context();
  assert.equal(context?.generationId, catalog.active.generationId);
  const simulator = (
    await post("/runs", { ...base, ticksPerEpisode: 1000, tickMs: 50 })
  ).json();
  // Admission requires the generation-reset plugin even for queued live runs.
  server.state = { status: "running", setupReady: true, rulesReady: true };
  const queuedResponse = await post("/runs", { ...base, mode: "minecraft" });
  server.state = { status: "stopped" };
  assert.equal(queuedResponse.statusCode, 201, queuedResponse.body);
  const queued = queuedResponse.json();
  assert.equal(queued.status, "queued");
  assert.equal(queued.world.generationId, context?.generationId);
  assert.equal(
    (
      await post(`/worlds/${catalog.active.profileId}/reset`, {
        generationId: catalog.active.generationId,
      })
    ).statusCode,
    400,
  );
  await post(`/runs/${queued.id}/cancel`);
  await post(`/runs/${simulator.id}/cancel`);
  const recordedId = "55555555-5555-4555-8555-555555555555";
  store.saveRun({
    id: recordedId,
    spec: {
      ...base,
      stage: "movement",
      mode: "minecraft",
      component: "pipeline",
    },
    world: context,
    status: "completed",
    episode: 2,
    progress: 1,
    createdAt: now,
    updatedAt: now,
  });
  await post(`/worlds/${catalog.active.profileId}/reset`, {
    generationId: catalog.active.generationId,
    randomSeed: false,
  });
  server.state = { status: "running", setupReady: true, rulesReady: true };
  const rerun = await post(`/runs/${recordedId}/rerun`);
  server.state = { status: "stopped" };
  assert.equal(rerun.statusCode, 400);
  assert.match(rerun.json().error, /recorded world generation/);
});
test("dashboard preset CRUD persists setups and editing/deleting a preset cannot change a queued run snapshot", async () => {
  const setup = {
    ...DEFAULT_AGENT_SETUP,
    items: [
      { slot: 0, item: "minecraft:iron_axe", count: 1 },
      { slot: 1, item: "minecraft:stone", count: 16 },
    ],
  };
  const preset = (
    await post("/agent-presets", { name: "Wood tools", setup })
  ).json();
  assert.ok(preset.id);
  assert.equal(
    (await app.inject({ url: "/agent-presets", headers })).json().presets[0]
      .name,
    "Wood tools",
  );
  const first = (
    await post("/runs", { ...base, setup, ticksPerEpisode: 1000, tickMs: 50 })
  ).json();
  const queued = (await post("/runs", { ...base, setup })).json();
  assert.equal(queued.status, "queued");
  await post(`/agent-presets/${preset.id}`, {
    name: "Changed",
    setup: { ...setup, items: [] },
  });
  await post(`/agent-presets/${preset.id}/delete`);
  assert.equal(store.getRun(queued.id)?.spec.setup?.items.length, 2);
  await post(`/runs/${first.id}/cancel`);
  await waitFor(queued.id, "completed");
  assert.deepEqual(store.agents(queued.id)[0].inventory, {
    iron_axe: 1,
    stone: 16,
  });
  assert.equal(store.agents(queued.id)[0].reward, 0);
  const artifact = await app.inject({
    url: `/runs/${queued.id}/artifacts/config.json`,
    headers,
  });
  assert.equal(artifact.json().spec.setup.items.length, 2);
  assert.equal(
    (await post("/runs", { ...base, mode: "minecraft", setup })).statusCode,
    400,
  );
  assert.equal(
    (
      await post("/agent-presets", {
        name: "Bad",
        setup: {
          ...setup,
          items: [{ slot: 0, item: "minecraft:iron_axe", count: 64 }],
        },
      })
    ).statusCode,
    400,
  );
});

test("preparation is supervised, excludes live operations and reports failure without altering worlds", async () => {
  server.state = { status: "running" };
  const blocked = await post("/server/prepare");
  assert.equal(blocked.statusCode, 400);
  assert.match(blocked.json().error, /Stop Minecraft/);
  server.state = { status: "stopped" };
  const beforeWorld = await worlds.context();
  const started = await post("/server/prepare", {
    sourceJar: join(dir, "missing-paper.jar"),
  });
  assert.equal(started.statusCode, 200, started.body);
  assert.equal(started.json().status, "running");
  const startServer = await post("/server/start");
  assert.equal(startServer.statusCode, 400);
  assert.match(startServer.json().error, /preparation/);
  assert.equal((await post("/server/prepare")).statusCode, 400);
  const live = await post("/runs", { ...base, mode: "minecraft" });
  assert.equal(live.statusCode, 400);
  assert.match(live.json().error, /preparation/);
  const change = await post("/worlds", {
    name: "Cannot overlap preparation",
    settings: beforeWorld!.settings,
  });
  assert.equal(change.statusCode, 400);
  assert.match(change.json().error, /preparation/);
  const deadline = Date.now() + 10000;
  let status = "running";
  while (Date.now() < deadline && status === "running") {
    await new Promise((resolve) => setTimeout(resolve, 50));
    status = (await app.inject({ url: "/snapshot", headers })).json()
      .preparation.status;
  }
  assert.equal(status, "failed");
  assert.ok(
    store
      .logs()
      .some(
        (entry) =>
          entry.source === "preparation" &&
          entry.level === "error" &&
          entry.message.length > 0,
      ),
    JSON.stringify(
      store.logs().filter((entry) => entry.source === "preparation"),
    ),
  );
  assert.deepEqual(await worlds.context(), beforeWorld);
});
test("arena preset API validates geometry, preserves submitted blueprints, and requires managed plugin readiness for runs", async () => {
  const { DEFAULT_ARENA_SPEC } = await import("@mlcraft/core");
  const created = await post("/arena-presets", {
    name: "Training cage",
    blueprint: DEFAULT_ARENA_SPEC.blueprint,
  });
  assert.equal(created.statusCode, 200, created.body);
  const preset = created.json();
  assert.equal(
    (await app.inject({ url: "/arena-presets", headers })).json().presets[0].id,
    preset.id,
  );
  assert.equal(
    (
      await post(`/arena-presets/${preset.id}`, {
        name: "Updated",
        blueprint: { ...preset.blueprint, width: 9 },
      })
    ).statusCode,
    200,
  );
  assert.equal(store.arenaPreset(preset.id)!.blueprint.width, 9);
  assert.equal(
    (await post(`/arena-presets/${preset.id}/delete`)).statusCode,
    200,
  );
  assert.equal(
    (
      await post("/arena-presets", {
        name: "Invalid",
        blueprint: { ...preset.blueprint, width: 100 },
      })
    ).statusCode,
    400,
  );
  const unready = await post("/runs", {
    ...base,
    mode: "minecraft",
    arena: DEFAULT_ARENA_SPEC,
  });
  assert.equal(unready.statusCode, 400);
  assert.match(unready.json().error, /arena plugin/);
  assert.equal(
    (await post("/runs", { ...base, arena: DEFAULT_ARENA_SPEC })).statusCode,
    400,
  );
});

test("motor and combat stage navigation retain history and reset the target pass", async () => {
  const now = new Date().toISOString();
  for (const [kind, planId, runId] of [
    [
      "motor",
      "00000000-0000-4000-8000-000000000431",
      "00000000-0000-4000-8000-000000000432",
    ],
    [
      "combat",
      "00000000-0000-4000-8000-000000000441",
      "00000000-0000-4000-8000-000000000442",
    ],
  ] as const) {
    const spec = {
      stage: kind === "motor" ? "motor" : "pvp",
      mode: "minecraft",
      component: "pipeline",
      ...(kind === "motor" ? { motor: "M1" } : { combat: "C1" }),
      agents: 8,
      episodes: 3,
      ticksPerEpisode: 60,
      tickMs: 100,
      seed: 42,
    } as import("@mlcraft/core").RunSpec;
    await mkdir(join(process.env.ARTIFACT_DIR!, runId), { recursive: true });
    await writeFile(
      join(process.env.ARTIFACT_DIR!, runId, "checkpoint.json"),
      JSON.stringify({
        kind: "neat-rl",
        generation: 1,
        resumeState: {},
        population: Array.from({ length: 8 }, () => ({})),
      }),
    );
    store.saveRun({
      id: runId,
      spec,
      status: "cancelled",
      episode: 3,
      progress: 1,
      createdAt: now,
      updatedAt: now,
    });
    if (kind === "motor") {
      const stage = (session: "M0" | "M1", runIds: string[]) => ({
        session,
        agents: 8,
        episodes: 3,
        ticksPerEpisode: 60,
        tickMs: 100,
        seed: 42,
        backend: "mineflayer" as const,
        minSuccessRate: 0,
        maxAttempts: 1,
        runIds,
      });
      store.saveMotorFullRun({
        id: planId,
        status: "paused",
        stageIndex: 1,
        stages: [
          stage("M0", ["00000000-0000-4000-8000-000000000430"]),
          stage("M1", [runId]),
        ],
        createdAt: now,
        updatedAt: now,
      });
    } else {
      const stage = (session: "C0" | "C1", runIds: string[]) => ({
        session,
        agents: 8,
        episodes: 3,
        ticksPerEpisode: 60,
        tickMs: 100,
        seed: 42,
        startEpisode: 3,
        runIds,
      });
      store.saveCombatFullRun({
        id: planId,
        status: "paused",
        stageIndex: 1,
        stages: [
          stage("C0", ["00000000-0000-4000-8000-000000000440"]),
          stage("C1", [runId]),
        ],
        createdAt: now,
        updatedAt: now,
      });
    }
    const route = kind === "motor" ? "phase3a" : "phase3d";
    assert.equal(
      (await post(`/${route}/full-runs/${planId}/previous-stage`)).statusCode,
      200,
    );
    for (let attempt = 0; attempt < 20; attempt++) {
      const plan =
        kind === "motor"
          ? store.motorFullRun(planId)
          : store.combatFullRun(planId);
      if (plan?.stageIndex === 0) break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    if (kind === "motor") {
      const plan = store.motorFullRun(planId)!;
      assert.equal(plan.stageIndex, 0);
      assert.equal(plan.navigationSourceRunId, runId);
      assert.deepEqual(
        plan.stages.map((stage) => stage.runStartIndex),
        [1, 1],
      );
      plan.status = "cancelled";
      store.saveMotorFullRun(plan);
    } else {
      const plan = store.combatFullRun(planId)!;
      assert.equal(plan.stageIndex, 0);
      assert.equal(plan.navigationSourceRunId, runId);
      assert.deepEqual(
        plan.stages.map((stage) => stage.runStartIndex),
        [1, 1],
      );
      assert.deepEqual(
        plan.stages.map((stage) => stage.startEpisode),
        [undefined, undefined],
      );
      plan.status = "cancelled";
      store.saveCombatFullRun(plan);
    }
  }
});

test("stage navigation leaves a run in place until a population checkpoint exists", async () => {
  const id = "00000000-0000-4000-8000-000000000451";
  const now = new Date().toISOString();
  store.saveInteractionFullRun({
    id,
    status: "paused",
    stageIndex: 0,
    stages: ["A0", "A1"].map((session) => ({
      session: session as "A0" | "A1",
      agents: 8,
      episodes: 3,
      ticksPerEpisode: 60,
      tickMs: 100,
      seed: 42,
      runIds: [],
    })),
    createdAt: now,
    updatedAt: now,
  });
  const result = await post(`/phase3c/full-runs/${id}/next-stage`);
  assert.equal(result.statusCode, 400);
  assert.match(result.body, /no transferable population checkpoint/);
  const plan = store.interactionFullRun(id)!;
  assert.equal(plan.status, "paused");
  assert.equal(plan.stageIndex, 0);
  assert.equal(plan.pendingStageIndex, undefined);
});
