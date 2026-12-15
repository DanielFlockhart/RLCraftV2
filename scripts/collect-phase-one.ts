/** Standalone collection process, isolated from the skill rotation and player worlds. */
import { randomUUID, createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  appendFile,
  copyFile,
  cp,
  mkdir,
  readFile,
  rename,
  statfs,
  writeFile,
} from "node:fs/promises";
import { resolve, join } from "node:path";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import mineflayer from "mineflayer";
import { config } from "../apps/control/src/config.js";
import { Store } from "../apps/control/src/store.js";
import { MinecraftServer } from "../apps/control/src/server.js";
import { publishPhaseFile } from "../packages/runtime/src/phase-worker.js";
import { sceneFor } from "../apps/control/src/phase-one-scenes.js";
import { FabricEnvironment } from "../packages/agents/src/backends/fabric.js";
import { sceneAnnotation } from "../packages/agents/src/scene-annotations.js";
import {
  defaultInputs,
  DEFAULT_RENDER_SETTINGS,
  type CaptureFrame,
} from "@mlcraft/core";

const options = z
  .object({
    id: z.uuid(),
    worlds: z.number().int().min(3).max(500),
    seed: z.number().int().min(0).max(2000000000),
    frames: z.number().int().min(4).max(10000),
    scenes: z.number().int().min(1).max(200),
    width: z
      .union([z.literal(64), z.literal(128), z.literal(256)])
      .default(128),
  })
  .strict()
  .parse(JSON.parse(process.argv[2]));
const base = join(config.artifactDir, "collection", options.id);
const source = config.serverDir;
const dir = join(base, "server");
const progressFile = join(base, "progress.json");
const pause = () => existsSync(join(base, "pause"));
const receipt = join(base, "plan.json");
await mkdir(base, { recursive: true });
if (existsSync(receipt)) {
  if (
    JSON.stringify({
      ...options,
      ...JSON.parse(await readFile(receipt, "utf8")),
    }) !== JSON.stringify(options)
  )
    throw Error("Resume the original collection plan");
} else await writeFile(receipt, JSON.stringify(options), { flag: "wx" });
type State = {
  id: string;
  status: string;
  worlds: number;
  target: number;
  frames: number;
  masks: number;
  families: Record<string, number>;
  sources: string[];
  message: string;
  updatedAt: number;
  pid: number;
  current?: string;
};
const state: State = existsSync(progressFile)
  ? JSON.parse(await readFile(progressFile, "utf8"))
  : {
      id: options.id,
      status: "starting",
      worlds: options.worlds,
      target: options.worlds * options.scenes * options.frames,
      frames: 0,
      masks: 0,
      families: {},
      sources: [],
    };
