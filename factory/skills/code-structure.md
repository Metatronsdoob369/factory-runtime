# Skill: Service-Layer Architecture Enforcer (`code-structure`)

## Layer Boundaries (`src/`)
1. **`src/ui/` & `src/api/` (Presentation / Transport)**:
   - Parses HTTP/CLI/UI inputs, calls `src/services/*`, and formats outputs.
   - **Forbidden**: SQL/ORM calls, filesystem state mutations, or direct imports from `src/repositories/`.
2. **`src/services/` (Domain & Orchestration)**:
   - Owns validation, business invariants, error classification, timeouts, and cross-repository transactions.
   - Calls `src/repositories/*` via typed interfaces.
3. **`src/repositories/` (Data Access)**:
   - Owns database queries, file ledgers, and external storage I/O. Zero UI or HTTP response logic.

## Verification
Run `/workspace/locked_evals/00_smoke_oracle.sh` after every structural edit to confirm zero layer-crossing imports.
