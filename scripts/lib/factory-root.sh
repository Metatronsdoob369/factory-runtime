# shellcheck shell=bash
# Pin execution to the WSL factory tree. Source from every factory bash entrypoint.
# Abort on the empty Mac checkout — it cannot be a valid runtime.

CANONICAL_FACTORY_ROOT="/home/themachinist/factory_runtime"
FORBIDDEN_MAC_ROOT="/Users/joewales/Factory_runtime"

assert_factory_root() {
  local cwd
  cwd="$(pwd -P 2>/dev/null || pwd)"
  FACTORY_ROOT="${FACTORY_ROOT:-${CANONICAL_FACTORY_ROOT}}"

  if [[ "${FACTORY_ROOT}" == "${FORBIDDEN_MAC_ROOT}"* || "${cwd}" == "${FORBIDDEN_MAC_ROOT}"* ]]; then
    echo "Fatal: refusing to run on Mac path ${FORBIDDEN_MAC_ROOT} (empty / not the factory runtime)." >&2
    exit 1
  fi

  if [[ "${FACTORY_ROOT}" != "${CANONICAL_FACTORY_ROOT}" ]]; then
    echo "Fatal: FACTORY_ROOT pin is ${CANONICAL_FACTORY_ROOT}, got '${FACTORY_ROOT}'." >&2
    exit 1
  fi

  if [[ ! -d "${FACTORY_ROOT}" ]]; then
    echo "Fatal: FACTORY_ROOT ${FACTORY_ROOT} does not exist." >&2
    exit 1
  fi

  if [[ ! -f "${FACTORY_ROOT}/CLAUDE.md" || ! -f "${FACTORY_ROOT}/spawn_worker.sh" ]]; then
    echo "Fatal: ${FACTORY_ROOT} is empty or not a factory tree (missing CLAUDE.md / spawn_worker.sh)." >&2
    exit 1
  fi

  cd "${FACTORY_ROOT}"
}
