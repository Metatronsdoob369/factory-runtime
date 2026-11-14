#!/usr/bin/env bash
# Sole merge path: feat/<ID> → main only with CONVERGED proof.
set -euo pipefail

FACTORY_ROOT="${FACTORY_ROOT:-/home/themachinist/factory_runtime}"
# shellcheck source=scripts/lib/factory-root.sh
source "${FACTORY_ROOT}/scripts/lib/factory-root.sh"
assert_factory_root

TICKET_ID="${1:?usage: scripts/ship-ticket.sh <TICKET_ID>}"
if [[ ! "${TICKET_ID}" =~ ^[A-Za-z0-9._-]+$ ]]; then
  echo "Fatal: Invalid TICKET_ID '${TICKET_ID}'." >&2
  exit 1
fi

PROOF="${FACTORY_ROOT}/factory/04_proof/${TICKET_ID}/proof.json"
BRANCH="feat/${TICKET_ID}"
WORKTREE="${FACTORY_ROOT}/worktrees/${TICKET_ID}"
SHIP_DIR="${FACTORY_ROOT}/factory/06_ship"
LEDGER="${FACTORY_ROOT}/memory/ledger.md"
GIT_DIR_PATH="$(git rev-parse --git-dir)"
SHIP_STAMP="${GIT_DIR_PATH}/factory_ship_ok"

if [[ ! -f "${PROOF}" ]]; then
  echo "Fatal: missing ${PROOF}." >&2
  exit 1
fi

python3 - "${PROOF}" "${TICKET_ID}" <<'PY'
import json, sys
path, ticket = sys.argv[1], sys.argv[2]
with open(path, encoding="utf-8") as fh:
    proof = json.load(fh)
review = proof.get("reviewLoop")
if review != "CONVERGED":
    print(f"Fatal: proof.json reviewLoop is {review!r}, not CONVERGED.", file=sys.stderr)
    sys.exit(1)
if proof.get("ticketEvalsPassed") is not True:
    print("Fatal: proof.json ticketEvalsPassed is not true.", file=sys.stderr)
    sys.exit(1)
if proof.get("lockedOraclePassed") is not True:
    print("Fatal: proof.json lockedOraclePassed is not true.", file=sys.stderr)
    sys.exit(1)
if proof.get("ticketId") not in (None, ticket) and proof.get("ticketId") != ticket:
    print(f"Fatal: proof.json ticketId mismatch ({proof.get('ticketId')}).", file=sys.stderr)
    sys.exit(1)
PY

if ! git show-ref --verify --quiet "refs/heads/${BRANCH}"; then
  echo "Fatal: branch ${BRANCH} does not exist." >&2
  exit 1
fi

current="$(git symbolic-ref --short HEAD)"
if [[ "${current}" != "main" ]]; then
  git checkout main
fi

if ! git merge-base --is-ancestor main "${BRANCH}"; then
  echo "Fatal: ${BRANCH} does not contain current main (rebase/clean merge required)." >&2
  exit 1
fi

mkdir -p "${SHIP_DIR}"
summary="ship ${TICKET_ID} with CONVERGED proof"
export FACTORY_SHIP_OK="${TICKET_ID}"
printf '%s\n' "${TICKET_ID}" > "${SHIP_STAMP}"

set +e
git merge --no-ff "${BRANCH}" -m "feat(${TICKET_ID}): ${summary} [verified]"
merge_status=$?
set -e

if [[ "${merge_status}" -ne 0 ]]; then
  rm -f "${SHIP_STAMP}"
  unset FACTORY_SHIP_OK
  echo "Fatal: git merge of ${BRANCH} into main failed." >&2
  exit 1
fi

date_iso="$(date -Iseconds)"
cat > "${SHIP_DIR}/${TICKET_ID}_shipped.md" <<EOF
# Shipped: ${TICKET_ID}

- **Timestamp:** ${date_iso}
- **Branch:** ${BRANCH}
- **Proof:** factory/04_proof/${TICKET_ID}/proof.json
- **reviewLoop:** CONVERGED
- **ticketEvalsPassed:** true
- **lockedOraclePassed:** true
EOF

if [[ -f "${LEDGER}" ]]; then
  printf '| %s | `%s` | `SHIPPED` | Merged %s into main [verified]; receipt factory/06_ship/%s_shipped.md |\n' \
    "$(date +%Y-%m-%d)" "${TICKET_ID}" "${BRANCH}" "${TICKET_ID}" >> "${LEDGER}"
fi

if [[ -d "${WORKTREE}" ]]; then
  git worktree remove --force "${WORKTREE}" || true
fi
git worktree prune

rm -f "${SHIP_STAMP}"
unset FACTORY_SHIP_OK
echo "[SHIP] ${TICKET_ID} merged to main with [verified] receipt."
