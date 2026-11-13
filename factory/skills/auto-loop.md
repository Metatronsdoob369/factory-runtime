# Skill: Meta-Feedback Auto-Loop (`auto-loop`)

## Trigger
Run automatically after every **3** shipped tickets or immediately following a Watchdog incident / reverted commit:
```bash
bun /home/themachinist/factory_runtime/.claude/scripts/auto-loop.ts
```

## Rules
- Reads `factory/incidents/*.log` and `memory/ledger.md`.
- Synthesizes recurring defect patterns into single-line dated directives appended to `REVIEW.md` (`## 5. Rules Learned Over Time`).
- **Hard Guardrail**: Auto-loop is strictly forbidden from editing `factory/locked_evals/` or weakening any test assertion.
