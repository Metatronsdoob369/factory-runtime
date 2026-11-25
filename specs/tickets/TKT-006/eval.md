# Evaluation Criteria — TKT-006

All checks are executed deterministically by `specs/tickets/TKT-006/run_evals.sh <worktree_path>`.

1. **In-scope files & syntax:** `nodrone_part_tools.py`, `nodrone_library_gate.py`, `README.md`, and `tests/unit/nodrone-tools-gate.test.ts` exist, pass `python3 -m py_compile`, and upstream `tools/part-validator/nodrone_contract/` is completely untouched.
2. **Gate CLI & static audit:**
   - `nodrone_library_gate.py` defaults `contracts_only_args` to `--parts {contract} --contracts-only --report {report}` (verified via `Gate.run_validator(..., contracts_only=True)` returning PASS, not exit 2).
   - `nodrone_part_tools.py` passes `--python-exit-code 1` to Blender validator calls and defaults socket names to lowercase.
3. **Headless Blender 5.2 add-on export + strict v1.0 schema compliance:**
   - Loading `nodrone_part_tools.py` in headless Blender 5.2 and exporting `SM_RearWing` produces `<PartId>.part.json` (0 errors in `nodrone_part_validator.py` both `--contracts-only` and full Blender mesh check; zero forbidden keys) + sibling `<PartId>.manifest.json` with valid sha256.
4. **Spec-driven bounds protection (anti-cm-export trap):**
   - Scaling `SM_RearWing` 100× while linked to its spec `.part.json` preserves spec bounds in `.part.json` and causes `nodrone_library_gate.py` (headless Blender 5.2) to **reject and quarantine** with error code `BOUNDS`.
5. **Library Gate publish, index, immutability, anti-tamper & bad_parts quarantine:**
   - Valid part publishes to `library/SM_RearWing/<ver>/` with `library/index.json` listing `paintable_slots: ["M_RearWing_Paint"]` and `sockets: ["mount"]`.
   - Identical re-export is `[same]` no-op; modified content at same version is rejected.
   - Tampered `.glb` fails precheck sha256 mismatch against `.manifest.json`.
   - `tests/bad_parts/SM_RearWing` fails closed in headless Blender 5.2 and moves to `quarantine/` with all 5 defect codes (`BOUNDS`, `MISSING_SLOT`, `EXTRA_SLOT`, `LIVERY_UV_OVERLAP`, `MISSING_SOCKET`).
6. **Unit/integration suite passes:** `bun test tests/unit/nodrone-tools-gate.test.ts` exits `0`.
7. **Immutable locked oracle passes:** `bash factory/locked_evals/00_smoke_oracle.sh` exits `0`.
