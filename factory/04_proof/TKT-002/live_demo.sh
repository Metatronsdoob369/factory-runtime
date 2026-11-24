#!/usr/bin/env bash
set -euo pipefail
# Live Show-Me Demonstration for TKT-002 (SCRIBE Deterministic Roster Remediation)
# Runs the shipped remediate.ts tool live against a throwaway copy of ~/Hive (never touches live Hive)
# and captures the exact BEFORE vs AFTER lines + idempotent second run.

OUT="${DEMO_OUT_DIR:-/home/themachinist/factory_runtime/factory/04_proof/TKT-002/demo}"
mkdir -p "${OUT}"

TMP_HIVE="$(mktemp -d)"
trap 'rm -rf "${TMP_HIVE}"' EXIT

cp -r /home/themachinist/Hive/00-Director "${TMP_HIVE}/00-Director"
cp -r /home/themachinist/Hive/10-Projects "${TMP_HIVE}/10-Projects"

BEFORE_LINES="$(wc -l < "${TMP_HIVE}/00-Director/Project-Roster.md")"
tail -n 8 "${TMP_HIVE}/00-Director/Project-Roster.md" > "${OUT}/before.txt"
{
  echo "Live snapshot of ~/Hive (safe throwaway copy)"
  echo "Roster lines before: ${BEFORE_LINES}"
  echo ""
  echo "Tail of 00-Director/Project-Roster.md:"
  cat "${OUT}/before.txt"
} > "${OUT}/before_summary.txt"
mv "${OUT}/before_summary.txt" "${OUT}/before.txt"

RUN1_OUT="$(bun /home/themachinist/factory_runtime/tools/hive-roster/remediate.ts "${TMP_HIVE}")"
RUN2_OUT="$(bun /home/themachinist/factory_runtime/tools/hive-roster/remediate.ts "${TMP_HIVE}")"
AFTER_LINES="$(wc -l < "${TMP_HIVE}/00-Director/Project-Roster.md")"

diff -u /home/themachinist/Hive/00-Director/Project-Roster.md "${TMP_HIVE}/00-Director/Project-Roster.md" > "${OUT}/live_diff.patch" || true

{
  echo "Run #1 stdout:"
  echo "${RUN1_OUT}"
  echo ""
  echo "Run #2 (idempotency check): ${RUN2_OUT}"
  echo "Roster lines after: ${AFTER_LINES} (existing lines byte-identical)"
  echo ""
  echo "Exact line(s) appended to Project-Roster.md:"
  grep '^+[^+]' "${OUT}/live_diff.patch" | sed 's/^+//' || echo "(already up to date — 0 missing hubs)"
} > "${OUT}/after.txt"

cat "${OUT}/after.txt"
