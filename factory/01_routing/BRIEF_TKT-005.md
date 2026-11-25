# Routing Brief — TKT-005

- **TKT_ID:** TKT-005
- **track:** software
- **risk_tier:** medium
- **mode:** solo
- **Goal:** Integrate `tools/part-validator/nodrone_contract/nodrone_part_validator.py` into `factory_runtime` via a WSL↔Windows fail-closed wrapper (`tools/part-validator/validate-parts.sh`), a CPU-safe Blender 5.2 assembly proof renderer (`tools/part-validator/render-assembly-proof.py`), an optional fail-closed contract validation hook in `tools/code-mode/postpass_sarn_exports.py`, and integration tests (`tests/unit/part-validator.test.ts`).

## Measurable exit
1. `validate-parts.sh --contracts-only` passes `examples/parts` + `ASM_OpenWheel_Base.json` (exit 0) and writes a valid JSON report.
2. `validate-parts.sh` in headless Blender 5.2 (`--python-exit-code 1`) passes `examples/parts` + `ASM_OpenWheel_Base.json` (exit 0) and FAILS CLOSED (exit != 0) on `tests/bad_parts`, reporting all 5 defects (`BOUNDS`, `MISSING_SLOT`, `EXTRA_SLOT`, `LIVERY_UV_OVERLAP`, `MISSING_SOCKET`).
3. `postpass_sarn_exports.py` accepts optional `--validate-parts-dir` / `--validate-assembly` flags without breaking existing CLI usage.
4. Visual Show-Me Demo (`live_demo.sh`) renders a real Blender 5.2 studio image (`demo/render.png`) of the validated socket-assembled open-wheel car and publishes it to Showroom, NocoDB `Factory Runtime / Tickets`, and Telegram, pausing at `AWAITING_HUMAN_APPROVAL`.
