---
ticket_id: TKT-006
track: software
risk_tier: medium
status: ready
objective: Align Factory_Mesh_Pipeline Blender add-on (blender_part_tools.py) and library gate (library_gate.py) with part-contract-1.0.schema.json (spec-driven bounds, separate .manifest.json checksums, fixed validator CLI + WSL Blender bridge, --python-exit-code 1, materials[].slot indexing, and clean Factory_Mesh_Pipeline naming) with full headless Blender 5.2 gate proof.
in_scope:
  - tools/factory_mesh_pipeline/tools/blender_part_tools.py
  - tools/factory_mesh_pipeline/tools/library_gate.py
  - tools/factory_mesh_pipeline/tools/README.md
  - tests/unit/factory-mesh-gate.test.ts
non_goals:
  - Do not modify files inside tools/factory_mesh_pipeline/contract/
  - Do not require GPU or CUDA in headless Blender tests or demo renders
  - Do not modify specs/tickets/ or factory/locked_evals/
---

# TKT-006 — Factory_Mesh_Pipeline Add-on & Library Gate v1.0 Alignment

## Problem Statement
`tools/factory_mesh_pipeline/tools/blender_part_tools.py` (Blender add-on) and `tools/factory_mesh_pipeline/tools/library_gate.py` (staging → library/quarantine gate) were drafted before `tools/factory_mesh_pipeline/contract/schemas/part-contract-1.0.schema.json` was finalized, and still carry legacy `nodrone` identifiers. A live audit uncovered 8 concrete failures plus the naming cleanup:

1. **Schema mismatch (~22 validation errors):** `build_sidecar()` emits `"schema": "nodrone.part/1"`, `"units": "meters"`, `"pivot": [0,0,0]`, `"material_slots"`, `"uv_maps"`/`"livery_uv"`, `"lods": [...]`, `"category": "body"|"other"`, and extra properties (`files`, `nanite`, `bones`, `notes`, `bounds.size`, socket `object`/`rotation_quat_wxyz`/`rotation_euler_deg`), all rejected by `part-contract-1.0.schema.json` (`additionalProperties: false`).
2. **Self-measured bounds design flaw:** `build_sidecar()` overwrites `bounds` with `local_bounds(mesh)`. If a part is exported in centimeters or with a shifted pivot, the contract echoes the broken geometry and the validator passes it.
3. **Checksums inside `.part.json`:** `library_gate.py` reads `doc.get("files")` from `.part.json`, which `part-contract-1.0.schema.json` forbids. Export file checksums must live in a sibling `<PartId>.manifest.json`.
4. **Wrong `--contracts-only` CLI in gate:** `contracts_only_args` defaults to `--contracts-only {contract} --report {report}` (missing `--parts`), exiting `2` in `part_validator.py`.
5. **WSL/Windows Blender path bridge missing in gate:** On WSL2 calling Windows `/mnt/c/Tools/Blender 5.2/blender.exe`, Linux paths passed to Blender fail to open unless converted via `wslpath -w`.
6. **Missing `--python-exit-code 1` in add-on:** export operator invokes Blender without `--python-exit-code 1`, so Blender 5.2 exits `0` even when validation fails.
7. **Broken `library/index.json` paintable slot indexing:** `Gate._update_index()` reads `doc.get("material_slots")` (`s.get("name")`) instead of `doc.get("materials")` (`s.get("slot")`).
8. **Uppercase default socket name:** add-socket operator defaults to `"Mount"`, violating the schema regex `^[a-z][a-z0-9_]*$`.
9. **Legacy `nodrone` identifiers:** rename add-on panel (`"Factory Mesh"`), `bl_info` (`"Factory_Mesh_Pipeline Part Tools"`), classes (`FMP_*`), operators (`factory_mesh.*`), object property (`obj.factory_mesh_part`), window manager prop (`wm.factory_mesh_lint`), staging default (`//factory_mesh_staging/`), and env var (`FACTORY_MESH_VALIDATOR`) so zero `nodrone` strings remain.

## Requirements

