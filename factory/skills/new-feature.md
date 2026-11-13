# Skill: Provision Isolated Feature Worktree (`new-feature`)

## When to Load
Load at the start of `03_build` before writing any code or creating any spatial stage artifact.

## Procedure
1. Confirm `specs/tickets/<TKT_ID>/rd.md`, `eval.md`, and `run_evals.sh` exist.
2. Choose the track launcher from `/home/themachinist/factory_runtime`:
   - **Software ticket**:
     ```bash
     ./spawn_worker.sh <TKT_ID>
     ```
     *(Or `./spawn_worker.sh --detach <TKT_ID>` when running an asynchronous background worker monitored by `watchdog_daemon.sh`.)*
   - **Spatial / 3D / Blender / UE5 / CAD ticket**:
     ```bash
     ./spawn_spatial_stage.sh <TKT_ID> <archetype-slug>
     ```
3. Verify isolation:
   - `pwd` inside the worker resolves to `/workspace` (container) or `/home/themachinist/factory_runtime/worktrees/<TKT_ID>` (host spatial lane).
   - `git branch --show-current` equals `feat/<TKT_ID>`.
   - `/workspace/locked_evals` (or `factory/locked_evals`) is read-only (`555`/`444`).
