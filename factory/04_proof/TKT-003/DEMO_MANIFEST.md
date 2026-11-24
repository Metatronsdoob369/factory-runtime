# TKT-003 Live Show-Me Demonstration Manifest

## What this live demonstration proves
`live_demo.sh` runs the real `tools/hive-roster/run.sh` (chaining `tools/hive-roster/remediate.ts` and `tools/hive-roster/guard.ts`) against a **hermetic local bare "GitHub" repository** and a **throwaway clone of `~/Hive` at `396af2ce`** (where `10-Projects/cartographer/_cartographer-Hub.md` exists without a roster line), plus **two simulated uncommitted Dell files** (`10-Projects/starnet/station-status.md` and `30-LLM-Wiki/log.md`):

1. **Run 1 (Live Sync → Guard → Push):** Executes `bash tools/hive-roster/run.sh` live, proving a real commit lands on the bare remote touching **only** `00-Director/Project-Roster.md` while both dirty Dell files stay uncommitted and SHA-256 byte-identical.
2. **Run 2 (Idempotency):** Executes `run.sh` a second time, proving exit `0`, `nothing to append`, and zero new commits.
3. **Run 3 (Push-Rejection Rollback):** Seeds a second unrostered hub (`omega-probe`) and installs a rejecting `pre-receive` hook on the bare remote, proving `run.sh` exits non-zero and rolls `HEAD` and `Project-Roster.md` cleanly back to `BASE`.

## Exact artifacts in `demo/` to inspect
- `demo/showme.png` (rendered by Factory Showroom from `before.txt`, `after.txt`, `showme.json`)
- `demo/before.txt` and `demo/after.txt` (real live Before → After state with SHAs)
- `demo/run1.log`, `demo/run2.log`, `demo/rollback.log`, `demo/roster.log` (real stdout/stderr logs)
