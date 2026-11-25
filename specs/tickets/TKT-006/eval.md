# Evaluation Criteria — TKT-006

All checks are executed deterministically by `specs/tickets/TKT-006/run_evals.sh <worktree_path>`.

1. **In-scope files, syntax, zero legacy `nodrone` strings, and untouched `contract/`:** `blender_part_tools.py`, `library_gate.py`, `README.md`, and `tests/unit/factory-mesh-gate.test.ts` exist, pass `python3 -m py_compile`, contain zero case-insensitive `nodrone` occurrences, and `tools/factory_mesh_pipeline/contract/` is untouched on `feat/TKT-006`.
2. **Gate CLI & static audit:** `library_gate.py` defaults `contracts_only_args` to `--parts {contract} --contracts-only --report {report}`, and `blender_part_tools.py` passes `--python-exit-code 1` to Blender validator calls.
3. **Gate `contracts_only` mode passes:** `Gate.run_validator(..., contracts_only=True)` returns PASS on canonical `SM_RearWing.part.json` (not usage error `2`).
4. **Headless Blender 5.2 add-on export + spec-driven cm-trap + Library Gate publish/quarantine:**
   - Good export produces pure v1.0 `.part.json` + `.manifest.json`, publishes to `library/SM_RearWing/<ver>/`, and populates `library/index.json` with `paintable_slots: ["M_RearWing_Paint"]` and `sockets: ["mount"]`.
   - 100× cm-scaled export against spec contract preserves spec bounds and is rejected & quarantined by headless Blender 5.2 `library_gate.py` with `BOUNDS`.
5. **Bun unit/integration suite passes:** `bun test tests/unit/factory-mesh-gate.test.ts` exits `0`.
6. **Immutable locked oracle passes:** `bash factory/locked_evals/00_smoke_oracle.sh` exits `0`.
