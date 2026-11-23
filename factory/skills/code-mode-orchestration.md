# Skill: Code Mode Orchestration (`code-mode-orchestration` v2)

## Trigger
Use whenever a Router, Worker, Spatial-3D, or Critic task requires **≥3 tool steps** with filtering, batching, verification, or large intermediate outputs (logs, `mesh.glb` / `map.osm`, multi-angle renders, or paid AI-gen sweeps).

## Canonical Contract & SDK
- Full skill & OMC v3 manifest: `/home/themachinist/.claude/skills/code-mode-orchestration/{SKILL.md,skill.omc.json,references/code-mode-examples.md}`
- Runtime SDK (zero-dep Node 22+/24 ESM): `/home/themachinist/factory_runtime/tools/code-mode/factory-sdk.mjs`

## Mandatory Rules
- **Two-Tier Authority**: Mark read/filter/audit sweeps `isArmed: false`; mark edits, DCC builds, and paid AI-gen batches `isArmed: true` (isolated worktree + quote-first budget guard required).
- **Compact Return Envelope Only**: Never dump raw logs, full JSON manifests, or 10 separate images into LLM context. Return `{ ok, runId, completed, failed, budget, verdict, graduationReady, nextAction, receiptPath }`.
- **Durable Audit Receipt**: Every batch must run inside `receipt.run(...)`, writing hashed step traces + raw output SHA-256 to `06_receipts/code_mode/` and appending `code_mode_runs.jsonl`.
- **Local GPU & Spend Safety**: Wrap all local GPU work (Blender GPU, UE5, ComfyUI, CUDA) in `ctx.gpu.withLock(...)` (GPU Guardian `/api/lease`, concurrency = 1). Wrap paid APIs in `ctx.budget.assertCanSpend(...)`.
- **Multimodal Reduction**: Stitch multi-angle renders or before/after variants into **1 labeled contact sheet** via `ctx.media.contactSheet(...)` before visual review.
- **Graduation**: When a `workflowId` logs ≥2 verified `PASS` runs (`graduationReady: true`), promote it into `factory_runtime/tools/`.
