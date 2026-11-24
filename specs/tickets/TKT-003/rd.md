---
ticket_id: TKT-003
track: software
risk_tier: high
status: specified
in_scope:
  - tools/hive-roster/run.sh
  - tools/hive-roster/guard.ts
  - tools/hive-roster/hive-roster.service
  - tools/hive-roster/hive-roster.timer
  - tests/unit/hive-roster-guard.test.ts
non_goals:
  - tools/hive-roster/remediate.ts
  - tests/unit/hive-roster.test.ts
  - specs/tickets
  - factory/locked_evals
  - CLAUDE.md
  - REVIEW.md
  - .claude/scripts
  - factory/01_routing
  - factory/06_ship
objective: Run TKT-002's roster remediation on the Dell unattended — lock, sync, throwaway clone, boundary and lint gates, copy back only the roster, commit it, and push it to hive-memory with the runner's own deploy key.
---

# Requirements Document (RD) — TKT-003: Dell Hive Roster Runner

## 1. Objective
TKT-002 builds `tools/hive-roster/remediate.ts`: given a Hive tree, it appends the missing roster lines and does nothing else (no git). This ticket builds the runner that uses it on the Dell every morning: `bash tools/hive-roster/run.sh`. It is the only process allowed to land a roster change in the Dell's `~/Hive`, and it lands nothing else.

Governing contract: Hive `20-Session-Log/2026-11-15-state-of-the-union-bench-agent.md`, memo Section 5 as amended 2026-11-15 05:55 CT.

Push credential (Joe, 2026-11-15 ~08:10 CT): a write deploy key scoped to `hive-memory`, used only by this runner. The Dell's `gh` login has full `repo` scope on every repo; `lint.sh` and other repos use it, and this runner must not. Narrowing that login is separate work.

Depends on TKT-002 being shipped on `main` (the runner calls `remediate.ts`).

## 2. Architectural Boundaries & Non-Goals
* **Allowed Paths:**
  - `tools/hive-roster/run.sh` — the runner. Shell, not TypeScript, because it must hold the same `flock` as `lint.sh` (`exec 9>…; flock -n 9`) for its whole lifetime.
  - `tools/hive-roster/guard.ts` — the boundary gate (§4).
  - `tools/hive-roster/hive-roster.service`, `tools/hive-roster/hive-roster.timer` — systemd user units (§5).
  - `tests/unit/hive-roster-guard.test.ts`
* **Explicit Non-Goals (DO NOT TOUCH):**
  - `tools/hive-roster/remediate.ts` and `tests/unit/hive-roster.test.ts` (TKT-002).
  - `specs/tickets/*`, including this ticket's `run_evals.sh`; `factory/locked_evals/*`; `factory/01_routing/` through `factory/06_ship/`; root `CLAUDE.md`; `REVIEW.md`; `.claude/scripts/*`.
  - `~/starnet-tools/hive-loop/lint.sh`, the `hive-lint` timer, SCRIBE's routine, Hive's `Memory-Protocol.md`.
  - Installing the units, or changing `~/.ssh`, `~/.gitconfig`, or `~/Hive`'s git config (remotes, credential helpers). Installing is an operator step after ship (§7).
  - No force push, no ref other than `main`, no `git stash`, no `git reset --hard`, no `git checkout -- .`, no `git clean`.

## 3. Detailed Technical Requirements
**Configuration** — environment variables, defaults in brackets. The eval overrides every one of them.
- `HIVE_DIR` [`$HOME/Hive`]
- `HIVE_LOCK` [`$HOME/starnet-tools/hive-loop/.lock`] — the lock `lint.sh` takes.
- `HIVE_REMOTE_URL` [`git@github.com:Metatronsdoob369/hive-memory.git`]
- `HIVE_DEPLOY_KEY` [`$HOME/.ssh/hive_roster_deploy_ed25519`]
- `REMEDIATE` [`bun <factory root>/tools/hive-roster/remediate.ts`], where the factory root is two directories above `run.sh`. Split on spaces; the clone path is appended as the last argument.
- `HIVE_ROSTER_LOG` [`$HOME/starnet-tools/hive-loop/roster.log`]

