---
ticket_id: TKT-006
track: software
risk_tier: medium
status: specified
objective: Align nodrone_part_tools.py and nodrone_library_gate.py with part-contract-1.0.schema.json (spec-driven bounds, separate .manifest.json checksums, fixed validator CLI + WSL Blender bridge, --python-exit-code 1, and materials[].slot indexing) with full headless Blender 5.2 gate proof.
in_scope:
  - tools/part-validator/nodrone_tools/nodrone_part_tools.py
  - tools/part-validator/nodrone_tools/nodrone_library_gate.py
  - tools/part-validator/nodrone_tools/README.md
  - tests/unit/nodrone-tools-gate.test.ts
non_goals:
  - Do not modify upstream files inside tools/part-validator/nodrone_contract/
  - Do not require GPU or CUDA in headless Blender tests or demo renders
  - Do not modify specs/tickets/ or factory/locked_evals/
---

# TKT-006 — Nodrone Add-on & Library Gate v1.0 Alignment

## Problem Statement
`tools/part-validator/nodrone_tools/nodrone_part_tools.py` (Blender add-on) and `tools/part-validator/nodrone_tools/nodrone_library_gate.py` (staging → library/quarantine gate) were drafted before `tools/part-validator/nodrone_contract/schemas/part-contract-1.0.schema.json` was finalized. A live audit uncovered 8 concrete failures:

1. **Schema mismatch (~22 validation errors):** `build_sidecar()` emits `"schema": "nodrone.part/1"`, `"units": "meters"`, `"pivot": [0,0,0]`, `"material_slots"`, `"uv_maps"`/`"livery_uv"`, `"lods": [...]`, `"category": "body"|"other"`, and extra properties (`files`, `nanite`, `bones`, `notes`, `bounds.size`, socket `object`/`rotation_quat_wxyz`/`rotation_euler_deg`), all rejected by `part-contract-1.0.schema.json` (`additionalProperties: false`).
2. **Self-measured bounds design flaw:** `build_sidecar()` overwrites `bounds` with `local_bounds(mesh)`. If a part is exported in centimeters or with a shifted pivot, the contract echoes the broken geometry and the validator passes it.
3. **Checksums inside `.part.json`:** `nodrone_library_gate.py` reads `doc.get("files")` from `.part.json`, which `part-contract-1.0.schema.json` forbids. Export file checksums must live in a sibling `<PartId>.manifest.json`.
4. **Wrong `--contracts-only` CLI in gate:** `contracts_only_args` defaults to `--contracts-only {contract} --report {report}` (missing `--parts`), exiting `2` in `nodrone_part_validator.py`.
5. **WSL/Windows Blender path bridge missing in gate:** On WSL2 calling Windows `/mnt/c/Tools/Blender 5.2/blender.exe`, Linux paths passed to Blender fail to open unless converted via `wslpath -w`.
6. **Missing `--python-exit-code 1` in add-on:** `NODRONE_OT_export` invokes Blender without `--python-exit-code 1`, so Blender 5.2 exits `0` even when validation fails.
7. **Broken `library/index.json` paintable slot indexing:** `Gate._update_index()` reads `doc.get("material_slots")` (`s.get("name")`) instead of `doc.get("materials")` (`s.get("slot")`).
8. **Uppercase default socket name:** `NODRONE_OT_add_socket` defaults to `"Mount"`, violating the schema regex `^[a-z][a-z0-9_]*$`.

## Requirements