### 1. `tools/factory_mesh_pipeline/tools/blender_part_tools.py`
- Zero occurrences of `nodrone` (case-insensitive).
- **`build_sidecar(root, settings, spec_doc=None)`** produces JSON that validates with **zero errors** against `part-contract-1.0.schema.json`:
  - `"contract_version": "1.0"`
  - `"part_id"`, `"version"`, `"category"` in `["chassis", "aero", "suspension", "wheel", "cockpit", "driver", "misc"]`
  - `"frame": {"units": "m", "up": "+Z", "forward": "+X"}`
  - `"pivot": {"type": <pivot_type>}`
  - `"bounds": {"min": [x,y,z], "max": [x,y,z], "tolerance_m": ...}` (NO `"size"` key)
  - `"mass_kg"` (positive number `> 0`)
  - `"materials": [{"slot": "<M_...>", "paintable": bool, ...optional "mask_channel" / "default_instance"}]`
  - `"uv": {"channel_count": int, "names": [...], ...optional "livery_channel": int, "livery_max_overlap": float}`
  - `"sockets": [{"name": "<lowercase>", "location": [x,y,z], ...optional "rotation_deg": [rx,ry,rz], "tolerance_m": ...}]`
  - `"lods": {"strategy": "nanite" | "manual" | "both", "levels": [{"level": int, "max_triangles": int, "screen_size": float}]}`
  - `"skeleton": {"required_bones": [...]}` ONLY when `part_id.startswith("SK_")`
  - `"source": {"kind": "cad" | "rodin" | "manual" | "scan", ...optional "file", "spec_ref", "placeholder"}`
  - Optional `"description"` and `"attaches_to"`
  - NO forbidden extra keys (`schema`, `material_slots`, `uv_maps`, `livery_uv`, `nanite`, `bones`, `notes`, `files`).
- **Spec-driven bounds/mass/sockets:**
  - `settings.spec_contract_path` + `spec_doc` parameter in `build_sidecar(root, settings, spec_doc=None)` and `lint(root, settings, spec_doc=None)`.
  - When a spec contract is provided/configured, preserve spec `bounds`, `mass_kg`, `sockets`, `attaches_to`, and `source` so broken/cm-scaled/shifted meshes fail downstream validation!
- **Separate `<PartId>.manifest.json`:**
  - `build_manifest(pid, version, asset_files, extra=None)` writes `<PartId>.manifest.json` alongside `<PartId>.part.json` with sha256 checksums + tool/Blender provenance.
- **Blender 5.2 fail-closed validator invocation:** include `"--python-exit-code", "1"`.
- **Lowercase socket names:** default `"mount"`, sanitize to `^[a-z][a-z0-9_]*$`, flag invalid names in `lint()`.

### 2. `tools/factory_mesh_pipeline/tools/library_gate.py`
- Zero occurrences of `nodrone` (case-insensitive); env var `FACTORY_MESH_VALIDATOR`.
- Fix `contracts_only_args` default to `"--parts {contract} --contracts-only --report {report}"`.
- Read export file checksums from sibling `<PartId>.manifest.json` (not `.part.json`), and clean up/move `<PartId>.manifest.json` on publish/quarantine.
- Fix `_update_index()` to extract `paintable_slots` from `doc.get("materials")` (`s.get("slot")`).
- Add WSL → Windows `wslpath -w` path bridge whenever `self.blender` ends with `.exe` on Linux.
- Preserve `--python-exit-code 1` on Blender validator runs.

### 3. `tools/factory_mesh_pipeline/tools/README.md`
- Clean `Factory_Mesh_Pipeline` docs covering v1.0 schema, spec-driven bounds, `<PartId>.manifest.json`, fixed CLI, and `--python-exit-code 1` (zero `nodrone` strings).

### 4. `tests/unit/factory-mesh-gate.test.ts`
- Bun integration test suite covering v1.0 sidecar + manifest export in headless Blender 5.2, 100× cm-scale spec-bounds quarantine trap, Library Gate publish + `index.json` `paintable_slots`, immutability (`[same]` + version-bump reject), manifest sha256 anti-tamper reject, `contracts_only` PASS, and `tests/bad_parts` 5-defect quarantine.

## Show-Me Proof Plan
`factory/04_proof/TKT-006/live_demo.sh` runs the real add-on export + `library_gate.py` pipeline live in headless Blender 5.2 and writes into `$DEMO_OUT_DIR`:
- `demo/exported_part.json`
- `demo/exported_manifest.json`
- `demo/library_index.json`
- `demo/quarantine_cm_report.json`
- `demo/preview.png` (1280×720 CPU-safe headless Blender 5.2 visual proof image, `>= 10 KB`)
- `demo/showme.json` (`verdict: "PASS"`).