**Exit codes.** 0 = pushed, nothing to append, or lock busy. 1 = refused or failed; nothing landed (§3.12). 2 = configuration error, detected before any git command runs.

1. **Lock.** `exec 9>"$HIVE_LOCK"; flock -n 9`, held until exit. Busy → log `lock busy`, exit 0, touch nothing.
2. **Credential.** If `HIVE_REMOTE_URL` is SSH (`<user>@<host>:<path>` or `ssh://…`), `HIVE_DEPLOY_KEY` must be a readable file, else exit 2. Every git command that talks to the remote runs with `GIT_SSH_COMMAND="ssh -i <key> -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes -o StrictHostKeyChecking=yes"` and `-c credential.helper=`, and names `HIVE_REMOTE_URL` explicitly — never the remote name `origin`, never `git pull`, never `git push` without the URL. That is what keeps the `gh` token out: `~/Hive`'s `origin` is HTTPS with `gh auth git-credential` as its helper.
3. **Preconditions in `HIVE_DIR`.** The current branch is `main`, and `00-Director/Project-Roster.md` has no staged or unstaged change. Otherwise exit 1. Other uncommitted files are normal — `10-Projects/starnet/station-status.md` (starnet-sync), `30-LLM-Wiki/log.md` and `scribe-report.md` (SCRIBE) — and must stay byte-identical and uncommitted.
4. **Sync** (the runner's `git pull --ff-only`): `git fetch <url> +refs/heads/main:refs/remotes/origin/main`, then `git merge --ff-only refs/remotes/origin/main`. If either fails, exit 1. After it, `HEAD` must equal `refs/remotes/origin/main`. If `main` holds commits GitHub lacks (say, a lint commit whose push failed), exit 1: the runner pushes only its own commit.
5. **Throwaway clone.** `git clone` `HIVE_DIR` into a temp directory, deleted on every exit path, at `HEAD` — call that commit BASE. Disable the clone's push URL. Record the lint findings before remediation, extracted exactly as TKT-002 `run_evals.sh` `findings()` does (links, wiki and hubs sections of `hive-lint.py --check`).
6. **Remediate:** `REMEDIATE <clone>`. Non-zero → exit 1.
7. **Lint gate**, on the clone: no "has a hub but no line in Project-Roster.md" finding remains, and no links/wiki/hubs finding is present that was not there before. Else exit 1. This applies to a no-op too: if remediation changed nothing and an unrostered hub remains, that is a failure, not "nothing to append". If the clone is clean, still at BASE, and the gate passes → log `nothing to append`, exit 0.
8. **Boundary gate:** `bun <factory root>/tools/hive-roster/guard.ts <clone> <BASE>` exits 0 (§4). Else exit 1.
9. **Copy back** only `00-Director/Project-Roster.md`, clone → `HIVE_DIR`. Just before, re-check that `HIVE_DIR`'s `HEAD` is BASE and its roster is byte-identical to BASE's.
10. **Commit** only that path: `git commit -m "roster: append <names> (TKT-003 runner)" -- 00-Director/Project-Roster.md`. Then `git rev-list BASE..HEAD` must be exactly that one commit and `git diff --name-only BASE HEAD` exactly the roster; else roll back and exit 1.
11. **Push:** `git push <url> HEAD:refs/heads/main` — no force. On success `git update-ref refs/remotes/origin/main HEAD`, log `pushed <short-sha>: <names>`, exit 0.
12. **Rollback.** If anything fails once the copy-back has started (copy, commit, the commit check, push, or the script is interrupted — trap `EXIT`, `INT`, `TERM`): `git reset --soft BASE`, then `git restore --source=BASE --staged --worktree -- 00-Director/Project-Roster.md`. End state: `HEAD` = BASE, the roster equals BASE's, every other file untouched — so the next morning's sync fast-forwards cleanly. Exit 1.
13. **Logging.** One timestamped line per run to `HIVE_ROSTER_LOG`, plus the reason on stderr when exiting non-zero. Never print the key or its path's contents.

## 4. Boundary Gate (`tools/hive-roster/guard.ts`)
`bun tools/hive-roster/guard.ts <hive-dir> <base-ref>`. Exit 0 accept; 1 reject, reason on stderr; 2 usage error. Read-only; git plus Bun/Node built-ins only. It is the production form of TKT-002 `run_evals.sh`'s `guard()`:
- `HEAD` equals `<base-ref>` — no commits.
- The paths that differ from `<base-ref>` — tracked changes, staged or not, plus untracked files (`--exclude-standard`) — are exactly `00-Director/Project-Roster.md`.
- The roster's lines at `<base-ref>` are an unchanged prefix of the new roster, and at least one non-blank line was added.
- Every added non-blank line matches ``^- \*\*([A-Za-z0-9][A-Za-z0-9._-]*)\*\* — (\S.{0,299}) Hub: `10-Projects/\1/`\.$``; `10-Projects/<name>/_<name>-Hub.md` exists; `<name>`, case-insensitive, appears neither in the roster text at `<base-ref>` nor twice among the added lines.

## 5. Units
- `hive-roster.service`: `Type=oneshot`, `ExecStart=/bin/bash %h/factory_runtime/tools/hive-roster/run.sh`.
- `hive-roster.timer`: `OnCalendar=*-*-* 07:15`, `Persistent=true`, `[Install] WantedBy=timers.target`. 07:15 is after `hive-lint.timer` (07:00, same lock) and before SCRIBE (07:30), all in the Dell's local zone (Pacific). If both timers fire together after a reboot, the lock decides; whichever loses exits 0.

## 6. Unit Tests (`tests/unit/hive-roster-guard.test.ts`)
Throwaway git repos in a temp directory. Accept: one valid appended line; two. Reject: no change; hub edit; an existing roster line changed; a line for a project with no hub; a free-form line; the same line twice; a project already on the roster under different case; a new untracked file; a commit on top of base; a staged change to another file. Usage errors exit 2.

## 7. After Ship (operator, not the worker)
1. Install: `cp tools/hive-roster/hive-roster.{service,timer} ~/.config/systemd/user/ && systemctl --user daemon-reload && systemctl --user enable --now hive-roster.timer`.
2. The deploy key is already in place (2026-11-15): `~/.ssh/hive_roster_deploy_ed25519`, fingerprint `SHA256:ht1iJ4iMCy59JAOVQTS2lMTb45AbV0krr1+/syQdTsw`; GitHub deploy key 169961908 "hive-roster runner (Dell t5820-wsl, TKT-003)", read-write, `hive-memory` only. GitHub's host keys are pinned in `~/.ssh/known_hosts` from `gh api meta`. Revoke with `gh repo deploy-key delete 169961908 -R Metatronsdoob369/hive-memory`.
3. Refresh the factory's GitHub backup from the iMac (bench-agent memo, run order step 1).

## 8. Show-Me Proof Plan (Agreed Before Build)
- **Format:** Before → After card (`demo/before.txt` + `demo/after.txt` rendered to `demo/showme.png` in Factory Showroom `http://127.0.0.1:8795` + Telegram DM).
- **What `live_demo.sh` proves live:** Against a hermetic local bare "GitHub" remote + sandboxed copy of `~/Hive` (with 2 simulated uncommitted Dell files and `cartographer` missing from `Project-Roster.md`), run `bash tools/hive-roster/run.sh` live and show: (1) `before.txt` = starting HEAD, missing hub, and 2 dirty Dell files; (2) `after.txt` = real commit pushed to the sandboxed remote touching ONLY `00-Director/Project-Roster.md`, the 2 dirty Dell files still byte-identical & uncommitted, a 2nd idempotent no-op run, AND a live push-rejection rollback confirming `HEAD` and roster restored cleanly to `BASE`.
- **Approval Gate:** `risk_tier: high` — pauses at `AWAITING_HUMAN_APPROVAL` for operator review before merging to `main`.
