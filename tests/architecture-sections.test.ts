import assert from "node:assert/strict";
import test from "node:test";
import type { Run } from "@mlcraft/core";
import {
  components,
  assessmentRuns,
  runName,
  isGoal,
  isWorkspaceStage,
  runStage,
} from "../apps/dashboard/lib/training-progress.js";
import {
  memoryFlow,
  memorySources,
} from "../apps/dashboard/lib/memory-flow.js";
import { inputStatus } from "../apps/dashboard/lib/architecture-status.js";
import {
  curriculumCode,
  trainingDestination,
  matchesPhase,
  previousStageNames,
  originalPhase,
  stageCode,
  sections,
  trainingGroups,
  trainingStages,
  workspaceSection,
} from "../apps/dashboard/lib/training-stages.js";

test("stage cards and navigation distinguish training from qualification", () => {
  for (const [id, expected, legacy] of [
    ["phase4b", "Supervised skill selection", "supervised pre-training"],
    ["phase4r", "Reinforcement learning — skill selection", "skill arbitration"],
    ["phase9", "Integration testing and qualification", "curriculum integration"],
    ["phase10", "Reinforcement learning — full-game progression", "end-to-end"],
  ] as const) {
    const stage = trainingStages.find(s=>s.id===id)!;
    assert.equal(stage.name, expected);
    assert.equal(components[id][0], stage.name);
    assert.ok(previousStageNames(stage).includes(legacy));
  }
  assert.equal(sections.skills.name, "Specialist skill training");
  assert.equal(trainingGroups[8].stages.length,12);
  assert.match(components.phase9[1], /weights frozen/);
});

test("shared lessons stay in the correct workspace and history", () => {
  const shared = {queue:["9A.3"],fineTuneSelector:true};
  const assessment = {queue:["9A.3"]};
  const arena = {queue:["4C.4"]};
  assert.deepEqual(assessmentRuns([shared,assessment,arena],false),[assessment]);
  assert.deepEqual(assessmentRuns([shared,assessment,arena],true),[arena]);
  const run = (spec:unknown)=>({spec} as Run);
  assert.equal(runStage(run({curriculum:{...shared,lesson:"9A.3",selectorStage:"7B"}})), "phase4r");
  assert.equal(runStage(run({curriculum:{...shared,lesson:"9A.3",selectorStage:"10"}})), "phase10");
  assert.equal(runStage(run({simulation:{}})), undefined);
  assert.match(runName(run({simulation:{fullGame:{}}})), /^Phase 10/);
  assert.match(runName(run({simulation:{}})), /^Simulate/);
});

test("7A keeps the supervised link while 7B owns arena suites and agent setup", () => {
  const destination = (stage: string) =>
    trainingDestination(new URLSearchParams("stage=" + stage));
  assert.deepEqual(destination("phase4b"), { id: "phase4b" });
  assert.equal(destination("phase4r").arena, undefined);
  for (const arena of ["phase4a", "phase4b", "phase4c"]) {
    const route = destination("phase4r&arena=" + arena);
    assert.equal(route.id, "phase4r");
    assert.equal(route.arena, arena);
    assert.equal(route.configure, false);
    if (arena !== "phase4b") assert.deepEqual(destination(arena), route);
  }
  const selector = "a7b2f0ff-bd04-4c40-b458-ac5c223caa54";
  for (const stage of ["phase4b", "phase4r"]) {
    assert.equal(destination(stage + "&configure=1").id, "phase4r");
    assert.equal(destination(stage + "&configure=1").configure, true);
    const route = destination(stage + "&selector=" + selector);
    assert.equal(route.id, "phase4r");
    assert.equal(route.selector, selector);
    assert.equal(route.configure, true);
  }
  assert.deepEqual(destination("phase9a"), { id: "phase9a" });
  assert.equal(curriculumCode("4B.1"), "Arena B.1");
  assert.equal(curriculumCode("9A.1"), "9A.1");
});

test("arena runs open 7B and end-to-end updates still open Phase 10", () => {
  const stage = (lesson: string, fineTuneSelector = false) =>
    runStage({ spec: { curriculum: { lesson, fineTuneSelector } } } as Run);
  for (const lesson of ["4A.1", "4B.1", "4C.1"]) {
    assert.equal(stage(lesson), "phase4r");
  }
  assert.equal(stage("4R.1", true), "phase4r");
  assert.equal(stage("9A.1", true), "phase10");
  assert.equal(stage("9A.1"), "phase9");
});

