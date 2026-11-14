# Routing Brief — TKT-001

- **TKT_ID:** TKT-001
- **track:** software
- **risk_tier:** medium
- **mode:** solo
- **Goal:** Scaffold a System Health & Telemetry service (`src/services/health.ts`, `src/api/health-check.ts`, `tests/unit/health.test.ts`) and prove it through `run_evals.sh` + locked oracle + review-loop CONVERGED.

## Measurable exit
1. Unit tests pass.
2. CLI prints JSON with `status` of `healthy` or `degraded` and exits 0.
3. Diff confined to `src/` and `tests/`.
4. `factory/locked_evals/00_smoke_oracle.sh` passes.

## Router note
`ALERT_TKT-001.md` is active (watchdog stall 2026-11-13). Do not promote to ready or respawn until a Router receipt archives that alert. Recycle path: `./recycle_ticket.sh TKT-001`.
