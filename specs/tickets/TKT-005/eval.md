# Acceptance Specification (`eval.md`) — TKT-005

1. `tools/part-validator/validate-parts.sh` exists and is executable.
2. `tools/part-validator/render-assembly-proof.py` exists and parses cleanly with `python3 -m py_compile`.
3. `tools/code-mode/postpass_sarn_exports.py` parses cleanly with `python3 -m py_compile` and exposes `--validate-parts-dir` and `--validate-assembly`.
4. `bun test tests/unit/part-validator.test.ts` exits `0` with all assertions passing.
5. `bash tools/part-validator/validate-parts.sh --contracts-only --parts tools/part-validator/nodrone_contract/examples/parts --assembly tools/part-validator/nodrone_contract/examples/ASM_OpenWheel_Base.json --report <tmp>` exits `0` and writes a JSON report with 0 failures.
6. `bash tools/part-validator/validate-parts.sh --parts tools/part-validator/nodrone_contract/examples/parts --assembly tools/part-validator/nodrone_contract/examples/ASM_OpenWheel_Base.json --report <tmp>` runs headless Blender 5.2, exits `0`, and writes a JSON report with 4 passed, 0 failed.
7. `bash tools/part-validator/validate-parts.sh --parts tools/part-validator/nodrone_contract/tests/bad_parts --report <tmp>` runs headless Blender 5.2, exits non-zero (fail-closed!), and writes a JSON report containing `BOUNDS`, `MISSING_SLOT`, `EXTRA_SLOT`, `LIVERY_UV_OVERLAP`, and `MISSING_SOCKET`.
8. Headless Blender 5.2 running `tools/part-validator/render-assembly-proof.py` against `examples/parts` + `ASM_OpenWheel_Base.json` produces a valid, non-empty, non-blank PNG image (`>= 10 KB`).
9. `factory/locked_evals/00_smoke_oracle.sh` exits `0`.
10. Zero modifications inside `tools/part-validator/nodrone_contract/`.
