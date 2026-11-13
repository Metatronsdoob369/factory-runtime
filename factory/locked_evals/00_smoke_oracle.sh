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
