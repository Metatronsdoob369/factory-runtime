#!/usr/bin/env bash
# Sole recycle path for a leftover worktree. Never merges. Never clears ALERT.
# Requires ALERT_<ID>.md or --force-quarantine (Router flag).
set -euo pipefail

FACTORY_ROOT="${FACTORY_ROOT:-/home/themachinist/factory_runtime}"
# shellcheck source=scripts/lib/factory-root.sh
source "${FACTORY_ROOT}/scripts/lib/factory-root.sh"
assert_factory_root

FORCE_QUARANTINE=false
TICKET_ID=""
for arg in "$@"; do
  if [[ "${arg}" == "--force-quarantine" ]]; then
    FORCE_QUARANTINE=true
  elif [[ -z "${TICKET_ID}" ]]; then
    TICKET_ID="${arg}"
  else
    echo "Fatal: unexpected argument '${arg}'." >&2
    exit 1
  fi
done

if [[ -z "${TICKET_ID}" ]]; then
  echo "Fatal: usage: ./recycle_ticket.sh <TICKET_ID> [--force-quarantine]" >&2
  exit 1
fi
if [[ ! "${TICKET_ID}" =~ ^[A-Za-z0-9._-]+$ ]]; then
  echo "Fatal: Invalid TICKET_ID '${TICKET_ID}'." >&2
  exit 1
fi

ROUTING_DIR="${FACTORY_ROOT}/factory/01_routing"
ALERT_FILE="${ROUTING_DIR}/ALERT_${TICKET_ID}.md"
WORKTREE="${FACTORY_ROOT}/worktrees/${TICKET_ID}"
QUARANTINE_ROOT="${FACTORY_ROOT}/factory/incidents/quarantine"

if [[ ! -f "${ALERT_FILE}" && "${FORCE_QUARANTINE}" != true ]]; then
  echo "Fatal: recycle of ${TICKET_ID} requires ${ALERT_FILE} or --force-quarantine." >&2
  exit 1
fi

if [[ ! -d "${WORKTREE}" ]]; then
  echo "Fatal: no worktree at ${WORKTREE}." >&2
  git worktree prune
  exit 1
fi

# Refuse any merge-shaped flags — this script never integrates.
for arg in "$@"; do
  if [[ "${arg}" == "--merge" || "${arg}" == "--ff" || "${arg}" == "--no-ff" ]]; then
    echo "Fatal: recycle_ticket.sh never merges." >&2
    exit 1
  fi
done

mkdir -p "${QUARANTINE_ROOT}"
stamp="$(date +%Y%m%d)"
DEST="${QUARANTINE_ROOT}/${TICKET_ID}_${stamp}"
if [[ -e "${DEST}" ]]; then
  DEST="${QUARANTINE_ROOT}/${TICKET_ID}_$(date +%Y%m%d_%H%M%S)"
fi
mkdir -p "${DEST}"

echo "--- Recycling ${TICKET_ID} → ${DEST} (no merge, ALERT preserved) ---"
rsync -a --exclude node_modules --exclude locked_evals --exclude skills --exclude archetypes --exclude .git \
  "${WORKTREE}/" "${DEST}/"

if git worktree list --porcelain | grep -q "^worktree ${WORKTREE}$"; then
  git worktree remove --force "${WORKTREE}" || true
fi
if [[ -d "${WORKTREE}" ]]; then
  chmod -R u+w "${WORKTREE}" 2>/dev/null || true
  rm -rf "${WORKTREE}" 2>/dev/null || true
fi
if [[ -d "${WORKTREE}" ]]; then
  sudo -n rm -rf "${WORKTREE}" || {
    echo "Fatal: could not remove leftover worktree ${WORKTREE}." >&2
    exit 1
  }
fi
git worktree prune

if [[ -f "${ALERT_FILE}" ]]; then
  echo "ALERT preserved at ${ALERT_FILE} (Router receipt required before spawn)."
fi
echo "Recycle complete: ${DEST}"