### 1. `tools/part-validator/nodrone_tools/nodrone_part_tools.py`
- **`build_sidecar(root, settings, spec_doc=None)`** must produce JSON that validates with **zero errors** against `part-contract-1.0.schema.json`:
  - `"contract_version": "1.0"`
  - `"part_id"`, `"version"` (semver `X.Y.Z`), `"category"` in `["chassis", "aero", "suspension", "wheel", "cockpit", "driver", "misc"]`
  - `"frame": {"units": "m", "up": "+Z", "forward": "+X"}`
  - `"pivot": {"type": <pivot_type>}` (`vehicle_origin | attach_point | geometric_center`, editable via `settings.pivot_type`, default `"attach_point"` or `"vehicle_origin"` for `chassis`)
  - `"bounds": {"min": [x,y,z], "max": [x,y,z], "tolerance_m": ...}` (NO `"size"` key!)
  - `"mass_kg"` (positive number `> 0`; never write `0` — enforce default `> 0` or take from `spec_doc`)
  - `"materials": [{"slot": "<M_...>", "paintable": bool, ...optional "mask_channel" / "default_instance"}]`
  - `"uv": {"channel_count": int, "names": [...], ...optional "livery_channel": int, "livery_max_overlap": float}`
  - `"sockets": [{"name": "<lowercase>", "location": [x,y,z], ...optional "rotation_deg": [rx,ry,rz], "tolerance_m": ...}]`
  - `"lods": {"strategy": "nanite" | "manual" | "both", "levels": [{"level": int, "max_triangles": int, "screen_size": float}]}`
  - `"skeleton": {"required_bones": [...]}` ONLY when `part_id.startswith("SK_")` (never emit empty `"bones": []`)
  - `"source": {"kind": "cad" | "rodin" | "manual" | "scan", ...optional "file", "spec_ref", "placeholder"}` (valid against schema; NO `blend`/`blender`/`generated_utc`/`tool` inside `.part.json`!)
  - Optional `"description"` (from `settings.notes` if non-empty) and optional `"attaches_to"` (preserved from `spec_doc` if present).
  - **NO forbidden extra keys** (`schema`, `material_slots`, `uv_maps`, `livery_uv`, `nanite`, `bones`, `notes`, `files`).
- **Spec-driven bounds/mass/sockets:**
  - Add `spec_contract_path` (`FILE_PATH` StringProperty) to `NODRONE_PartSettings` and allow passing `spec_doc` directly into `build_sidecar(root, settings, spec_doc=None)` (or loading from `settings.spec_contract_path` when set).
  - When a spec contract is loaded/provided, `build_sidecar()` MUST preserve the spec's `bounds`, `mass_kg`, `sockets` (target positions/rotations/tolerances), `attaches_to`, and `source` (unless explicitly overridden) so that broken/cm-scaled/shifted meshes **cannot overwrite spec bounds** and **will fail** downstream validation!
  - In `lint(root, settings, spec_doc=None)`: when a spec is available, compare live `local_bounds(mesh)` against spec `bounds` (flagging ERROR if outside `tolerance_m`) and warn when no spec is attached (self-measured draft bounds).
- **Separate `<PartId>.manifest.json`:**
  - Add helper `build_manifest(pid, version, asset_files, extra=None)` writing `<PartId>.manifest.json` alongside `<PartId>.part.json` during export, containing `{"part_id", "version", "files": [{"path", "sha256"}], "blend", "blender", "generated_utc", "tool"}`.
- **Blender 5.2 fail-closed validator invocation:**
  - In `NODRONE_OT_export`, include `"--python-exit-code", "1"` in the headless Blender command line.
- **Lowercase socket names:**
  - `NODRONE_OT_add_socket` defaults `name` to `"mount"` and lowercases/sanitizes to `^[a-z][a-z0-9_]*$`. `lint()` flags ERROR if any `SOCKET_<name>` has uppercase or invalid characters.
- **Preserve Blender 4.2–5.3 compatibility** (`import bpy` must remain clean inside headless Blender 5.2.2 LTS; pure helpers like `build_manifest` / schema mapping testable).

### 2. `tools/part-validator/nodrone_tools/nodrone_library_gate.py`
- **Fix `contracts_only_args` default:** `"--parts {contract} --contracts-only --report {report}"` (in both `Gate.__init__` and `argparse` CLI default).
- **Read checksums from `<PartId>.manifest.json`:**
  - In `precheck()`, read sibling `<PartId>.manifest.json` (if present) for `files[].{path, sha256}` (falling back cleanly if no manifest exists, and NEVER requiring `files` inside `.part.json`). If an asset hash mismatches the manifest, fail closed with a clear tamper/hash mismatch error before running Blender.
  - Also clean up/move `<PartId>.manifest.json` together with assets + `.part.json` on publish (`_publish` / `_cleanup`) and quarantine (`_reject`).
- **Fix `_update_index()`:**
  - Extract `paintable_slots` from `doc.get("materials")`: `[m.get("slot") for m in (doc.get("materials") or []) if m.get("paintable") and m.get("slot")]`.
