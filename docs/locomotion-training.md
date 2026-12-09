# Phase 3B locomotion

Open **Training → Phase 3B · Locomotion**. The stage trains a movement network in a dedicated superflat world with separate 24 × 24 cells. It uses the existing NEAT movement engine so a completed Phase 3A population can transfer without replacing its genomes. Starting from a new population also works.

| Stage | Task                                                          | Default steps per trial |
| ----- | ------------------------------------------------------------- | ----------------------- |
| L0    | Reach changing coordinate targets                             | 180                     |
| L1    | Correct random starting headings and travel varying distances | 240                     |
| L2    | Complete an ordered route of three waypoints                  | 360                     |
| L3    | Detour around walls with changing openings                    | 360                     |
| L4    | Climb and descend full-block steps                            | 360                     |
| L5    | Cross short gaps or use a supported detour                    | 360                     |
| L6    | Cross shallow water and return to dry land                    | 360                     |
| L7    | Combine obstacles, raised ground, drops and water             | 480                     |
| L8    | Explore four distinct frontier regions in unfamiliar layouts  | 600                     |
| L9    | Test the frozen champion against unseen mixed courses         | 600                     |
| L10   | Continue evolving mixed travel and exploration tasks          | 600                     |

The courses are bounded skill-training environments. Exploration visits ordered frontier regions selected by the training task; it does not implement the persistent world mapping planned for Phase 5. No pathfinder, scripted steering or teleport action supplies the policy's movement decisions. Managed teleports only establish starting positions between trials.

## Training controls

Prepare the locomotion world after other Minecraft training has stopped. World preparation preserves existing training-world generations. Runs use Mineflayer survival agents with empty inventories, no hunger depletion and no natural mobs. Fall and drowning damage remain enabled. Short drops have a recovery floor, and targets have clear supported landing positions.

Choose the agent count, seed and sampling interval. Select a starting Phase 3A or Phase 3B population, or create a new one. Population transfer requires the same agent count. Each substage has its own generation count and step limit. **Apply to all** sets all generation counts together. Individual stage buttons train that task; L9 requires a trained source, and L10 creates a continuous plan.

**Start Full Run** executes L0–L10 in order. By default a stage must reach 60% held-out success; training extends up to three attempts before pausing. These thresholds are configurable. L9 failure pauses for review rather than training on the test data. **Resume Full Run** retries the paused stage. **Previous substage** and **Next substage** transfer the latest saved population after stopping the current worker; at least one evolved generation is required. Pausing retains the connected agents; cancelling releases them. L10 rolls the full population forward until paused or cancelled.

Each genome has two training trials and one held-out trial per evolution. Populations smaller than eight agents evaluate in multiple batches. Course layouts are identical across batches, vary between trial scenarios and generations, and reproduce from the saved seed. Held-out reward and successes do not participate in fitness selection. L9 uses a separate layout seed family and never updates the network.

## Outcomes and recovery

Coordinate arrival requires matching horizontal and vertical position while alive and grounded. Waypoint routes succeed only after every waypoint is reached. Rewards include distance progress, waypoint completion, exploration coverage and penalties for time, collisions, falls, damage and death. Re-entering an explored region does not give another exploration bonus.

The page charts route success, held-out success, population reward, generation fitness, species count, completion time, path efficiency, collision steps, falls and visited regions. Path efficiency compares straight-line waypoint distances with actual travel; it is not a computed shortest path around obstacles. Per-agent results also record damage, waypoint counts and `DIED`, `BLOCKED` or `TIMEOUT` failures.

Each completed trial atomically saves the population checkpoint. `locomotion-trials.jsonl` contains the aggregate metrics and per-agent outcomes; `motor-trials.jsonl` and `evolution.jsonl` retain the common movement-engine telemetry. `checkpoint.json` records the L-stage identity, complete population, innovations, species, random state and partially completed trial assignments. Runs and Full Runs persist in SQLite; a restarted interrupted plan pauses until explicitly resumed. **Continue checkpoint** starts additional generations from a terminal training run. L9 is evaluated again from its source instead of resumed as training.

API routes are under `/phase3b`: `world`, `sessions`, `saved-models`, `resume`, `full-runs`, and `full-runs/:id/{pause,resume,cancel,next-stage,previous-stage}`. The runtime records these runs as `stage: "motor"` with a distinct `locomotion: "L…"` identity. Phase 3A's page excludes them; the roadmap and architecture page show them under Phase 3B.

## Verification

`npm test` includes course, transfer, frozen-evaluation and curriculum lifecycle tests. `npm run locomotion:verify` starts a separate Paper process on a random loopback port, copies only prepared runtime dependencies and EULA acceptance, and creates a fresh test world and artifact directory. It checks L0–L9 movement trials and checkpoint identity, followed by L10 rollover and cancellation. Test trials are deliberately short to validate the system; they do not demonstrate a trained skill's accuracy. The verifier never connects agents to the main training server.
