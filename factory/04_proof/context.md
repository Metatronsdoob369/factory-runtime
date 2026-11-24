# Stage 04 — Objective Proof & Telemetry Harvesting (`factory/04_proof`)

## Role
Replace "pinky-promise" completion claims with machine-verifiable artifacts stored in `factory/04_proof/<TKT_ID>/`.

## Mandatory Proof Artifacts
Every ticket must produce `factory/04_proof/<TKT_ID>/proof.json` containing:
- `ticketId`, `track`, `timestamp`, `branch`, `headCommit`
- `lockedOraclePassed` (`boolean` from `00_smoke_oracle.sh`)
- `ticketEvalsPassed` (`boolean` from `specs/tickets/<TKT_ID>/run_evals.sh`)
- `artifacts`: paths to logs, screenshots, or 3D/media verification JSONs.

### Software Proof Requirements
- Full stdout/stderr log of `run_evals.sh`.
- For UI tickets: headless Playwright/browser `before.png` and `after.png` (or comparison against `mockup.html`) plus load/response latency telemetry.

### Spatial / 3D / CAD / UE5 Proof Requirements
- Fresh-process JSON output from `/home/themachinist/.venvs/flyover/bin/python ~/.claude/skills/spatial-media-factory/scripts/verify_artifact_gate.py`:
  - `stl`: `0.0001mm` weld, zero-area faces, manifold/assembly closure.
  - `glb`: mesh/triangle counts, finite bounds, `sparc3dPhysicalUnits`.
  - `blend`: reopened in fresh headless Blender 5.2 (`missing_textures_count == 0`, active camera, frame range).
  - `media`: still pixel verification or full `ffmpeg -v error -xerror` video decode matching exact frames/fps/resolution.
- Representative rendered PNG plates (start / mid / end) saved in `factory/04_proof/<TKT_ID>/` for visual inspection before any full animation/engine commit.

## Exit Gate to `05_review`
- `proof.json` records `lockedOraclePassed: true`, `ticketEvalsPassed: true`, and (on every live non-dry-run ticket) `liveDemoPassed: true`.

## Mandatory Live Show-Me Demonstration (`LIVE_DEMO`)
Passing unit tests and saying *"all good"* is **not** valid completion proof. Every worker must invent a **unique, task-specific live demonstration** proving to a human operator that what they built is actually functioning right now:

1. **`factory/04_proof/<TKT_ID>/live_demo.sh`** (executable): Re-executed from scratch by `review-loop.ts` (never self-reported by the worker) with `DEMO_OUT_DIR=factory/04_proof/<TKT_ID>/demo` wiped clean before each run.
2. **`factory/04_proof/<TKT_ID>/DEMO_MANIFEST.md`**: Plain-English summary written by the worker explaining **what unique demonstration it invented**, what exact live inputs it exercised, what the human should look at inside `demo/`, and how to reproduce it on demand.
3. **`factory/04_proof/<TKT_ID>/demo/`**: At least one fresh, non-empty, human-inspectable artifact produced live by `live_demo.sh` (e.g., before/after unified diff on real-shaped data, live HTTP request/response trace, Playwright screenshot/video of a running app, rendered multi-angle PNG proof sheet, or live daemon event trace).

A demo that merely runs unit tests (`bun test` / `pytest`), echoes `"OK"`, or leaves `demo/` empty fails closed as `[CRITICAL] fake_or_missing_live_demo`.
