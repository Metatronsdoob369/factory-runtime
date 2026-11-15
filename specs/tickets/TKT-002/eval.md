# Acceptance Evaluation Oracle (EVAL) — TKT-002

Gate: `specs/tickets/TKT-002/run_evals.sh`, run on the Dell host from the worktree root. It needs `bun`, `python3`, `git`, and a Hive source containing commit `396af2ce` (`HIVE_SRC`, default `~/Hive`; point it at the GitHub URL if the local clone is behind). It never writes to `HIVE_SRC`: every check runs in throwaway clones pinned to `396af2ce` — cartographer hub present, no roster line — with push disabled and the Dell's usual uncommitted files simulated.

The worker cannot mark this ticket complete until `run_evals.sh` exits 0.

## 1. Automated Verification Checks (Binary Pass/Fail)

### Check 0: Unit tests
`bun test tests/unit/hive-roster.test.ts` passes.

### Check 1: Fixture is valid
Lint at `396af2ce` reports `cartographer` missing from the roster. If it does not, the gate fails rather than passing vacuously.

### Check 2: Remediation runs
`bun tools/hive-roster/remediate.ts <clone>` exits 0.

### Check 3: Diff boundary
Compared with the starting state — content hashes of every path that differs from the fixture commit, committed or not — only `00-Director/Project-Roster.md` changed. Existing lines are unchanged, and every added line matches RD §3.3 for a hub that exists and was not already listed.

### Check 4: Lint delta
No "has a hub but no line in Project-Roster.md" finding remains, and no new links/wiki/hubs finding appears. Deliberately not "`hive-lint.py --check` exits 0": the cartographer hub's own date finding needs a hub edit, which this ticket may not make.

### Check 5: Idempotent
A second run changes nothing.

### Check 6: Adversarial controls
Every run, the Check 3 boundary must reject nine bad remediations: no-op, hub edit, rewritten roster line, nonexistent project, free-form line, duplicate line, new file, extra change to an already-uncommitted file, and a commit touching another file. If it accepts any, the gate fails.

## 2. Definition of Done (DoD)
1. `run_evals.sh` exits 0 in the worktree.
2. Review loop (`.claude/scripts/review-loop.ts TKT-002`) exits `CONVERGED` with 0 blocking findings.
3. Proof written to `factory/04_proof/TKT-002/proof.json`.