test("the shared roadmap groups partition all stages and preserve the state trainer identity", () => {
  const stages = trainingGroups.flatMap((group) => group.stages);
  assert.deepEqual(
    stages.map((stage) => stage.id).sort(),
    trainingStages.map((stage) => stage.id).sort(),
  );
  const inputs = trainingGroups.find(
    (group) => group.section === sections.inputs,
  )!;
  const goals = trainingGroups.filter(
    (group) => group.section === sections.goals,
  )!;
  assert.deepEqual(
    inputs.stages.map((stage) => stage.code),
    ["1A", "1B", "1C", "1D", "1E", "1F", "1G", "1H"],
  );
  assert.equal(inputs.stages.find((s) => s.id === "phase1b")?.phase, 1);
  assert.deepEqual(
    goals[0].stages.map((stage) => stage.code),
    ["2A", "2B", "2C", "2D", "2E"],
  );
  assert.equal(sections.goals.name, "Goals & Planning");
  assert.equal(sections.memory.name, "Memory");
  assert.deepEqual(
    goals.map((g) => g.stages.length),
    [5, 6, 7],
  );
  assert.deepEqual(
    trainingGroups
      .filter((group) => group.section === sections.memory)
      .map(({ stages }) => stages.length),
    [6, 6],
  );
});

test("planning and memory retain their saved links, trainer and phase-specific metadata", () => {
  for (const [phase, prefix, name, icon, section] of [
    [3, "phase7", "Predictive world model", "ender_pearl", sections.goals],
    [4, "phase8", "Hierarchical planner", "ender_eye", sections.goals],
    [5, "phase5", "Spatial intelligence", "compass", sections.memory],
    [6, "phase6", "Memory systems", "book", sections.memory],
  ] as const) {
    const group = trainingGroups[phase];
    assert.equal(group.name, name);
    assert.equal(group.section, section);
    for (const { id, code, icon: stageIcon } of group.stages) {
      assert.ok(id.startsWith(prefix));
      assert.ok(isWorkspaceStage(id));
      assert.equal(isGoal(id), false);
      assert.equal(workspaceSection(id), section);
      assert.equal(stageIcon, icon);
      assert.equal(code, phase + id.slice(-1).toUpperCase());
      assert.equal(
        trainingDestination(new URLSearchParams({ stage: id })).id,
        id,
      );
    }
  }
  assert.ok(
    trainingGroups[2].stages.every(
      ({ id }) => isGoal(id) && !isWorkspaceStage(id),
    ),
  );
});

test("phase numbers follow the map while controller and checkpoint keys remain stable", () => {
  assert.deepEqual(
    trainingGroups.map((g) => g.phase),
    Array.from({ length: 13 }, (_, i) => i),
  );
  assert.equal(
    new Set(trainingStages.map((s) => s.code)).size,
    trainingStages.length,
  );
  for (const stage of trainingStages) {
    assert.equal(stageCode(stage.id), stage.code);
    assert.equal(matchesPhase(stage, stage.code.toLowerCase()), true);
    assert.equal(matchesPhase(stage, "phase " + stage.phase), true);
  }
  assert.equal(stageCode("phase1b"), "1G");
  assert.equal(stageCode("2g"), "1F");
  assert.equal(stageCode("phase7a"), "3A");
  assert.equal(stageCode("phase8g"), "4G");
  assert.equal(stageCode("phase5a"), "5A");
  assert.equal(stageCode("phase6f"), "6F");
  assert.equal(stageCode("4B.2"), "7B.2");
  assert.equal(stageCode("3C.1"), "8C.1");
  assert.equal(stageCode("3D general/v2/5"), "8D general/v2/5");
  assert.equal(stageCode("C16 duel"), "C16 duel");
  const mining = trainingStages.find((s) => s.id === "phase3c")!;
  assert.equal(originalPhase(mining), 3);
  assert.equal(matchesPhase(mining, "phase 3"), false);
  assert.equal(matchesPhase(mining, "8c"), true);
  assert.equal(matchesPhase(mining, "mining"), undefined);
});