state.pid = process.pid;
async function update(status: string, message: string) {
  Object.assign(state, { status, message, updatedAt: Date.now() });
  await writeFile(progressFile + ".tmp", JSON.stringify(state));
  publishPhaseFile(progressFile + ".tmp", progressFile);
  console.log(
    JSON.stringify({
      status,
      message,
      frames: state.frames,
      masks: state.masks,
      worlds: state.sources.length,
    }),
  );
}
async function port() {
  const s = createServer();
  await new Promise<void>((res, rej) => {
    s.on("error", rej);
    s.listen(0, "127.0.0.1", res);
  });
  const a = s.address();
  if (!a || typeof a === "string") throw Error("No available collection port");
  await new Promise<void>((res) => s.close(() => res()));
  return a.port;
}
async function collect(index: number) {
  const worldSeed = options.seed + index;
  const world = "collection-" + worldSeed;
  const serverPort = await port();
  const store = new Store(":memory:");
  const server = new MinecraftServer(store, () => {});
  let agent: FabricEnvironment | undefined;
  let visitor: mineflayer.Bot | undefined;
  const identity = state.current ?? randomUUID();
  const folder = join(config.artifactDir, "observations", identity);
  state.current = identity;
  await mkdir(folder, { recursive: true });
  await update(
    "starting",
    "Preparing world " + (index + 1) + " of " + options.worlds,
  );
  try {
    await writeFile(
      join(dir, "server.properties"),
      [
        "server-ip=127.0.0.1",
        "server-port=" + serverPort,
        "online-mode=false",
        "level-name=" + world,
        "level-seed=" + worldSeed,
        "level-type=flat",
        "generate-structures=false",
        "view-distance=3",
        "simulation-distance=2",
        "spawn-protection=0",
        "max-players=4",
        "difficulty=normal",
        "spawn-monsters=true",
        "spawn-animals=true",
        "spawn-npcs=true",
        "max-tick-time=120000",
      ].join("\n") + "\n",
    );
    server.start();
    const end = Date.now() + 180000;
    while (!server.state.setupReady || server.state.status !== "running") {
      if (server.state.status === "failed" || Date.now() > end)
        throw Error(server.state.error ?? "Collection server didn't start");
      await delay(250);
    }
    const inputs = structuredClone(defaultInputs);
    inputs.record = true;
    inputs.limits.blockRadius = 3;
    for (const [id, c] of Object.entries(inputs.channels)) {
      c.enabled = [
        "self.pose",
        "self.vitals",
        "self.inventory",
        "entities.visible",
        "world.blocks",
        "vision.rgb",
      ].includes(id);
      c.intervalMs = 0;
    }
    const username = "rl_" + identity.slice(0, 6) + "_0";
    agent = new FabricEnvironment({
      mode: "minecraft",
      runId: identity,
      username,
      inputs,
      connection: {
        host: "127.0.0.1",
        port: serverPort,
        version: "1.18.1",
        auth: "offline",
      },
      render: {
        ...DEFAULT_RENDER_SETTINGS,
        width: options.width,
        height: (options.width * 3) / 4,
        visibleWindow: false,
        showHud: false,
        fps: 6,
        viewDistance: 3,
      },
      assetDirectory: resolve(config.dataDir, "observation-assets"),
      managed: {
        applySetup: (setup) => server.setupAgent(randomUUID(), username, setup),
        moveToArena: async () => {
          throw Error("Unused arena");
        },
      },
    });
    await agent.connect();
    const guest = "rl_" + identity.slice(0, 6) + "_1";
    visitor = mineflayer.createBot({
      host: "127.0.0.1",
      port: serverPort,
      version: "1.18.1",
      auth: "offline",
      username: guest,
      physicsEnabled: false,
    });
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(Error("Scene player failed to join")),
        45000,
      );
      visitor!.once("spawn", () => {
        clearTimeout(timeout);
        resolve();
      });
      visitor!.once("end", () => {
        clearTimeout(timeout);
        reject(Error("Scene player disconnected"));
      });
      visitor!.on("error", (error) => {
        clearTimeout(timeout);
        reject(error);
      });
    });
    server.command("gamemode creative " + guest);
    server.command("tp " + guest + " 0 125 0");
    server.command("forceload add -16 -16 15 15");
    await delay(400);
    const seen = new Set<string>();
    let sequences = 0,
      manual = 0;
    for (let episode = 0; episode < options.scenes; episode++) {
      const plan = sceneFor(worldSeed, episode);
      const part = join(folder, "episode-" + episode + ".jsonl");
      if (!existsSync(part)) {
        if (pause()) return;
        const disk = await statfs(folder);
        if (disk.bavail * disk.bsize < 6 * 1024 ** 3)
          throw Error(
            "Less than 6 GiB free. Collection stopped at the last committed scene.",
          );
        // Keep visitors and pickup items away from the spawn until the client
        // confirms the exact starting inventory and position.
        const spawns = plan.commands.filter((cmd) => cmd.startsWith("summon "));
        for (let retry = 0; ; retry++) {
          server.command("tp " + guest + " 0 125 0");
          for (const cmd of plan.commands)
            if (!cmd.startsWith("summon ")) server.command(cmd);
          await delay(350);
          try {
            await agent.reset(plan.setup);
            break;
          } catch (error) {
            if (
              retry >= 2 ||
              !String(error).includes("did not synchronize configured")
            )
              throw error;
            if (pause()) return;
            await update(
              "starting",
              "Retrying scene " + (episode + 1) + " in world " + (index + 1),
            );
          }
        }
        for (const cmd of spawns) server.command(cmd);
        if (!visitor.entity || !visitor.player)
          throw Error("Scene player disconnected");
        server.command(
          "tp " +
            guest +
            (plan.family === "crowd" || plan.family === "village"
              ? " -0.5 96 -1.5 0 0"
              : " 0 125 0"),
        );
        await agent.apply({
          look: { yaw: plan.yaw, pitch: plan.pitch },
          controls: {},
        });
        await delay(500);
        const temp = part + ".tmp";
        await writeFile(temp, "");
        let written = 0,
          labels = 0,
          previous = -1;
        for (
          let attempt = 0;
          written < options.frames && attempt < options.frames * 6 + 40;
          attempt++
        ) {
          const wave = Math.sin(attempt / 8);
          const gather = plan.family === "gather" && attempt < 16;
          const approach = plan.family === "gather" || plan.family === "drops";
          await agent.apply({
            dig: gather,
            look: gather
              ? { yaw: 0, pitch: -0.42 }
              : {
                  yaw: plan.yaw + plan.direction * wave * 0.55,
                  pitch: plan.pitch + Math.sin(attempt / 5) * 0.22,
                },
            controls: {
              forward: approach
                ? attempt >= 16 && attempt < 21
                : plan.moving && attempt % 32 < 4,
              back:
                !approach &&
                plan.moving &&
                attempt % 32 >= 16 &&
                attempt % 32 < 20,
              jump: plan.family === "steps" && attempt % 8 === 2,
            },
          });
          await delay(180);
          const observation = await agent.observe(attempt + 1);
          const frame = observation.inputs!;
          const image = (
            frame.channels["vision.rgb"]?.data as { frame?: CaptureFrame }
          )?.frame;
          if (
            !image ||
            image.sequence <= previous ||
            !Object.values(frame.channels).every((s) => s.status === "ready")
          )
            continue;
          previous = image.sequence;
          const annotation = sceneAnnotation(frame);
          if (!written && !annotation) continue;
          const digest = createHash("sha256").update(image.data).digest("hex");
          if (seen.has(digest)) continue;
          seen.add(digest);
          if (annotation) labels++;
          await appendFile(
            temp,
            JSON.stringify({
              username,
              episode,
              phase: "before",
              scenario: plan.family,
              frame,
              annotation,
            }) + "\n",
          );
          written++;
        }
        await agent.apply({ controls: {} });
        if (written !== options.frames || !labels)
          throw Error(
            "Insufficient distinct, labelled observations for " +
              plan.family +
              " (" +
              written +
              " frames)",
          );
        await rename(temp, part);
      }
      const lines = (await readFile(part, "utf8")).trim().split("\n");
      const nMasks = lines.filter((s) => s.includes('"annotation":')).length;
      manual += nMasks;
      sequences += lines.length;
      const cursor = (index * options.scenes + episode + 1) * options.frames;
      if (cursor > state.frames) {
        state.families[plan.family] =
          (state.families[plan.family] ?? 0) + lines.length;
        state.frames = cursor;
        state.masks += nMasks;
        await update(
          "collecting",
          "World " +
            (index + 1) +
            " · " +
            plan.family +
            " · scene " +
            (episode + 1) +
            " of " +
            options.scenes,
        );
      }
    }
    const journal = join(folder, "inputs.jsonl");
    await writeFile(journal + ".tmp", "");
    for (let i = 0; i < options.scenes; i++)
      await appendFile(
        journal + ".tmp",
        await readFile(join(folder, "episode-" + i + ".jsonl")),
      );
    publishPhaseFile(journal + ".tmp", journal);
    await writeFile(
      join(folder, "recording.json"),
      JSON.stringify({
        id: identity,
        source: options.id,
        world,
        stage: "collection",
        backend: "fabric",
        frames: sequences,
        masks: manual,
        channels: Object.entries(inputs.channels)
          .filter(([, c]) => c.enabled)
          .map(([id]) => id),
      }),
    );
    state.sources.push(identity);
    delete state.current;
    await update("collecting", "Saved world " + (index + 1));
  } finally {
    try {
      visitor?.quit();
      await agent?.close();
    } finally {
      await server.stop();
      store.close();
    }
  }
}
try {
  await update("starting", "Creating an isolated Minecraft workspace");
  await mkdir(join(dir, "plugins"), { recursive: true });
  for (const f of ["server.jar", "eula.txt", "plugins/RLCraftViewerGuard.jar"])
    await copyFile(join(source, f), join(dir, f));
  for (const d of ["cache", "libraries", "versions"])
    await cp(join(source, d), join(dir, d), { recursive: true, force: false });
  config.serverDir = dir;
  config.MC_MIN_MEMORY = "512M";
  config.MC_MAX_MEMORY = "1G";
  let retries = 0;
  while (state.sources.length < options.worlds && !pause()) {
    const last = state.frames;
    try {
      await collect(state.sources.length);
      retries = 0;
    } catch (error) {
      if (last < state.frames) retries = 0;
      if (pause()) break;
      if (
        !/did not synchronize configured|Scene player disconnected|Scene player failed to join|Fabric player connection timed out/.test(
          String(error),
        ) ||
        ++retries > 2
      )
        throw error;
      await update(
        "starting",
        "Reconnecting from the last saved scene (attempt " + retries + " of 2)",
      );
      await delay(3000);
    }
  }
  if (state.sources.length === options.worlds)
    await update("completed", "All worlds saved");
  else await update("paused", "Paused at a scene boundary");
} catch (e) {
  await update("failed", String(e));
  throw e;
}
