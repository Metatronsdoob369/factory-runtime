#!/usr/bin/env bash
# TKT-003: Dell Hive Roster Runner
# Runs TKT-002 remediation unattended with lock, sync, gates, copy-back, commit, push.
# Only process allowed to land roster changes in ~/Hive.

set -euo pipefail

# Configuration (overridable by eval)
HIVE_DIR="${HIVE_DIR:-$HOME/Hive}"
HIVE_LOCK="${HIVE_LOCK:-$HOME/starnet-tools/hive-loop/.lock}"
HIVE_REMOTE_URL="${HIVE_REMOTE_URL:-git@github.com:Metatronsdoob369/hive-memory.git}"
HIVE_DEPLOY_KEY="${HIVE_DEPLOY_KEY:-$HOME/.ssh/hive_roster_deploy_ed25519}"
HIVE_ROSTER_LOG="${HIVE_ROSTER_LOG:-$HOME/starnet-tools/hive-loop/roster.log}"

# REMEDIATE splits on spaces; clone path appended as last arg
# Default assumes run.sh is at <factory>/tools/hive-roster/run.sh
_FACTORY_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
REMEDIATE="${REMEDIATE:-bun ${_FACTORY_ROOT}/tools/hive-roster/remediate.ts}"

ROSTER="00-Director/Project-Roster.md"
LOG_TS="$(date -u +'%Y-%m-%dT%H:%M:%SZ')"

log() {
  printf '[%s] %s\n' "${LOG_TS}" "$*" | tee -a "${HIVE_ROSTER_LOG}" 2>/dev/null || true
}

err() {
  printf '[%s] ERROR: %s\n' "${LOG_TS}" "$*" >&2
  log "ERROR: $*"
}

# Cleanup trap for rollback and temp dirs
CLEANUP_DIR=""
ROLLBACK_NEEDED=0
BASE_REF=""

cleanup() {
  local exit_code=$?
  if [[ ${ROLLBACK_NEEDED} -eq 1 && -n "${CLEANUP_DIR}" && -d "${HIVE_DIR}" ]]; then
    # Rollback: reset to BASE and restore roster
    git -C "${HIVE_DIR}" reset --soft "${BASE_REF}" 2>/dev/null || true
    git -C "${HIVE_DIR}" restore --source="${BASE_REF}" --staged --worktree -- "${ROSTER}" 2>/dev/null || true
    err "rolled back to ${BASE_REF:0:8}"
  fi
  if [[ -n "${CLEANUP_DIR}" && -d "${CLEANUP_DIR}" ]]; then
    rm -rf "${CLEANUP_DIR}" 2>/dev/null || true
  fi
  exit "${exit_code}"
}

trap cleanup EXIT INT TERM

# 1. Lock (held until exit)
exec 9>"${HIVE_LOCK}" || { err "cannot open lock file"; exit 2; }
flock -n 9 || { log "lock busy"; exit 0; }

