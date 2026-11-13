# Stage 03 — Isolated Build Execution (`factory/03_build`)

## Role
Execute the assigned ticket inside an isolated worktree without touching `main` or unrelated tickets.

## Execution Lanes

### Lane 1 — Software Engineering (`track: software`)
1. Launch isolated sandbox:
   ```bash
   ./spawn_worker.sh <TKT_ID>
   ```
2. Inside `/workspace` (`worktrees/<TKT_ID>`), load `/workspace/skills/code-structure.md`.
3. Implement strictly along `src/ui` -> `src/services` -> `src/repositories`.
4. Commit incremental progress inside the feature branch (`feat/<TKT_ID>`) at least once every 15 minutes so `watchdog_daemon.sh` observes steady filesystem progress.

### Lane 2 — Spatial, 3D, CAD & UE5/Blender (`track: spatial-3d`)
1. Provision isolated spatial worktree & ICM stage folders:
   ```bash
   ./spawn_spatial_stage.sh <TKT_ID> [archetype-name]
   ```
2. Load **only** the matching archetype from `factory/archetypes/` and the active stage reference from `~/.claude/skills/spatial-media-factory/references/`.
3. Advance sequentially through the ticket's stage folders (`01_brief` -> `02_still_or_mesh` -> `03_scene_or_animate` -> `04_render_or_interactive` -> `05_deploy`), never overwriting immutable `01_brief` inputs and checking GPU Guardian (`verify_artifact_gate.py vram`) before local GPU steps.

## Exit Gate to `04_proof`
- Clean build/execution inside `worktrees/<TKT_ID>` with zero modifications to `factory/locked_evals/`.
- Stage summary written to `factory/03_build/<TKT_ID>_build.md`.
