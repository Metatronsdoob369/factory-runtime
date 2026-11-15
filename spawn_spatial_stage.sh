#!/usr/bin/env bash
# ==============================================================================
# Spatial / 3D / Blender 5.2 / UE 5.8 / CAD Stage Launcher
# File: spawn_spatial_stage.sh
# Bridges ICM stage directories with ~/.claude/skills/spatial-media-factory
# ==============================================================================
set -euo pipefail

FACTORY_ROOT="${FACTORY_ROOT:-/home/themachinist/factory_runtime}"
# shellcheck source=scripts/lib/factory-root.sh
source "${FACTORY_ROOT}/scripts/lib/factory-root.sh"
assert_factory_root

WORKTREE_DIR="${FACTORY_ROOT}/worktrees"
SPATIAL_SKILL_DIR="/home/themachinist/.claude/skills/spatial-media-factory"
GATE_PY="/home/themachinist/.venvs/flyover/bin/python"
GATE_SCRIPT="${SPATIAL_SKILL_DIR}/scripts/verify_artifact_gate.py"

TICKET_ID="${1:?Error: Ticket ID required (e.g., tkt-cardinal-pond)}"
ARCHETYPE="${2:-ue5-water-foliage-patch}"

if [[ ! "${TICKET_ID}" =~ ^[A-Za-z0-9._-]+$ ]]; then
  echo "Fatal: Invalid TICKET_ID '${TICKET_ID}'." >&2
  exit 1
fi

ARCHETYPE_FILE="${FACTORY_ROOT}/factory/archetypes/${ARCHETYPE}.md"
if [ ! -f "${ARCHETYPE_FILE}" ]; then
  echo "Fatal: Unknown spatial archetype '${ARCHETYPE}'. Available archetypes:" >&2
  ls -1 "${FACTORY_ROOT}/factory/archetypes" >&2
  exit 1
fi

BRANCH_NAME="feat/${TICKET_ID}"
TARGET_DIR="${WORKTREE_DIR}/${TICKET_ID}"

cd "${FACTORY_ROOT}"
git worktree prune

BASE_REF="HEAD"
if git rev-parse --verify origin/main >/dev/null 2>&1; then
  BASE_REF="origin/main"
elif git rev-parse --verify main >/dev/null 2>&1; then
  BASE_REF="main"
fi

if [ ! -d "${TARGET_DIR}" ]; then
  if git show-ref --verify --quiet "refs/heads/${BRANCH_NAME}"; then
    git worktree add "${TARGET_DIR}" "${BRANCH_NAME}"
  else
    git worktree add -b "${BRANCH_NAME}" "${TARGET_DIR}" "${BASE_REF}"
  fi
fi

# Provision sequential ICM asset pipeline folders inside the isolated worktree
STAGE_ROOT="${TARGET_DIR}/icm_stages/${TICKET_ID}"
mkdir -p "${STAGE_ROOT}"/{01_brief,02_still_or_mesh,03_scene_or_animate,04_render_or_interactive,05_deploy,06_receipts}
cp "${ARCHETYPE_FILE}" "${STAGE_ROOT}/01_brief/ACTIVE_ARCHETYPE.md"

# Capture live VRAM snapshot into 06_receipts/00_vram_preflight.json
if [ -x "${GATE_PY}" ] && [ -f "${GATE_SCRIPT}" ]; then
  "${GATE_PY}" "${GATE_SCRIPT}" vram --ticket "${TICKET_ID}" --route vram.preflight \
    --receipt "${STAGE_ROOT}/06_receipts/00_vram_preflight.json" --by spawn_spatial_stage.sh > /dev/null || true
fi

cat << JSON_EOF > "${STAGE_ROOT}/stage-manifest.json"
{
  "ticketId": "${TICKET_ID}",
  "track": "spatial-3d",
  "archetype": "${ARCHETYPE}",
  "worktree": "${TARGET_DIR}",
  "stageRoot": "${STAGE_ROOT}",
  "engines": {
    "blender52": "/mnt/c/Tools/Blender 5.2/blender.exe",
    "ue58Cmd": "/mnt/c/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe",
    "cadcraftCli": "/usr/bin/cadcraft-cli",
    "verifyGate": "${GATE_PY} ${GATE_SCRIPT}"
  },
  "stages": [
    "01_brief",
    "02_still_or_mesh",
    "03_scene_or_animate",
    "04_render_or_interactive",
    "05_deploy"
  ]
}
JSON_EOF

echo "Spatial ICM environment provisioned:"
echo "  Worktree : ${TARGET_DIR} (branch ${BRANCH_NAME})"
echo "  Stages   : ${STAGE_ROOT}/{01_brief..06_receipts}"
echo "  Archetype: ${ARCHETYPE} (copied to 01_brief/ACTIVE_ARCHETYPE.md)"
echo "  VRAM Gate: ${STAGE_ROOT}/06_receipts/00_vram_preflight.json"
