# Routing Brief — TKT-003

- **TKT_ID:** TKT-003
- **track:** software
- **risk_tier:** high
- **mode:** solo
- **Goal:** Build the unattended Dell Hive roster runner (`tools/hive-roster/run.sh`, `tools/hive-roster/guard.ts`, systemd `hive-roster.{service,timer}`, and `tests/unit/hive-roster-guard.test.ts`) chaining onto shipped `TKT-002`'s `remediate.ts` with `flock`, deploy-key-only SSH, throwaway clone, boundary & lint gates, atomic roster copy-back, and full rollback.

## Measurable exit
1. `specs/tickets/TKT-003/run_evals.sh` (Checks 0–8: unit tests, fast-forward sync, idempotency, lock busy, refusal cases, deploy-key-only SSH args, 10 bad-remediation gates, push-rejection rollback + recovery) exits 0.
2. `factory/locked_evals/00_smoke_oracle.sh` passes.
3. Live Show-Me Demonstration (`live_demo.sh` + `DEMO_MANIFEST.md` → `demo/{before.txt,after.txt}`) runs `run.sh` live against a hermetic local bare "GitHub" remote + throwaway Hive copy, showing the exact pushed commit, untouched uncommitted Dell files, and verified rollback on push rejection.
4. `review-loop.ts` reaches `CONVERGED` and pauses at `AWAITING_HUMAN_APPROVAL` (high risk) with the visual card published to Factory Showroom (`http://127.0.0.1:8795`) and Telegram DM.
