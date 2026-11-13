# Skill: Evidence-Driven Proof Harvester (`evidence-testing`)

## Objective
Populate `factory/04_proof/<TKT_ID>/proof.json` and attach concrete runtime or visual artifacts before entering `05_review`.

## Required Evidence by Workload
1. **Backend / CLI / Service Code**:
   - Command exit code `0` on `run_evals.sh` + `00_smoke_oracle.sh`.
   - Captured test log (`eval_trace.log`) and p50/p95 latency delta where applicable.
2. **Frontend / Web UI**:
   - Headless browser render at `375px` (mobile) and `1440px` (desktop), capturing `after_desktop.png` and `after_mobile.png` with zero uncaught console errors.
3. **Blender 5.2 / UE 5.8 / Splat / CAD**:
   - Fresh-process `verify_artifact_gate.py` JSON output saved to `factory/04_proof/<TKT_ID>/artifact_gate.json` (`"passed": true`).
   - Rendered proof stills (`frame_start.png`, `frame_mid.png`, `frame_end.png`) inspected before declaring stage completion.