# 2. Credential check for SSH remote
if [[ "${HIVE_REMOTE_URL}" =~ ^(ssh://|[^@]+@) ]]; then
  if [[ ! -f "${HIVE_DEPLOY_KEY}" || ! -r "${HIVE_DEPLOY_KEY}" ]]; then
    err "HIVE_DEPLOY_KEY not readable: ${HIVE_DEPLOY_KEY}"
    exit 2
  fi
fi

# 3. Preconditions in HIVE_DIR
if [[ ! -d "${HIVE_DIR}" ]]; then
  err "HIVE_DIR does not exist: ${HIVE_DIR}"
  exit 2
fi

cd "${HIVE_DIR}"

CURRENT_BRANCH="$(git symbolic-ref --short HEAD 2>/dev/null || echo "")"
if [[ "${CURRENT_BRANCH}" != "main" ]]; then
  err "not on main (branch: ${CURRENT_BRANCH})"
  exit 1
fi

if ! git diff --quiet "${ROSTER}" 2>/dev/null || ! git diff --cached --quiet "${ROSTER}" 2>/dev/null; then
  err "roster has staged or unstaged changes"
  exit 1
fi

# 4. Sync: fetch + ff-only merge (never use origin)
GIT_SSH_CMD=""
if [[ "${HIVE_REMOTE_URL}" =~ ^(ssh://|[^@]+@) ]]; then
  GIT_SSH_CMD="ssh -i ${HIVE_DEPLOY_KEY} -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes -o StrictHostKeyChecking=yes"
fi

FETCH_CMD=(git)
if [[ -n "${GIT_SSH_CMD}" ]]; then
  FETCH_CMD=(git -c "credential.helper=")
fi

if ! env GIT_SSH_COMMAND="${GIT_SSH_CMD}" "${FETCH_CMD[@]}" fetch "${HIVE_REMOTE_URL}" "+refs/heads/main:refs/remotes/origin/main" 2>&1; then
  err "fetch failed"
  exit 1
fi

if ! git merge --ff-only refs/remotes/origin/main 2>&1; then
  err "merge --ff-only failed (not fast-forward)"
  exit 1
fi

HEAD_NOW="$(git rev-parse HEAD)"
REMOTE_NOW="$(git rev-parse refs/remotes/origin/main)"
if [[ "${HEAD_NOW}" != "${REMOTE_NOW}" ]]; then
  err "HEAD does not equal origin/main after sync"
  exit 1
fi

BASE_REF="${HEAD_NOW}"

# 5. Throwaway clone at BASE
CLEANUP_DIR="$(mktemp -d)"
git clone -q "${HIVE_DIR}" "${CLEANUP_DIR}/clone"
CLONE_DIR="${CLEANUP_DIR}/clone"
echo "[RUNNER] clone has cartographer hub: $(ls "${CLONE_DIR}/10-Projects/cartographer/" 2>/dev/null | head -1 || echo 'MISSING')" >&2
echo "[RUNNER] clone roster has cartographer ref: $(grep -i cartographer "${CLONE_DIR}/00-Director/Project-Roster.md" || echo 'NO REF')" >&2

# Disable push URL on clone
git -C "${CLONE_DIR}" remote set-url --push origin ""

# Record lint findings before remediation (same extraction as TKT-002 run_evals.sh)
BEFORE_FINDINGS=""
if [[ -f "${CLONE_DIR}/00-Director/scripts/hive-lint.py" ]]; then
  BEFORE_FINDINGS="$({ HIVE="${CLONE_DIR}" python3 "${CLONE_DIR}/00-Director/scripts/hive-lint.py" --check || true; } | python3 -c '
import sys
on = False
for line in sys.stdin:
    if line.startswith("## "):
        on = line.startswith(("## Dead links", "## Wiki schema", "## Hubs"))
    elif on and line.startswith("- ") and line.strip() != "- clean":
        print(line.rstrip())
' 2>/dev/null | sort -u || true)"
fi

# 6. Remediate
set +e
REM_ARGS=(${REMEDIATE})
REM_ARGS+=("${CLONE_DIR}")
echo "[RUNNER] REMEDIATE resolved to: ${REM_ARGS[0]} ${REM_ARGS[1]}" >&2
which "${REM_ARGS[0]}" 2>/dev/null || echo "[RUNNER] first arg not in PATH" >&2
"${REM_ARGS[@]}" >"${CLEANUP_DIR}/remediate.out" 2>&1
REM_RC=$?
set -e

if [[ ${REM_RC} -ne 0 ]]; then
  err "remediate failed (rc=${REM_RC})"
  cat "${CLEANUP_DIR}/remediate.out" >&2 || true
  exit 1
fi

# 7. Lint gate on clone
AFTER_FINDINGS=""
if [[ -f "${CLONE_DIR}/00-Director/scripts/hive-lint.py" ]]; then
  AFTER_FINDINGS="$({ HIVE="${CLONE_DIR}" python3 "${CLONE_DIR}/00-Director/scripts/hive-lint.py" --check || true; } | python3 -c '
import sys
on = False
for line in sys.stdin:
    if line.startswith("## "):
        on = line.startswith(("## Dead links", "## Wiki schema", "## Hubs"))
    elif on and line.startswith("- ") and line.strip() != "- clean":
        print(line.rstrip())
' 2>/dev/null | sort -u || true)"
fi

# Check: no new "has a hub but no line" findings, and no new links/wiki/hubs findings
MISSING_PATTERN="has a hub but no line in Project-Roster.md"
if echo "${AFTER_FINDINGS}" | grep -qF "${MISSING_PATTERN}"; then
  err "lint gate: unrostered hub remains after remediation"
  exit 1
fi

# Compare findings sets
NEW_FINDINGS="$(comm -13 <(echo "${BEFORE_FINDINGS}" | sort) <(echo "${AFTER_FINDINGS}" | sort) || true)"
if [[ -n "${NEW_FINDINGS}" ]]; then
  err "lint gate: new findings introduced: ${NEW_FINDINGS}"
  exit 1
fi

# If clone is clean (no change) and gate passed → nothing to append
CLONE_HEAD="$(git -C "${CLONE_DIR}" rev-parse HEAD)"
if [[ "${CLONE_HEAD}" == "${BASE_REF}" ]]; then
  # RD §3.7: if remediation changed nothing and an unrostered hub remains,
  # that is a failure, not "nothing to append". Verify directly (not via hive-lint.py).
  UNROSTERED=""
  if [[ -d "${CLONE_DIR}/10-Projects" ]]; then
    for hubdir in "${CLONE_DIR}/10-Projects"/*/; do
      [[ -d "${hubdir}" ]] || continue
      name="$(basename "${hubdir}")"
      # Skip dot and underscore prefixed
      [[ "${name}" =~ ^[._] ]] && continue
      # Check for hub file
      [[ -f "${hubdir}_${name}-Hub.md" ]] || continue
      # Check if referenced in roster (path or name match, case-insensitive)
      if ! grep -qiE "(10-Projects/${name}/|${name})" "${CLONE_DIR}/${ROSTER}" 2>/dev/null; then
        UNROSTERED="${UNROSTERED}${name} "
      fi
    done
  fi
  if [[ -n "${UNROSTERED}" ]]; then
    err "lint gate: unrostered hub(s) remain after remediation: ${UNROSTERED}"
    exit 1
  fi
  log "nothing to append"
  exit 0
fi

# 8. Boundary gate
GUARD_PATH="${_FACTORY_ROOT}/tools/hive-roster/guard.ts"
if ! bun "${GUARD_PATH}" "${CLONE_DIR}" "${BASE_REF}" >"${CLEANUP_DIR}/guard.out" 2>&1; then
  err "boundary gate rejected (see guard output)"
  cat "${CLEANUP_DIR}/guard.out" >&2 || true
  exit 1
fi

# 9. Re-check HIVE_DIR still at BASE and roster byte-identical
cd "${HIVE_DIR}"
if [[ "$(git rev-parse HEAD)" != "${BASE_REF}" ]]; then
  err "HIVE_DIR HEAD moved during clone operations"
  exit 1
fi

BASE_ROSTER_HASH="$(git -C "${CLONE_DIR}" hash-object "${ROSTER}")"
HIVE_ROSTER_HASH="$(git hash-object "${ROSTER}")"
if [[ "${BASE_ROSTER_HASH}" != "${HIVE_ROSTER_HASH}" ]]; then
  err "HIVE_DIR roster differs from BASE before copy-back"
  exit 1
fi

# 10. Copy back only the roster
cp "${CLONE_DIR}/${ROSTER}" "${HIVE_DIR}/${ROSTER}"

# 11. Commit only that path
NAMES="$(git diff --no-color --unified=0 "${BASE_REF}" -- "${ROSTER}" | sed -n 's/^+ \*\*\([A-Za-z0-9][A-Za-z0-9._-]*\)\*\*.*/\1/p' | tr '\n' ' ' | sed 's/ $//')"

git add -- "${ROSTER}"
git commit -m "roster: append ${NAMES}(TKT-003 runner)" -- "${ROSTER}" >"${CLEANUP_DIR}/commit.out" 2>&1 || {
  err "commit failed"
  cat "${CLEANUP_DIR}/commit.out" >&2 || true
  exit 1
}

# Verify commit shape
COMMIT_COUNT="$(git rev-list "${BASE_REF}..HEAD" | wc -l | tr -d ' ')"
if [[ "${COMMIT_COUNT}" != "1" ]]; then
  err "expected exactly 1 commit, got ${COMMIT_COUNT}"
  git reset --soft "${BASE_REF}"
  git restore --source="${BASE_REF}" --staged --worktree -- "${ROSTER}"
  exit 1
fi

DIFF_FILES="$(git diff --name-only "${BASE_REF}" HEAD)"
if [[ "${DIFF_FILES}" != "${ROSTER}" ]]; then
  err "commit touches more than roster: ${DIFF_FILES}"
  git reset --soft "${BASE_REF}"
  git restore --source="${BASE_REF}" --staged --worktree -- "${ROSTER}"
  exit 1
fi

# 12. Push with deploy key (explicit URL, never origin)
PUSH_CMD=(git)
if [[ -n "${GIT_SSH_CMD}" ]]; then
  PUSH_CMD=(git -c "credential.helper=")
fi

if ! env GIT_SSH_COMMAND="${GIT_SSH_CMD}" "${PUSH_CMD[@]}" push "${HIVE_REMOTE_URL}" "HEAD:refs/heads/main" 2>&1; then
  err "push failed"
  # Rollback triggered by trap
  ROLLBACK_NEEDED=1
  exit 1
fi

# Update origin/main ref to match
git update-ref refs/remotes/origin/main HEAD

SHORT_SHA="$(git rev-parse --short HEAD)"
log "pushed ${SHORT_SHA}: ${NAMES}"
exit 0
