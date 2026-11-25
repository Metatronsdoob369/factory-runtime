#!/usr/bin/env bash
# validate-parts.sh — Nodrone Part Validator wrapper
# Runs nodrone_part_validator.py in --contracts-only (plain Python) or
# headless Blender 5.2 mode with fail-closed --python-exit-code 1.
#
# Exit codes: 0 = all pass, 1 = validation failure, 2 = usage error
#
# Usage:
#   validate-parts.sh --parts <dir|file> [...] [--assembly <json>] \
#     [--report <path>] [--schemas <dir>] [--contracts-only] [--strict] \
#     [--blender <path>]
#
# BLENDER_BIN env var overrides the default blender.exe path.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VALIDATOR="$SCRIPT_DIR/nodrone_contract/nodrone_part_validator.py"
BLENDER_DEFAULT="/mnt/c/Tools/Blender 5.2/blender.exe"
BLENDER_BIN="${BLENDER_BIN:-$BLENDER_DEFAULT}"

PARTS_ARGS=()
ASSEMBLY_ARGS=()
SCHEMAS_ARG=""
REPORT_ARG=""
CONTRACTS_ONLY=0
STRICT_FLAG=""

usage() {
  echo "Usage: validate-parts.sh (--parts <dir|file> [...] | --assembly <json>) [options]" >&2
  echo "  --report <path>     output JSON report (default: validation_report.json)" >&2
  echo "  --schemas <dir>     JSON schema directory" >&2
  echo "  --contracts-only    skip mesh checks (no Blender required)" >&2
  echo "  --strict            treat warnings as failures" >&2
  echo "  --blender <path>    override BLENDER_BIN for this invocation" >&2
  exit 2
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --parts)
      shift
      while [[ $# -gt 0 && "${1:0:2}" != "--" ]]; do
        PARTS_ARGS+=("$1"); shift
      done
      ;;
    --assembly)
      shift
      while [[ $# -gt 0 && "${1:0:2}" != "--" ]]; do
        ASSEMBLY_ARGS+=("$1"); shift
      done
      ;;
    --report)
      REPORT_ARG="$2"; shift 2 ;;
    --schemas)
      SCHEMAS_ARG="$2"; shift 2 ;;
    --contracts-only)
      CONTRACTS_ONLY=1; shift ;;
    --strict)
      STRICT_FLAG="--strict"; shift ;;
    --blender)
      BLENDER_BIN="$2"; shift 2 ;;
    *)
      echo "[validate-parts] Unknown argument: $1" >&2
      usage
      ;;
  esac
done

# Require at least --parts or --assembly
if [[ ${#PARTS_ARGS[@]} -eq 0 && ${#ASSEMBLY_ARGS[@]} -eq 0 ]]; then
  usage
fi

# Default report path
[[ -z "$REPORT_ARG" ]] && REPORT_ARG="validation_report.json"

# Ensure report parent directory exists
REPORT_PARENT="$(dirname "$REPORT_ARG")"
mkdir -p "$REPORT_PARENT"

echo "[validate-parts] Mode: $([ $CONTRACTS_ONLY -eq 1 ] && echo 'contracts-only (Python)' || echo 'full mesh checks (Blender 5.2)')"

# ── contracts-only: plain Python, no Blender ───────────────────────────────
if [[ $CONTRACTS_ONLY -eq 1 ]]; then
  PY_ARGS=(--contracts-only)
  [[ ${#PARTS_ARGS[@]}    -gt 0 ]] && PY_ARGS+=(--parts    "${PARTS_ARGS[@]}")
  [[ ${#ASSEMBLY_ARGS[@]} -gt 0 ]] && PY_ARGS+=(--assembly "${ASSEMBLY_ARGS[@]}")
  [[ -n "$SCHEMAS_ARG"           ]] && PY_ARGS+=(--schemas  "$SCHEMAS_ARG")
  PY_ARGS+=(--report "$REPORT_ARG")
  [[ -n "$STRICT_FLAG"           ]] && PY_ARGS+=("$STRICT_FLAG")
  python3 "$VALIDATOR" "${PY_ARGS[@]}"
  RC=$?
# ── headless Blender 5.2 ──────────────────────────────────────────────────
else
  # Translate a Linux/WSL path to Windows path.
  wsl_to_win() {
    local p="$1"
    if command -v wslpath &>/dev/null; then
      wslpath -w "$p"
    else
      echo "$p"   # native Linux: pass through unchanged
    fi
  }

  # For output paths that may not yet exist: translate parent + append basename.
  wsl_to_win_new() {
    local p="$1"
    local parent; parent="$(dirname  "$p")"
    local base;   base="$(basename "$p")"
    if command -v wslpath &>/dev/null; then
      echo "$(wslpath -w "$parent")\\${base}"
    else
      echo "$p"
    fi
  }

  WIN_VALIDATOR="$(wsl_to_win "$VALIDATOR")"
  WIN_REPORT="$(wsl_to_win_new "$REPORT_ARG")"

  # Build part / assembly / schema lists as Windows paths
  WIN_PARTS=()
  for p in "${PARTS_ARGS[@]}"; do
    WIN_PARTS+=("$(wsl_to_win "$p")")
  done

  WIN_ASSEMBLIES=()
  for a in "${ASSEMBLY_ARGS[@]}"; do
    WIN_ASSEMBLIES+=("$(wsl_to_win "$a")")
  done

  BLENDER_ARGS=(
    --background
    --factory-startup
    --python-exit-code 1
    --python "$WIN_VALIDATOR"
    --
  )
  [[ ${#WIN_PARTS[@]}      -gt 0 ]] && BLENDER_ARGS+=(--parts    "${WIN_PARTS[@]}")
  [[ ${#WIN_ASSEMBLIES[@]} -gt 0 ]] && BLENDER_ARGS+=(--assembly "${WIN_ASSEMBLIES[@]}")
  if [[ -n "$SCHEMAS_ARG" ]]; then
    BLENDER_ARGS+=(--schemas "$(wsl_to_win "$SCHEMAS_ARG")")
  fi
  BLENDER_ARGS+=(--report "$WIN_REPORT")
  [[ -n "$STRICT_FLAG" ]] && BLENDER_ARGS+=("$STRICT_FLAG")

  echo "[validate-parts] Invoking: $BLENDER_BIN --background ... --python nodrone_part_validator.py"
  "$BLENDER_BIN" "${BLENDER_ARGS[@]}"
  RC=$?
fi

if [[ $RC -eq 0 ]]; then
  echo "[validate-parts] PASS — report: $REPORT_ARG"
else
  echo "[validate-parts] FAIL (exit $RC) — report: $REPORT_ARG" >&2
fi
exit $RC
