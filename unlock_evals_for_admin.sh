#!/usr/bin/env bash
# Operator-only helper to unlock or re-lock factory/locked_evals on the host
# when promoting resolved incidents into permanent regression oracles.
set -euo pipefail

LOCKED_DIR="/home/themachinist/factory_runtime/factory/locked_evals"
MODE="${1:-status}"

case "${MODE}" in
  unlock)
    chmod 755 "${LOCKED_DIR}"
    chmod 644 "${LOCKED_DIR}"/* 2>/dev/null || true
    echo "[ADMIN] Unlocked ${LOCKED_DIR} (755/644) for oracle maintenance. Run '$0 lock' immediately after editing."
    ;;
  lock)
    chmod 444 "${LOCKED_DIR}"/* 2>/dev/null || true
    chmod 555 "${LOCKED_DIR}"
    echo "[ADMIN] Re-locked ${LOCKED_DIR} (555 dir / 444 files)."
    ;;
  status)
    ls -ld "${LOCKED_DIR}"
    ls -l "${LOCKED_DIR}"
    ;;
  *)
    echo "Usage: $0 {unlock|lock|status}" >&2
    exit 1
    ;;
esac
