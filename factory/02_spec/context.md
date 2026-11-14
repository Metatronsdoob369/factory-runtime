# Stage 02 — Specification & Eval Compilation (`factory/02_spec`)

## Role
Compile a routed brief (`factory/01_routing/BRIEF_<TKT_ID>.md`) into an unambiguous, self-contained ticket contract under `specs/tickets/<TKT_ID>/`.

## Required Outputs per Ticket (`specs/tickets/<TKT_ID>/`)
1. **`rd.md` (Requirements Document)**:
   - Objective, user/buyer value, exact files or stage directories in scope, explicit non-goals, unit/coordinate conventions (if `spatial-3d`), and Risk Tier.
2. **`eval.md` (Acceptance Specification)**:
   - Numbered, binary pass/fail assertions.
   - For `software`: unit/integration assertions, Service-Layer check (`00_smoke_oracle.sh`), and UI screenshot/latency targets if UI-facing.
   - For `spatial-3d`: progressive visual/geometry gates (`verify_artifact_gate.py` subcommands for `vram`, `glb`, `stl`, `blend`, `media`), exact resolution/fps/frame counts, and silhouette/scale tolerances.
   - Any CLI in scope must specify a healthy exit `0` and a failure-state exit `> 0`.
3. **`run_evals.sh` (Executable Ticket Gate)**:
   - Deterministic `set -euo pipefail` script invoked by `review-loop.ts` during `04_proof`. Must always execute `/workspace/locked_evals/00_smoke_oracle.sh` (or host `factory/locked_evals/00_smoke_oracle.sh`) plus ticket-specific checks.
4. *(Optional)* **`mockup.html`**: Static visual target when building or redesigning UI.

## Exit Gate to `03_build`
- `rd.md`, `eval.md`, and executable `run_evals.sh` exist in `specs/tickets/<TKT_ID>/`.
- Ticket status updated to `SPECIFIED` in `specs/tickets/board.md`.
