#!/usr/bin/env bash
set -euo pipefail

FACTORY_ROOT="/home/themachinist/factory_runtime"
WORKTREE_DIR="${FACTORY_ROOT}/worktrees"

DETACH_MODE=false
if [[ "${1:-}" == "--detach" || "${1:-}" == "-d" ]]; then
  DETACH_MODE=true
  shift
fi

TICKET_ID="${1:?Error: Ticket ID required as first argument (e.g., ticket-101)}"
shift || true

# Validate ticket ID format to prevent path traversal or malformed container names
if [[ ! "${TICKET_ID}" =~ ^[A-Za-z0-9._-]+$ ]]; then
  echo "Fatal: Invalid TICKET_ID '${TICKET_ID}'. Use alphanumeric, '.', '_', or '-'." >&2
  exit 1
fi

BRANCH_NAME="feat/${TICKET_ID}"
TARGET_DIR="${WORKTREE_DIR}/${TICKET_ID}"
WORKER_IMAGE="${FACTORY_WORKER_IMAGE:-node:20-slim}"

# Execution Constraints (Native Linux cgroup limits)
MAX_CPUS="${FACTORY_MAX_CPUS:-4.0}"
MAX_MEMORY="${FACTORY_MAX_MEMORY:-8g}"

cd "${FACTORY_ROOT}"

echo "--- Initializing Isolated Environment for ${TICKET_ID} ---"

# 1. Clean stale worktrees
git worktree prune

# 2. Determine base commit/branch
BASE_REF="HEAD"
if git rev-parse --verify origin/main >/dev/null 2>&1; then
  BASE_REF="origin/main"
elif git rev-parse --verify main >/dev/null 2>&1; then
  BASE_REF="main"
fi

# 3. Create fresh worktree (or reuse only if explicitly clean/absent)
if [ -d "${TARGET_DIR}" ]; then
  echo "Fatal: Worktree directory ${TARGET_DIR} already exists." >&2
  exit 1
fi

if git show-ref --verify --quiet "refs/heads/${BRANCH_NAME}"; then
  echo "Provisioning Git worktree at: ${TARGET_DIR} (attaching existing branch ${BRANCH_NAME})"
  git worktree add "${TARGET_DIR}" "${BRANCH_NAME}"
else
  echo "Provisioning Git worktree at: ${TARGET_DIR} (branch ${BRANCH_NAME} from ${BASE_REF})"
  git worktree add -b "${BRANCH_NAME}" "${TARGET_DIR}" "${BASE_REF}"
fi

# 4. Launch Containerized Worker with Locked Evals & Skills Read-Only Mounts
echo "Spawning constrained worker container (agent-worker-${TICKET_ID})..."

DOCKER_COMMON_ARGS=(
  --name "agent-worker-${TICKET_ID}"
  --cpus="${MAX_CPUS}"
  --memory="${MAX_MEMORY}"
  --memory-swap="${MAX_MEMORY}"
  --security-opt="no-new-privileges:true"
  -v "${TARGET_DIR}:/workspace:rw"
  -v "${FACTORY_ROOT}/factory/locked_evals:/workspace/locked_evals:ro"
  -v "${FACTORY_ROOT}/factory/skills:/workspace/skills:ro"
  -v "${FACTORY_ROOT}/factory/archetypes:/workspace/archetypes:ro"
  -w /workspace
)

if [ "${DETACH_MODE}" = true ]; then
  if [ "$#" -gt 0 ]; then
    docker run -d --rm "${DOCKER_COMMON_ARGS[@]}" "${WORKER_IMAGE}" "$@"
  else
    docker run -d --rm "${DOCKER_COMMON_ARGS[@]}" "${WORKER_IMAGE}" \
      bash -c "echo 'Worker environment active in background. Tests locked read-only at /workspace/locked_evals.'; tail -f /dev/null"
  fi
elif [ "$#" -gt 0 ]; then
  docker run --rm "${DOCKER_COMMON_ARGS[@]}" "${WORKER_IMAGE}" "$@"
elif [ -t 0 ]; then
  docker run --rm -it "${DOCKER_COMMON_ARGS[@]}" "${WORKER_IMAGE}" \
    bash -c "echo 'Worker environment ready in /workspace. Tests locked read-only at /workspace/locked_evals.' && exec bash"
else
  docker run --rm -i "${DOCKER_COMMON_ARGS[@]}" "${WORKER_IMAGE}" \
    bash -c "echo 'Worker environment ready in /workspace. Tests locked read-only at /workspace/locked_evals.' && exec bash"
fi
