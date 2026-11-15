# Acceptance Evaluation Oracle (EVAL) — TKT-003

Gate: `specs/tickets/TKT-003/run_evals.sh`, run on the Dell host from the worktree root. It needs `bun`, `python3`, `git`, `flock`, TKT-002's `tools/hive-roster/remediate.ts` on the branch, and a Hive source containing commit `396af2ce` (`HIVE_SRC`, default `~/Hive`; any clone or URL works, it is copied once). It is hermetic: per scenario, a local bare repo stands in for GitHub (`main` at `396af2ce` — cartographer hub, no roster line) and a clone of it stands in for `~/Hive`, with the Dell's usual uncommitted files simulated. That clone's `origin` is an empty decoy repo, so a fetch or push through `origin` — where the `gh` token lives on the real Dell — is caught. Nothing touches the network, the real `~/Hive`, the real lock, or the deploy key.

The worker cannot mark this ticket complete until `run_evals.sh` exits 0.

## 1. Automated Verification Checks (Binary Pass/Fail)

### Check 0: Prerequisites, units, unit tests
`remediate.ts` and all in-scope files exist; `run.sh` parses; `bun test tests/unit/hive-roster-guard.test.ts` passes. The units carry `Type=oneshot`, the `ExecStart` line, `OnCalendar=*-*-* 07:15`, `Persistent=true`, `WantedBy=timers.target`. `run.sh` contains no force push, `reset --hard`, `stash`, `clean`, or `checkout -- .`.

### Check 1: Fixture is valid
Lint at `396af2ce` reports `cartographer` missing from the roster. If it does not, the gate fails rather than passing vacuously.

### Check 2: Lands the line
"GitHub" first gains an unrelated commit, so the runner must fast-forward. The runner exits 0. GitHub's `main` is then exactly one commit past that upstream commit, touching only the roster, by appended well-formed lines naming exactly `cartographer`. `~/Hive`'s `HEAD` and `origin/main` equal GitHub's `main`; the two simulated uncommitted files are byte-identical and still uncommitted; `~/Hive`'s remotes are unchanged and the decoy is empty.

### Check 3: Idempotent
A second run exits 0 and changes nothing anywhere.

### Check 4: Lock
With the lock held, the runner exits 0 and changes nothing.

### Check 5: Refusals change nothing
Exit 1, GitHub and `~/Hive` as found, for: not a fast-forward; local commits GitHub lacks; roster already modified; not on `main`. Exit 2, nothing touched, for an SSH remote without a deploy key.

### Check 6: Deploy key only
With an SSH remote and a stand-in `ssh` that records its arguments, `ssh` is called with `-i <key>`, `IdentitiesOnly=yes`, `IdentityAgent=none`, `BatchMode=yes`; the runner then exits 1 and changes nothing.

### Check 7: Gates reject bad remediations
With stand-in remediations, the runner exits 1 and nothing reaches `~/Hive` or GitHub for each of: no-op while cartographer is missing, crash after a valid append, hub edit, rewritten roster line, nonexistent project, free-form line, duplicate line, new file, a commit in the clone, and a well-formed line carrying a dead `[[link]]` (only the lint gate can catch that one).

### Check 8: Rollback, then recovery
With GitHub rejecting the push, the runner exits 1 after attempting it, and `~/Hive` is exactly as found: `HEAD` and `origin/main` at the fixture, roster unchanged, nothing staged. With the rejection removed, the next run lands the line as in Check 2.

## 2. Definition of Done (DoD)
1. `run_evals.sh` exits 0 in the worktree.
2. Review loop (`.claude/scripts/review-loop.ts TKT-003`) exits `CONVERGED` with 0 blocking findings.
3. Proof written to `factory/04_proof/TKT-003/proof.json`.
