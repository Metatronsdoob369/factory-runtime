# Stage 05 — Adversarial Convergence Review (`factory/05_review`)

## Role
Run an independent, fresh-context critique governed by `REVIEW.md` and orchestrated by `.claude/scripts/review-loop.ts`.

## Execution Command
```bash
bun /home/themachinist/factory_runtime/.claude/scripts/review-loop.ts <TKT_ID>
```

## Convergence Rules
1. **Prove Before Review**: `review-loop.ts` runs `run_evals.sh` + `00_smoke_oracle.sh` first. If evals fail, the round immediately routes back to remediation without wasting a review pass.
2. **Fresh Adversarial Context**: The reviewer inspects only the diff (`main...HEAD` in Round 1; incremental `HEAD~1..HEAD` in Rounds 2–3), `REVIEW.md`, `rd.md`, `eval.md`, and `04_proof/<TKT_ID>/proof.json`.
3. **Filtering & Deduplication**:
   - Only `CRITICAL` and `REGRESSION` findings block convergence.
   - `NIT` (capped at 2) and `PRE_EXISTING` findings are recorded without triggering rewrite oscillation.
   - Previously resolved `bugClass:file` keys cannot be re-flagged.
4. **3-Round Hard Cap**: If blocking findings remain after Round 3, status becomes `ESCALATED` and `specs/tickets/<TKT_ID>/escalation_report.md` is written for human decision.

## Exit Gate to `06_ship`
- `specs/tickets/<TKT_ID>/state.json` records `"status": "CONVERGED"`, and scorecard is saved to `factory/05_review/<TKT_ID>_scorecard.json`.
