# Stage 06 — Risk-Scaled Shipping & Ledger Write-Through (`factory/06_ship`)

## Role
Integrate converged worktrees cleanly into `main` according to the ticket's Risk Tier and record durable factory memory.

## Risk-Based Approval Gateway
- **Tier 1 (`low`)**: Docs, copy, localized styles, isolated tests, read-only scripts -> **0 human approvals** required once `CONVERGED` and `00_smoke_oracle.sh` + `run_evals.sh` pass.
- **Tier 2 (`medium`)**: Standard `src/services/` business logic, UI flows, DB queries, local Blender/UE5/CAD renders -> **1 human approval** required prior to `main` merge.
- **Tier 3 (`high`)**: `auth/`, `billing/`, factory bootstrap/watchdog/locked_evals, CI/CD, or paid external cloud generation runs -> **2 approvals / explicit Commander sign-off** required.

## Integration Sequence
1. Rebase or verify clean merge of `feat/<TKT_ID>` onto `main` inside `worktrees/<TKT_ID>` and re-run `00_smoke_oracle.sh`.
2. Merge `--no-ff` into `main` with commit message `feat(<TKT_ID>): <concise summary> [verified]`.
3. Write release receipt `factory/06_ship/<TKT_ID>_shipped.md` and append a single-line entry to `memory/ledger.md` + `memory/runs/<TKT_ID>.json`.
4. Clean up ephemeral worktree (`git worktree remove worktrees/<TKT_ID>`).
5. Every **3** completed runs, invoke `bun .claude/scripts/auto-loop.ts` to synthesize recurring lessons into `REVIEW.md`.
