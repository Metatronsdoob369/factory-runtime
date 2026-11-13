# Skill: Convergent Multi-Pass Review (`review-loop`)

## Execution
```bash
bun /home/themachinist/factory_runtime/.claude/scripts/review-loop.ts <TKT_ID>
```

## Mechanics
- Executes `specs/tickets/<TKT_ID>/run_evals.sh` + `factory/locked_evals/00_smoke_oracle.sh` first.
- Spawns an adversarial fresh-context review pass against `REVIEW.md`.
- Round 1 scopes `main...HEAD`; Rounds 2–3 scope `HEAD~1..HEAD` (diff-only).
- Ignores `NIT` and `PRE_EXISTING` items for blocking status, deduplicates `bugClass:file`, and escalates cleanly after Round 3 via `escalation_report.md`.
