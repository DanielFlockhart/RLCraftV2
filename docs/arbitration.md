# Phase 4 skill arbitration

Open [4A rules](http://127.0.0.1:3000/?view=training&stage=phase4a), [4B selector](http://127.0.0.1:3000/?view=training&stage=phase4b) or [4C interruptions](http://127.0.0.1:3000/?view=training&stage=phase4c) from Training or Architecture. All three use the managed curriculum world. Rebuild the viewer plugin with `npm.cmd run viewer:build` and restart the managed server before using event scenarios. Preparing the world switches the server to Curriculum Superflat.

## First run

1. Train and stop the individual specialist sessions. The minimum for 4A.1 is an evolved 3C.3 gathering champion and a 3E.1 crafting champion. Add 3B.1 walking, 3I.1 environmental escape, 3I.2 hunger, 3D.1 melee and 3D.3 retreat for the full set. The general motor, interaction and combat populations cannot substitute for these specialist sessions. Use the links in Configuration to open the relevant training pages.
2. Save a composition with rules. The service freezes hashes and rechecks them at launch. Choose Practice, then inspect Live, Results and Diagnostics. Capture both routine and emergency examples. A failed practice gate may retry up to three times.
3. In Training, select completed practice runs with consistent champions. Training runs in the configured Python environment with PyTorch. Its first 20 epochs imitate the rules. The next 40 add outcome, risk and remaining-duration estimates from the executed decisions. The duration is scaled to 30 seconds. Loss changes at the objective switch. Each candidate uses the same 24-unit hidden layer. The worker evaluates the exported weights directly.
4. Copy the baseline composition and attach a completed selector. Use 4B Comparison to compare it against the baseline on matching seeds. Training filters out evaluation, diagnostic and comparison episodes. Promotion records the comparison ID on the model and leaves saved agents unchanged.
5. Evaluate 4C with either policy. A nested interruption retains the original trial and rechecks world and inventory evidence before completing it. The worker releases controls, cancels interruptible actions and waits for outstanding operations to settle. A timeout fails the run. Restarting the control service requires retrying the unfinished lesson.

## Evidence and limits

The selector ranks the active routine operation, escape, eat, fight, flee and wait. The scenario supplies the objective chain. The controller checks emergencies every tick, reconsiders unchanged observations every five ticks and requires three safe ticks before returning to suspended work. Rules override incompatible learned emergency decisions. Inspect raw ranking, executed selection, rejected candidates, overrides and suspended tasks in the decision timeline.

The arena plugin injects hazards into individual cells. A hostile encounter needs a confirmed spawn, a visible opponent, a response and a clear cell. The server retires a pursuer once separation reaches eight blocks. 9G.3 and 9G.4 also require interruption and resumption of gathering. Newly configured arbitration agents perform dynamic hunger recovery in 9F.3 and 9F.4. Legacy compositions retain their scripted 9F sequence. Version 1 reports remain available in History. Version 2 qualification uses fresh evaluations.

Use difficulty 4 and at least 40 trials per agent. Default gates require 85% completion, 90% survival, 95% emergency precedence, a decision p95 within two ticks, 90% resumption, zero duplicate crafting batches and at most a five-point regression. Physical handover latency is reported separately. Promotion requires a completed 4B comparison that preserves survival and emergency handling, stays within five points of baseline completion and improves completion, switching or measured inference time.

## Service and artifacts

The `/arbitration` API exposes catalog, readiness, components, world, compositions, runs and comparison through the shared curriculum controller. Use `POST /arbitration/models` with a JSON array of practice run IDs in `runs`. List models with `GET /arbitration/models`. Post to `/arbitration/models/{id}/cancel` or `/arbitration/models/{id}/promote` with a comparison ID in `comparison` for promotion. SQLite stores job history. Models and manifests live under `arbitration/{id}` in the artifact root. Each child run records `decisions.jsonl` and `curriculum.jsonl`.