- **WSL → Windows Blender path bridge:**
  - Add a clean helper `_for_blender(path)` inside `Gate`: when `self.blender` ends with `.exe` (case-insensitive) and `sys.platform.startswith("linux")` (WSL), convert file/dir arguments (`asset`, `contract`, `report`, `dir`, `contracts_dir`, `self.validator`) via `wslpath -w` before passing them to `blender.exe`. Keep native Linux/macOS/Windows paths completely untouched.
- **Keep `--python-exit-code 1`** on headless Blender validator invocation (already present — preserve it!).
- **Keep `contract_hash(doc)` deterministic** across re-exports (still ignoring volatile fields if any, hashing canonical sorted JSON).
- **Preserve CLI & Python API compatibility:** `python3 nodrone_library_gate.py --staging ... --library ... --blender ... --validator ...` and `Gate(...).process_part(...)` / `.process_staging(...)`.

### 3. `tools/part-validator/nodrone_tools/README.md`
- Update documentation to accurately describe:
  - v1.0 schema alignment (`part-contract-1.0.schema.json`)
  - Spec-driven bounds workflow (why bounds come from the spec contract, not overwritten by mesh measurements)
  - Separate `<PartId>.manifest.json` for sha256 checksums + provenance
  - Fixed `--contracts-only` CLI (`--parts {contract} --contracts-only --report {report}`) and Blender 5.2+ `--python-exit-code 1` requirement.

### 4. `tests/unit/nodrone-tools-gate.test.ts`
- Bun integration test suite (`bun test tests/unit/nodrone-tools-gate.test.ts`) verifying:
  1. Headless Blender 5.2 loads `nodrone_part_tools.py`, builds a sidecar for canonical `SM_RearWing.glb` using its spec contract, exports `.glb` + `.part.json` + `.manifest.json` → `.part.json` has **0 schema errors** in `nodrone_part_validator.py --contracts-only` AND **0 mesh errors** in headless Blender 5.2, and contains NO forbidden keys (`files`, `material_slots`, `schema`, `nanite`, `bones`).
  2. Spec-driven bounds trap test: scaling the `SM_RearWing` mesh 100× (simulating cm export) while linked to the spec contract preserves the spec's bounds in `.part.json` AND causes headless Blender 5.2 `nodrone_library_gate.py` to **REJECT & QUARANTINE** with `BOUNDS`!
  3. Library Gate full publish test: valid exported `SM_RearWing` passes through `nodrone_library_gate.py` (with headless Blender 5.2) → lands in `library/SM_RearWing/<version>/`, writes `manifest.json` + `gate_report.json`, and updates `library/index.json` with `paintable_slots: ["M_RearWing_Paint"]` and `sockets: ["mount"]`.
  4. Library Gate immutability test: identical re-export → `[same]` no-op (exit 0); modified content under same version → rejected (`bump the version`, exit 1).
  5. Library Gate anti-tamper manifest test: mutating a byte of staged `.glb` after export → rejected on sha256 mismatch before invoking Blender.
  6. Library Gate `contracts_only` CLI test: calling `Gate.run_validator(..., contracts_only=True)` uses `--parts {contract} --contracts-only --report {report}` and exits `0` on valid `SM_RearWing.part.json` (not usage error `2`!).
  7. Library Gate `tests/bad_parts` fail-closed test: staging `tests/bad_parts/SM_RearWing.{glb,part.json}` → rejected by headless Blender 5.2 and moved to `quarantine/` with all 5 defect codes in `validator_report.json`.

## Show-Me Proof Plan
`factory/04_proof/TKT-006/live_demo.sh` must run the real add-on export + `nodrone_library_gate.py` pipeline live in headless Blender 5.2 and write into `$DEMO_OUT_DIR`:
- `demo/exported_part.json` — real v1.0 sidecar generated by `nodrone_part_tools.build_sidecar()`
- `demo/exported_manifest.json` — real companion manifest with sha256 checksums
- `demo/library_index.json` — real `library/index.json` published by `nodrone_library_gate.py` showing `paintable_slots` & `sockets`
- `demo/quarantine_cm_report.json` — real quarantine `gate_report.json` proving the 100× cm-scaled mesh against the spec contract was caught and rejected with `BOUNDS`
- `demo/preview.png` — 1280×720 visual proof image (CPU-safe headless Blender 5.2 render of the gated `SM_RearWing` or annotated PASS vs QUARANTINE visual card, `>= 10 KB`) so Factory Showroom & NocoDB display a real visual proof cover!
- `demo/showme.json` — machine-readable summary (`verdict: "PASS"`).
