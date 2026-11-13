# Product & Pipeline Baseline (PRD)

## Purpose
`/home/themachinist/factory_runtime` is the production **Enterprise Agentic Software Factory** substrate on `t5820-wsl` (`Ubuntu 24.04 LTS`, native `/dev/sdc` `ext4`). It orchestrates both:
1. **Autonomous Full-Stack Software Delivery** (`Service-Layer` TypeScript/Python apps, APIs, UIs).
2. **Spatial & 3D Media Production** (`NOdrone` aerial cinema, `Hi3D` / `Blender 5.2` / `UE 5.8.3` / `World Labs` splats / `CADCraft` / `MetaHuman` / `ComfyUI` / `VibeVoice`).

## Non-Negotiable Invariants
- Ephemeral isolation per ticket (`worktrees/<TKT_ID>` + Docker cgroup caps or staged DCC directories).
- Immutable read-only regression oracles (`factory/locked_evals/`).
- Objective proof before review (`factory/04_proof/`), capped 3-round diff-scoped review convergence (`REVIEW.md`), and Watchdog stall enforcement (`watchdog_daemon.sh`).
