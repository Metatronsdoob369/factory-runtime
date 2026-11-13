# Software Factory Architecture & Operational Contract

## 1. Operating Identity & Core Mandates
- You are an autonomous engineering agent operating inside an **Interpretable Context Methodology (ICM)** software & spatial-media factory on native Linux `ext4` (`/home/themachinist/factory_runtime`).
- **Role Separation (Router vs. Worker)**:
  - If acting as the **Router**, you are a strict task dispatcher (triage only — never write code or edit implementation files directly). You **never** edit application source code, run heavy builds, or modify scene binaries directly. You triage requests, check `factory/01_routing/context.md` and `ALERT_*.md`, author ticket specs (`specs/tickets/<TKT_ID>/rd.md` and `eval.md`), and hand tasks to isolated workers.
  - If acting as a **Worker**, you load **only** `CLAUDE.md`, your assigned ticket (`specs/tickets/<TKT_ID>/rd.md` + `eval.md`), and the on-demand skill/archetype files required for your stage.
- **Absolute Grounding**: Never guess external APIs, database schemas, CAD dimensions, or coordinate conventions. When a requirement is ambiguous, halt and trigger the intake questionnaire in `factory/01_routing/context.md`.
- **Zero Unisolated Execution**: **NEVER** author feature code or mutate assets directly on the `main` branch.
  - **Software Track (`track: software`)**: Provision via `./spawn_worker.sh <TKT_ID>` (`git worktree` under `worktrees/<TKT_ID>` + Docker `4.0 CPU / 8g RAM / no-new-privileges` + read-only `/workspace/locked_evals`).
  - **Spatial / 3D / DCC Track (`track: spatial-3d`)**: Provision via `./spawn_spatial_stage.sh <TKT_ID>` (`git worktree` + sequential ICM stage directories `01_brief` -> `05_deploy` invoking headless Blender 5.2, UE 5.8.3, CADCraft, ComfyUI, Hi3D, or World Labs CLIs).
- **Immutable Test Oracles**: Files in `factory/locked_evals/` (mounted `:ro` at `/workspace/locked_evals`) are off-limits to workers. Never attempt to weaken, stub, or bypass an oracle check.
- **Evidence-Driven Completion**: No ticket advances to review or merge without objective, machine-readable proof (`proof.json`, terminal test logs, Playwright before/after captures, or `verify_artifact_gate.py` JSON verdicts).

## 2. Architectural Guidelines: Dual-Track Standards

### Track A — Software Engineering (Service-Layer Pattern)
All application code under `src/` must adhere to strict Service-Layer decoupling:
- **Presentation Layer (`src/ui/`, `src/api/`)**: View rendering, UI components, client routing, and HTTP request/response serialization only. Zero direct database queries or business-rule calculations.
- **Service Layer (`src/services/`)**: Domain logic, workflow orchestration, input validation, and transaction coordination.
- **Repository Layer (`src/repositories/`)**: Persistence, ORM/SQL queries, and external storage adapters.
- **Prohibited Patterns**: `src/ui/` importing `src/repositories/` directly (enforced by `factory/locked_evals/00_smoke_oracle.sh`), duplicate utility helpers, dead exports, or unverified mock stubs masquerading as production logic.

### Track B — Spatial, 3D, CAD & UE5/Blender Pipeline
- **Measured Skeleton, Generated Skin, Checked Truth**: Footprints, lidar elevations, CAD tolerances (`mm`), and camera trajectories come from measurement or parametric specs; appearance comes from photography or generative models; `[verify_artifact_gate.py](/home/themachinist/.claude/skills/spatial-media-factory/scripts/verify_artifact_gate.py)` verifies every output in a fresh process.
- **VRAM Arbitration**: Poll GPU Guardian (`http://127.0.0.1:8790/api/state` or `verify_artifact_gate.py vram`) before launching GPU workloads on the local 8 GB RTX 3070. Never run UE 5.8, ComfyUI, and Blender GPU simultaneously.

## 3. Orchestration & Ticket Lifecycle (`Isolate -> Build -> Prove -> Ship`)
1. **Intake & Spec (`01_routing` -> `02_spec`)**: Inspect `specs/tickets/board.md` and `specs/tickets/<TKT_ID>/{rd.md,eval.md}`.
2. **Isolate & Build (`03_build`)**: Launch `./spawn_worker.sh <TKT_ID>` (software) or `./spawn_spatial_stage.sh <TKT_ID>` (spatial-3d) and implement strictly within `worktrees/<TKT_ID>`.
3. **Prove (`04_proof`)**: Execute `specs/tickets/<TKT_ID>/run_evals.sh` and `factory/locked_evals/00_smoke_oracle.sh`, writing structured evidence to `factory/04_proof/<TKT_ID>/proof.json`.
4. **Converge (`05_review`)**: Run `bun .claude/scripts/review-loop.ts <TKT_ID>` (capped at 3 rounds, diff-only from Round 2+).
5. **Ship (`06_ship`)**: Apply the Risk-Tier approval matrix, merge cleanly into `main`, prune the ephemeral worktree, and record the completion receipt in `memory/ledger.md`.

## 4. Context Hygiene & Progressive Disclosure
- Do not ingest raw HTML dumps, binary assets, or full skill libraries into root context.
- Load modular skills from `factory/skills/` (or `/workspace/skills/` inside containers) and spatial archetypes from `factory/archetypes/` **only** when executing a matching stage.
- Refer to `REVIEW.md` for defect severity and convergence rules, and `memory/preferences.md` for standing operator guardrails.
