# Skill: Ticket Eval & Gate Compiler (`write-evals`)

## Objective
Author `specs/tickets/<TKT_ID>/eval.md` and `specs/tickets/<TKT_ID>/run_evals.sh` during `02_spec` so `04_proof` and `review-loop.ts` have an unambiguous, non-spoofable pass/fail gate.

## Template for `run_evals.sh`
```bash
#!/usr/bin/env bash
set -euo pipefail

ORACLE="/workspace/locked_evals/00_smoke_oracle.sh"
[ -x "${ORACLE}" ] || ORACLE="/home/themachinist/factory_runtime/factory/locked_evals/00_smoke_oracle.sh"

# 1. Always run immutable locked oracle first
"${ORACLE}"

# 2. Run ticket-specific unit / integration / artifact assertions below
echo "[EVAL] Running ticket assertions..."
```

## Spatial / 3D Ticket Assertions
For `track: spatial-3d`, `run_evals.sh` must call:
```bash
PY="/home/themachinist/.venvs/flyover/bin/python"
GATE="/home/themachinist/.claude/skills/spatial-media-factory/scripts/verify_artifact_gate.py"
"${PY}" "${GATE}" <stl|glb|blend|media> <target-artifact> [expected-flags]
```
