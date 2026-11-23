#!/usr/bin/env bash
set -euo pipefail

FACTORY_ROOT="${FACTORY_ROOT:-/home/themachinist/factory_runtime}"
# shellcheck source=scripts/lib/factory-root.sh
source "${FACTORY_ROOT}/scripts/lib/factory-root.sh"
assert_factory_root

WORKTREE_DIR="${FACTORY_ROOT}/worktrees"
STALL_TIMEOUT_SEC="${STALL_TIMEOUT_SEC:-1200}"

DETACH_MODE=false
if [[ "${1:-}" == "--detach" || "${1:-}" == "-d" ]]; then
  DETACH_MODE=true
  shift
fi

TICKET_ID="${1:?Error: Ticket ID required as first argument (e.g., TKT-001)}"
shift || true

if [[ ! "${TICKET_ID}" =~ ^[A-Za-z0-9._-]+$ ]]; then
  echo "Fatal: Invalid TICKET_ID '${TICKET_ID}'. Use alphanumeric, '.', '_', or '-'." >&2
  exit 1
fi

if [ "$#" -lt 1 ]; then
  echo "Fatal: worker command required. Detached/idle spawn without argv is a hard error." >&2
  echo "Usage: ./spawn_worker.sh [--detach] <TICKET_ID> <worker-command> [args...]" >&2
  exit 1
fi

if [[ "${1:-}" == "tail" && "${2:-}" == "-f" && "${3:-}" == "/dev/null" ]]; then
  echo "Fatal: idle tail-of-dev-null command refused." >&2
  exit 1
fi
if [[ $# -eq 1 && ( "$1" == "bash" || "$1" == "sh" || "$1" == "/bin/bash" || "$1" == "/bin/sh" ) ]]; then
  echo "Fatal: bare ${1} refused — pass the real worker command." >&2
  exit 1
fi

echo "--- Preflight ${TICKET_ID} ---"
bun "${FACTORY_ROOT}/scripts/preflight-ticket.ts" "${TICKET_ID}"

BRANCH_NAME="feat/${TICKET_ID}"
TARGET_DIR="${WORKTREE_DIR}/${TICKET_ID}"
WORKER_IMAGE="${FACTORY_WORKER_IMAGE:-node:24-slim}"
WORKER_ENTRY="${FACTORY_ROOT}/scripts/worker-entry.sh"

if [[ ! -x "${WORKER_ENTRY}" ]]; then
  echo "Fatal: missing executable ${WORKER_ENTRY}." >&2
  exit 1
fi

MAX_CPUS="${FACTORY_MAX_CPUS:-4.0}"
MAX_MEMORY="${FACTORY_MAX_MEMORY:-8g}"

echo "--- Initializing Isolated Environment for ${TICKET_ID} ---"

git worktree prune

BASE_REF="HEAD"
if git rev-parse --verify origin/main >/dev/null 2>&1; then
  BASE_REF="origin/main"
elif git rev-parse --verify main >/dev/null 2>&1; then
  BASE_REF="main"
fi

if [ -d "${TARGET_DIR}" ]; then
  echo "Fatal: Worktree directory ${TARGET_DIR} already exists." >&2
  echo "Recycle only via ./recycle_ticket.sh ${TICKET_ID} (ALERT or --force-quarantine; never merge)." >&2
  exit 1
fi

if git show-ref --verify --quiet "refs/heads/${BRANCH_NAME}"; then
  echo "Provisioning Git worktree at: ${TARGET_DIR} (attaching existing branch ${BRANCH_NAME})"
  git worktree add "${TARGET_DIR}" "${BRANCH_NAME}"
else
  echo "Provisioning Git worktree at: ${TARGET_DIR} (branch ${BRANCH_NAME} from ${BASE_REF})"
  git worktree add -b "${BRANCH_NAME}" "${TARGET_DIR}" "${BASE_REF}"
fi

echo "Spawning constrained worker container (agent-worker-${TICKET_ID})..."

DOCKER_COMMON_ARGS=(
  --name "agent-worker-${TICKET_ID}"
  --cpus="${MAX_CPUS}"
  --memory="${MAX_MEMORY}"
  --memory-swap="${MAX_MEMORY}"
  --security-opt="no-new-privileges:true"
  -e "STALL_TIMEOUT_SEC=${STALL_TIMEOUT_SEC}"
  -e "CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1"
  -v "${TARGET_DIR}:/workspace:rw"
  -v "${FACTORY_ROOT}/factory/locked_evals:/workspace/locked_evals:ro"
  -v "${FACTORY_ROOT}/factory/skills:/workspace/skills:ro"
  -v "${FACTORY_ROOT}/factory/archetypes:/workspace/archetypes:ro"
  -v "${WORKER_ENTRY}:/usr/local/bin/factory-worker-entry.sh:ro"
  -w /workspace
)

if [ "${DETACH_MODE}" = true ]; then
  docker run -d --rm "${DOCKER_COMMON_ARGS[@]}" "${WORKER_IMAGE}" \
    /usr/local/bin/factory-worker-entry.sh "$@"
else
  docker run --rm "${DOCKER_COMMON_ARGS[@]}" "${WORKER_IMAGE}" \
    /usr/local/bin/factory-worker-entry.sh "$@"
fi