test("model counts exclude datasets, deduplicate checkpoints and keep 1G with inputs", () => {
  const model = { kind: "model", status: "completed" } as const;
  const status = inputStatus(true, [], {
    goals: [
      { id: "legacy", status: "completed" },
      { id: "another", stageId: "phase1a", status: "completed" },
      { id: "state", stageId: "phase1b", status: "completed" },
    ],
    perception: [
      { ...model, stage: "2a", kind: "dataset" },
      { ...model, stage: "2b" },
      { ...model, stage: "2c", status: "failed" },
    ],
    segmentation: [model],
    planning: { jobs: [model], sessions: [{ watch: true }, { watch: false }] },
  });
  assert.equal(status.inputs.training, "2/8 trained");
  assert.equal(status.inputs.qualified, 0);
  const passed = {
    ...model,
    stage: "2d",
    validated: true,
    qualification: { passed: true, metrics: {}, thresholds: {} },
  };
  assert.equal(
    inputStatus(true, [], {
      goals: [],
      segmentation: [],
      perception: [
        passed,
        passed,
        { ...passed, stage: "2g", validated: false },
        { ...passed, status: "running" },
        { ...passed, kind: "dataset", stage: "2b" },
      ],
    }).inputs.qualified,
    1,
  );
  assert.equal(
    status.goals.training,
    "1/5 trained (goals) · Shared model trained",
  );
  assert.equal(status.memory.training, "Shared model trained");
  assert.equal(status.memory.live, "1 live observer");
  assert.equal(status.inputs.live, "0 live curriculum runs");
});

test("only active curriculum runs count, even with multiple sources from one section", () => {
  const run = (goal: string, status: Run["status"], perception?: string) => {
    const sources: Record<string, string> = { goal };
    if (perception) sources.perception = perception;
    return { status, spec: { curriculum: { composition: { sources } } } };
  };
  const status = inputStatus(
    true,
    [
      run("state", "running", "encoder"),
      run("goal", "running"),
      run("goal", "completed", "encoder"),
    ],
    {
      goals: [
        { id: "state", stageId: "phase1b", status: "completed" },
        { id: "goal", stageId: "phase1c", status: "completed" },
      ],
    },
  );
  assert.equal(status.inputs.live, "1 live curriculum run");
  assert.equal(status.goals.live, "1 live curriculum run");
  assert.equal(status.inputs.training, "Training unknown");
  assert.equal(inputStatus(false, [], {}).memory.live, "Live use unknown");
});

test("all memory stages explain their results and distinguish optional and shared training", () => {
  const memory = trainingGroups
    .filter((g) => g.section === sections.memory)
    .flatMap((g) => g.stages);
  const ids = new Set(trainingStages.map((stage) => stage.id));
  for (const { id } of trainingStages) {
    const flow = memoryFlow(id);
    assert.equal(
      !!flow,
      memory.some((stage) => stage.id === id) ||
        trainingStages.some((s) => s.id === id && s.phase >= 2 && s.phase <= 4),
    );
    if (!flow) continue;
    assert.ok(flow.inputs && flow.outputs && flow.evaluation && flow.note);
    for (const { targets } of flow.uses) {
      assert.ok(targets.length);
      for (const target of targets) {
        assert.ok(ids.has(target));
        assert.notEqual(id, target);
        assert.ok(memorySources(target).some((stage) => stage.id === id));
      }
    }
  }
  const stagesWith = (mode: string) =>
    memory.filter((s) => memoryFlow(s.id)?.mode === mode).map((s) => s.code);
  assert.deepEqual(stagesWith("Shared model"), ["5F", "6F"]);
  assert.deepEqual(stagesWith("Optional model"), ["6A", "6D"]);
  assert.deepEqual(memoryFlow("phase5d")?.uses[0].targets, ["phase8d"]);
});

test("consolidation influences retrieval through retention and never feeds summaries into fusion", () => {
  assert.deepEqual(
    memorySources("phase6e").map((s) => s.code),
    ["6B"],
  );
  assert.deepEqual(memoryFlow("phase6e")?.uses, [
    { result: "Retained attempts", targets: ["phase6d"] },
  ]);
  assert.equal(memoryFlow("phase6e")?.mode, "Automatic");
  assert.deepEqual(
    memorySources("phase6f").map((s) => s.code),
    ["6D"],
  );
  assert.ok(memorySources("phase7b").some((s) => s.code === "6F"));
  assert.ok(!memorySources("phase7b").some((s) => s.code === "6E"));
});

test("only structured goal encoders can consume linked memory features", () => {
  const destinations = trainingStages.filter(
    ({ id }) =>
      isGoal(id) && memorySources(id).some(({ code }) => code === "6F"),
  );
  assert.deepEqual(
    destinations.map(({ code }) => code),
    ["1G", "2B", "2C", "2E"],
  );
});
