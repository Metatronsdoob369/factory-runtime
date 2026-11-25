---
ticket_id: TKT-005
track: software
risk_tier: medium
status: specified
objective: Wire Factory_Mesh_Pipeline part_validator.py into factory_runtime with a fail-closed WSL/Blender 5.2 wrapper, CPU-safe assembly visual proof renderer, postpass hook, and integration tests.
in_scope:
  - tools/part-validator/validate-parts.sh
  - tools/part-validator/render-assembly-proof.py
  - tools/code-mode/postpass_sarn_exports.py
  - tests/unit/part-validator.test.ts
non_goals:
  - Do not modify upstream files inside tools/part-validator/nodrone_contract/
  - Do not require GPU or CUDA in render-assembly-proof.py
  - Do not modify specs/tickets/ or factory/locked_evals/
---

# Requirements Document (RD) — TKT-005: Nodrone Part Validator & Export Post-Pass Gate

## 1. Objective & Buyer Value
`tools/part-validator/nodrone_contract/` contains the Nodrone v1.0 JSON schemas (`part-contract-1.0.schema.json`, `assembly-contract-1.0.schema.json`) and `nodrone_part_validator.py`, which checks modular vehicle parts (`.glb`, `.fbx`, `.blend`) and full socket-mounted assemblies against UE5-native conventions (meters, +Z up, +X forward, applied transforms, `SOCKET_<name>` empties, exact material slots, livery UV overlap, and full-car bounds/mass).

Right now nothing in `factory_runtime` invokes it, and calling Windows `blender.exe` from WSL fails silently (exits `0` even when Python calls `sys.exit(1)`) unless `--python-exit-code 1` is passed and WSL paths are converted with `wslpath -w`.

This ticket delivers:
1. **`tools/part-validator/validate-parts.sh`** (executable Bash script):
   - Runs `nodrone_part_validator.py` either in plain Python (`--contracts-only`) OR in headless Blender 5.2 (`/mnt/c/Tools/Blender 5.2/blender.exe` by default, overridable via `BLENDER_BIN` or `--blender <path>`).
   - Automatically translates WSL paths (`--parts`, `--assembly`, `--schemas`, `--report`) to Windows paths via `wslpath -w` when invoking Windows `blender.exe` (handling non-existent `--report` output paths cleanly by translating their parent dir + basename!).
   - ALWAYS passes `--background --factory-startup --python-exit-code 1` to Blender so validator failures propagate as exit code `1` (fail-closed!).
   - Exits `2` on missing/unknown usage arguments.
   - Prints a concise summary and leaves the JSON report at the requested `--report` path.

2. **`tools/part-validator/render-assembly-proof.py`** (Blender 5.2 Python script):
   - Invoked headless via `blender.exe --background --factory-startup --python-exit-code 1 --python render-assembly-proof.py -- --parts <dir> --assembly <asm.json> --out <out.png>`.
   - Imports every part referenced by the assembly, places every child instance accurately at its parent's `SOCKET_<name>` transform (applying socket location & rotation), sets up a clean 3/4 studio camera framing the assembled car bounds + clean lighting/background, and renders a **`1280x720` PNG** using a **CPU-safe** engine (e.g., `BLENDER_WORKBENCH` or Cycles `CPU` — must NOT require CUDA/GPU so it never contends with Wing 1 GPU workloads!).
   - Must handle Blender 5.2 API cleanly (never assume deprecated Blender 3.x/4.x enum names; probe valid render engines cleanly if needed).

3. **`tools/code-mode/postpass_sarn_exports.py`** (minimal, backward-compatible extension):
   - Add optional CLI flags `--validate-parts-dir <dir>` and `--validate-assembly <path>` (both default `None`, preserving 100% existing behavior when omitted).
   - When `--validate-parts-dir` is supplied, invoke `tools/part-validator/nodrone_contract/nodrone_part_validator.py` (via Python `import` or `subprocess` inside Blender) on the specified parts (and optional assembly), attach the parsed validation report summary under `report["contract_validation"]`, and raise/exit `1` if any part or assembly fails validation.

4. **`tests/unit/part-validator.test.ts`** (Bun test suite):
   - Verifies `--contracts-only` PASS on `examples/parts` + `ASM_OpenWheel_Base.json` (`exit 0`, JSON report written & `failed == 0`).
   - Verifies headless Blender 5.2 PASS on `examples/parts` + `ASM_OpenWheel_Base.json` (`exit 0`, 4 passed, 0 failed).
   - Verifies headless Blender 5.2 FAIL-CLOSED on `tests/bad_parts` (`exit 1` — proving `--python-exit-code 1` works!) and verifies the JSON report contains all 5 error codes: `BOUNDS`, `MISSING_SLOT`, `EXTRA_SLOT`, `LIVERY_UV_OVERLAP`, `MISSING_SOCKET`.
   - Verifies usage error (`validate-parts.sh` with no `--parts` / `--assembly`) exits non-zero (`exit 2`).

## 2. Non-Goals
- Do NOT modify any file inside `tools/part-validator/nodrone_contract/` (keep the upstream reference kit untouched).
- Do NOT require GPU / CUDA in `render-assembly-proof.py`.
- Do NOT touch `specs/tickets/` or `factory/locked_evals/`.

## 3. Show-Me Proof Plan (Agreed Before Build — Visual-First)
- **Format:** **REAL VISUAL RENDER (`demo/render.png`)** automatically framed by Factory Showroom (`http://127.0.0.1:8795`), uploaded to NocoDB **`Factory Runtime / Tickets`** (`Proof` cover), and sent to Telegram DM.
- **What `live_demo.sh` proves live:**
  1. Runs `bash tools/part-validator/validate-parts.sh --parts ... --assembly ... --report "$DEMO_OUT_DIR/pass_report.json"` live in headless Blender 5.2 on `examples/parts` + `ASM_OpenWheel_Base.json` (must exit `0`, 4/4 PASS).
  2. Runs `bash tools/part-validator/validate-parts.sh --parts ... --report "$DEMO_OUT_DIR/fail_report.json"` live in headless Blender 5.2 on `tests/bad_parts` (must exit `1`, catching all 5 errors).
  3. Runs `render-assembly-proof.py` live in headless Blender 5.2 to render the validated socket-assembled open-wheel car (`SM_Body` + `SM_RearWing` + 4x `SM_Wheel`) into **`$DEMO_OUT_DIR/render.png`** (`1280x720`, non-blank PNG) and writes `$DEMO_OUT_DIR/showme.json` summarizing the live PASS (4/4) + negative-control FAIL (5/5 defects caught).
- **Approval Gate:** `risk_tier: medium` — pauses at `AWAITING_HUMAN_APPROVAL` for operator sign-off before merging to `main`.
