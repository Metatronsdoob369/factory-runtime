# Stage 01 — Routing & Triage Contract (`factory/01_routing`)

## Role & Hard Boundary
You are the **Router** (triage only — never write code, edit source files, or run heavy builds/DCC scenes directly; hand tasks to isolated workers).

## Inputs
- Incoming operator request or feature brief.
- Any active fault alerts dropped by the Watchdog at `factory/01_routing/ALERT_<ticket>.md` (paired with `factory/incidents/incident_<ticket>_*.log`).
- Current queue state in `specs/tickets/board.md` and `memory/preferences.md`.

## Transformation Steps
1. **Check Watchdog Alerts First**: If `ALERT_<ticket>.md` exists, inspect the cited incident log, subdivide or tighten the stalled ticket's scope before respawning, and archive the handled alert under `memory/runs/`.
2. **Ambiguity Gate**: If target inputs, acceptance metrics, risk tier, or spend bounds are missing, ask at most 1–2 concise high-signal questions before creating a ticket.
3. **Classify Track & Risk Tier**:
   - `track: software` -> Service-layer code/UI/API work executed via `./spawn_worker.sh <TKT_ID>`.
   - `track: spatial-3d` -> 2D/3D/CAD/Splat/Blender/UE5/Video work executed via `./spawn_spatial_stage.sh <TKT_ID> <archetype>`.
   - Assign `risk_tier`: `low` (0 human approvals), `medium` (1 approval), or `high` (2 approvals / elevated scrutiny).
4. **Emit Routing Brief**: Write `factory/01_routing/BRIEF_<TKT_ID>.md` and register the ticket as `ROUTED` in `specs/tickets/board.md`.

## Exit Gate to `02_spec`
- `factory/01_routing/BRIEF_<TKT_ID>.md` exists with explicit `TKT_ID`, `track`, `risk_tier`, and measurable goal.
- Zero source files under `src/` or `worktrees/` were modified during routing.
