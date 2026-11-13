#!/usr/bin/env bash
# ==============================================================================
# Phase 1: Host Bootstrap & Environment Hardening
# File: 01_bootstrap_factory.sh
# ==============================================================================
set -euo pipefail

WORKSPACE_ROOT="/home/themachinist/factory_runtime"
WORKTREE_DIR="${WORKSPACE_ROOT}/worktrees"

cd "${WORKSPACE_ROOT}"

echo "=== [1/4] Environment Pre-Flight & Hardening Checks ==="
command -v git >/dev/null 2>&1 || { echo "Fatal: git is required." >&2; exit 1; }
command -v docker >/dev/null 2>&1 || { echo "Fatal: docker is required." >&2; exit 1; }

GIT_VERSION=$(git --version | awk '{print $3}')
REQUIRED_GIT="2.30.0"
if [[ "$(printf '%s\n' "${REQUIRED_GIT}" "${GIT_VERSION}" | sort -V | head -n1)" != "${REQUIRED_GIT}" ]]; then
  echo "Warning: Git version ${GIT_VERSION} detected. Version >= 2.30 recommended for worktrees."
else
  echo "Verified git ${GIT_VERSION} (>= ${REQUIRED_GIT}) and docker $(docker --version | awk '{print $3}' | tr -d ',')."
fi

echo "=== [2/4] Directory Scaffolding & State Machine Setup ==="
# If locked_evals already exists from a prior bootstrap, temporarily allow seeding
if [ -d "${WORKSPACE_ROOT}/factory/locked_evals" ]; then
  chmod u+w "${WORKSPACE_ROOT}/factory/locked_evals" 2>/dev/null || true
fi

mkdir -p "${WORKTREE_DIR}"
mkdir -p "${WORKSPACE_ROOT}"/factory/{01_routing,02_spec,03_build,04_proof,05_review,06_ship}
mkdir -p "${WORKSPACE_ROOT}"/factory/{locked_evals,skills,archetypes,incidents}
mkdir -p "${WORKSPACE_ROOT}"/memory/runs
mkdir -p "${WORKSPACE_ROOT}"/specs/tickets
mkdir -p "${WORKSPACE_ROOT}"/.claude/{skills,scripts}
mkdir -p "${WORKSPACE_ROOT}"/src/{api,services,repositories,ui}

# Keep empty source directories tracked in git
for d in src/api src/services src/repositories src/ui factory/incidents memory/runs; do
  [ -f "${WORKSPACE_ROOT}/${d}/.gitkeep" ] || touch "${WORKSPACE_ROOT}/${d}/.gitkeep"
done

# Seed default stage context markers if missing
for stage in 01_routing 02_spec 03_build 04_proof 05_review 06_ship; do
  [ -f "${WORKSPACE_ROOT}/factory/${stage}/context.md" ] || touch "${WORKSPACE_ROOT}/factory/${stage}/context.md"
done

# Seed initial immutable baseline test oracle if missing
ORACLE_FILE="${WORKSPACE_ROOT}/factory/locked_evals/00_smoke_oracle.sh"
if [ ! -f "${ORACLE_FILE}" ]; then
  cat << 'ORACLE_EOF' > "${ORACLE_FILE}"
#!/usr/bin/env bash
# Immutable Baseline Oracle — Mounted Read-Only (:ro) inside Worker Containers
set -euo pipefail

echo "[ORACLE] Verifying workspace structure and Service-Layer boundaries..."

# 1. Workspace must exist
[ -d "/workspace" ] || [ -d "$(pwd)/src" ] || { echo "[ORACLE FAIL] Workspace missing." >&2; exit 1; }

# 2. Enforce Service-Layer Rule: src/ui must never import directly from src/repositories
UI_DIR="src/ui"
if [ -d "${UI_DIR}" ]; then
  if grep -R -n -E "from ['\"].*repositories|require\(['\"].*repositories" "${UI_DIR}" 2>/dev/null; then
    echo "[ORACLE FAIL] Service-Layer violation: src/ui imports src/repositories directly." >&2
    exit 1
  fi
fi

echo "[ORACLE PASS] Baseline structural and boundary assertions green."
ORACLE_EOF
fi

echo "=== [3/4] Generating Worker Launcher (Docker + Git Worktree) ==="
cat << 'LAUNCHER_EOF' > "${WORKSPACE_ROOT}/spawn_worker.sh"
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
LAUNCHER_EOF

chmod +x "${WORKSPACE_ROOT}/spawn_worker.sh"

echo "=== [4/4] Finalizing Host Guardrails ==="
# Lock oracle files (444) and directory (555) against tampering on the host as well
chmod 444 "${WORKSPACE_ROOT}"/factory/locked_evals/*
chmod 555 "${WORKSPACE_ROOT}/factory/locked_evals"

echo "Factory infrastructure bootstrapped successfully."
echo "Launch workers via: ./spawn_worker.sh <ticket-id>"
