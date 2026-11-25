#!/usr/bin/env bash
set -euo pipefail

ROOT="$(pwd)"
CONTRACT_DIR="${ROOT}/tools/part-validator/nodrone_contract"
WRAPPER="${ROOT}/tools/part-validator/validate-parts.sh"
RENDERER="${ROOT}/tools/part-validator/render-assembly-proof.py"
POSTPASS="${ROOT}/tools/code-mode/postpass_sarn_exports.py"
BLENDER_BIN="${BLENDER_BIN:-/mnt/c/Tools/Blender 5.2/blender.exe}"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo "[TKT-005] Check 1: required files & syntax"
test -x "$WRAPPER"
test -f "$RENDERER"
python3 -m py_compile "$RENDERER" "$POSTPASS"
grep -q -- '--validate-parts-dir' "$POSTPASS"
grep -q -- '--validate-assembly' "$POSTPASS"

echo "[TKT-005] Check 2: unit & integration tests (bun test)"
bun test tests/unit/part-validator.test.ts

echo "[TKT-005] Check 3: --contracts-only PASS"
bash "$WRAPPER" --contracts-only \
  --parts "$CONTRACT_DIR/examples/parts" \
  --assembly "$CONTRACT_DIR/examples/ASM_OpenWheel_Base.json" \
  --report "$TMP/contracts.json"
python3 - "$TMP/contracts.json" <<'PY'
import json, sys
r = json.load(open(sys.argv[1]))
assert r["failed"] == 0 and r["passed"] >= 4, (r.get("passed"), r.get("failed"))
PY

echo "[TKT-005] Check 4: headless Blender 5.2 GOOD assembly PASS"
bash "$WRAPPER" \
  --parts "$CONTRACT_DIR/examples/parts" \
  --assembly "$CONTRACT_DIR/examples/ASM_OpenWheel_Base.json" \
  --report "$TMP/good_blender.json"
python3 - "$TMP/good_blender.json" <<'PY'
import json, sys
r = json.load(open(sys.argv[1]))
assert r["mesh_checks"] is True and r["failed"] == 0 and r["passed"] >= 4, (r.get("mesh_checks"), r.get("passed"), r.get("failed"))
PY

echo "[TKT-005] Check 5: headless Blender 5.2 bad_parts FAIL-CLOSED (exit != 0 + 5 defects)"
set +e
bash "$WRAPPER" \
  --parts "$CONTRACT_DIR/tests/bad_parts" \
  --report "$TMP/bad_blender.json"
BAD_RC=$?
set -e
if [[ "$BAD_RC" -eq 0 ]]; then
  echo "[TKT-005 FAIL] bad_parts exited 0 (must fail closed!)" >&2
  exit 1
fi
python3 - "$TMP/bad_blender.json" <<'PY'
import json, sys
r = json.load(open(sys.argv[1]))
assert r["mesh_checks"] is True and r["failed"] >= 1, (r.get("mesh_checks"), r.get("failed"))
codes = {issue["code"] for item in r.get("reports", []) for issue in item.get("errors", [])}
need = {"BOUNDS", "MISSING_SLOT", "EXTRA_SLOT", "LIVERY_UV_OVERLAP", "MISSING_SOCKET"}
missing = need - codes
assert not missing, f"Missing expected error codes: {missing} (got {codes})"
print("Verified all 5 negative-control error codes:", sorted(codes))
PY

echo "[TKT-005] Check 6: headless Blender 5.2 visual assembly render (CPU-safe, non-blank PNG)"
WIN_RENDERER="$(wslpath -w "$RENDERER")"
WIN_PARTS="$(wslpath -w "$CONTRACT_DIR/examples/parts")"
WIN_ASM="$(wslpath -w "$CONTRACT_DIR/examples/ASM_OpenWheel_Base.json")"
WIN_OUT="$(wslpath -w "$TMP")\\assembly_proof.png"
"$BLENDER_BIN" --background --factory-startup --python-exit-code 1 \
  --python "$WIN_RENDERER" -- \
  --parts "$WIN_PARTS" \
  --assembly "$WIN_ASM" \
  --out "$WIN_OUT" >/dev/null
test -s "$TMP/assembly_proof.png"
python3 - "$TMP/assembly_proof.png" <<'PY'
import os, sys
p = sys.argv[1]
sz = os.path.getsize(p)
assert sz > 10_000, f"PNG too small ({sz} bytes)"
with open(p, "rb") as f:
    assert f.read(8) == b"\x89PNG\r\n\x1a\n", "Not a valid PNG header"
print(f"Verified rendered PNG: {sz} bytes")
PY

echo "[TKT-005] Check 7: locked smoke oracle"
bash /home/themachinist/factory_runtime/factory/locked_evals/00_smoke_oracle.sh

echo "[TKT-005] All eval.md checks passed."
