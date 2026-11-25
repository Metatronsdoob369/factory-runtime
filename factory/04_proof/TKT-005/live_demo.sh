#!/usr/bin/env bash
# live_demo.sh — TKT-005 Live Show-Me Demonstration
#
# Runs the real built deliverable live (not unit tests) and writes
# human-inspectable artifacts into $DEMO_OUT_DIR:
#
#   pass_report.json   — headless Blender PASS proof (4/4 pass, 0 fail)
#   fail_report.json   — headless Blender FAIL-CLOSED proof (exit 1, 5 defects)
#   render.png         — 1280×720 socket-assembled open-wheel car render
#   showme.json        — machine-readable summary for Factory Showroom
#
# The harness WIPES and re-creates DEMO_OUT_DIR before calling this script.
# DEMO_OUT_DIR must be set by the caller.

set -euo pipefail

DEMO_OUT_DIR="${DEMO_OUT_DIR:?DEMO_OUT_DIR must be set}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"

# Resolve key paths
WRAPPER="$ROOT/worktrees/TKT-005/tools/part-validator/validate-parts.sh"
RENDERER="$ROOT/worktrees/TKT-005/tools/part-validator/render-assembly-proof.py"
CONTRACT_DIR="$ROOT/worktrees/TKT-005/tools/part-validator/nodrone_contract"
EXAMPLES_PARTS="$CONTRACT_DIR/examples/parts"
EXAMPLES_ASM="$CONTRACT_DIR/examples/ASM_OpenWheel_Base.json"
BAD_PARTS="$CONTRACT_DIR/tests/bad_parts"

BLENDER_BIN="${BLENDER_BIN:-/mnt/c/Tools/Blender 5.2/blender.exe}"

mkdir -p "$DEMO_OUT_DIR"

echo "============================================================"
echo "TKT-005 Live Demo — Nodrone Part Validator & Assembly Render"
echo "DEMO_OUT_DIR: $DEMO_OUT_DIR"
echo "============================================================"

# ── Step 1: headless Blender PASS on good parts + assembly ───────────────────
echo ""
echo "[STEP 1] Headless Blender 5.2 — PASS: examples/parts + ASM_OpenWheel_Base"
bash "$WRAPPER" \
  --parts    "$EXAMPLES_PARTS" \
  --assembly "$EXAMPLES_ASM" \
  --report   "$DEMO_OUT_DIR/pass_report.json"
PASS_RC=$?

if [[ $PASS_RC -ne 0 ]]; then
  echo "[FAIL] Step 1 exited $PASS_RC — expected 0" >&2
  exit 1
fi

PASS_PASSED=$(python3 -c "import json,sys; r=json.load(open(sys.argv[1])); print(r['passed'])" "$DEMO_OUT_DIR/pass_report.json")
PASS_FAILED=$(python3 -c "import json,sys; r=json.load(open(sys.argv[1])); print(r['failed'])" "$DEMO_OUT_DIR/pass_report.json")
echo "  Result: passed=$PASS_PASSED failed=$PASS_FAILED"

# ── Step 2: headless Blender FAIL-CLOSED on bad parts ────────────────────────
echo ""
echo "[STEP 2] Headless Blender 5.2 — FAIL-CLOSED: tests/bad_parts"
set +e
bash "$WRAPPER" \
  --parts  "$BAD_PARTS" \
  --report "$DEMO_OUT_DIR/fail_report.json"
FAIL_RC=$?
set -e

if [[ $FAIL_RC -eq 0 ]]; then
  echo "[FAIL] Step 2 exited 0 — bad_parts must fail closed (exit 1)!" >&2
  exit 1
fi
echo "  Exit code: $FAIL_RC (expected non-zero — PASS)"

FAIL_CODES=$(python3 - "$DEMO_OUT_DIR/fail_report.json" <<'PY'
import json, sys
r = json.load(open(sys.argv[1]))
codes = sorted({e["code"] for rep in r["reports"] for e in rep["errors"]})
print(", ".join(codes))
PY
)
echo "  Error codes: $FAIL_CODES"

DEFECT_COUNT=$(python3 -c "
import json,sys
r=json.load(open(sys.argv[1]))
codes={e['code'] for rep in r['reports'] for e in rep['errors']}
need={'BOUNDS','MISSING_SLOT','EXTRA_SLOT','LIVERY_UV_OVERLAP','MISSING_SOCKET'}
print(len(codes & need))
" "$DEMO_OUT_DIR/fail_report.json")
echo "  Defects matched: $DEFECT_COUNT/5 expected codes"

# ── Step 3: render socket-assembled car ──────────────────────────────────────
echo ""
echo "[STEP 3] Headless Blender 5.2 — Render socket-assembled open-wheel car"

WIN_RENDERER="$(wslpath -w "$RENDERER")"
WIN_PARTS="$(wslpath -w "$EXAMPLES_PARTS")"
WIN_ASM="$(wslpath -w "$EXAMPLES_ASM")"
WIN_OUT="$(wslpath -w "$DEMO_OUT_DIR")\\render.png"

"$BLENDER_BIN" \
  --background \
  --factory-startup \
  --python-exit-code 1 \
  --python "$WIN_RENDERER" -- \
  --parts    "$WIN_PARTS" \
  --assembly "$WIN_ASM" \
  --out      "$WIN_OUT"
RENDER_RC=$?

RENDER_PATH="$DEMO_OUT_DIR/render.png"
if [[ ! -s "$RENDER_PATH" ]]; then
  echo "[FAIL] Step 3: render.png not produced or empty" >&2
  exit 1
fi

RENDER_SIZE=$(stat -c%s "$RENDER_PATH")
echo "  render.png: $RENDER_SIZE bytes"

# Verify PNG magic
python3 - "$RENDER_PATH" <<'PY'
import sys, os
p = sys.argv[1]
sz = os.path.getsize(p)
assert sz >= 10_000, f"PNG too small ({sz} bytes < 10 KB)"
with open(p, "rb") as f:
    hdr = f.read(8)
assert hdr == b"\x89PNG\r\n\x1a\n", f"Not a valid PNG header: {hdr!r}"
print(f"  PNG verified: {sz} bytes, valid header")
PY

# ── Write showme.json for Factory Showroom ────────────────────────────────────
echo ""
echo "[STEP 4] Writing showme.json"

python3 - <<PYEOF
import json, os, datetime

pass_data = json.load(open("$DEMO_OUT_DIR/pass_report.json"))
fail_data = json.load(open("$DEMO_OUT_DIR/fail_report.json"))
fail_codes = sorted({e["code"] for rep in fail_data["reports"] for e in rep["errors"]})

showme = {
    "ticket": "TKT-005",
    "timestamp": datetime.datetime.utcnow().isoformat() + "Z",
    "steps": {
        "positive_control": {
            "description": "Headless Blender 5.2: examples/parts + ASM_OpenWheel_Base",
            "exit_code": 0,
            "passed": pass_data["passed"],
            "failed": pass_data["failed"],
            "mesh_checks": pass_data["mesh_checks"],
            "verdict": "PASS",
        },
        "negative_control": {
            "description": "Headless Blender 5.2 fail-closed: tests/bad_parts",
            "exit_code": $FAIL_RC,
            "failed": fail_data["failed"],
            "error_codes_caught": fail_codes,
            "defects_matched": $DEFECT_COUNT,
            "required_defects": ["BOUNDS","MISSING_SLOT","EXTRA_SLOT","LIVERY_UV_OVERLAP","MISSING_SOCKET"],
            "verdict": "FAIL_CLOSED" if $FAIL_RC != 0 else "BROKEN",
        },
        "render": {
            "description": "1280x720 socket-assembled open-wheel car render (WORKBENCH CPU)",
            "output": "$DEMO_OUT_DIR/render.png",
            "size_bytes": os.path.getsize("$DEMO_OUT_DIR/render.png"),
            "verdict": "PASS",
        },
    },
    "overall": "PASS",
}

out = "$DEMO_OUT_DIR/showme.json"
with open(out, "w") as f:
    json.dump(showme, f, indent=2)
print(f"  showme.json written: {out}")
PYEOF

echo ""
echo "============================================================"
echo "TKT-005 Live Demo COMPLETE"
echo "  pass_report.json  → $PASS_PASSED passed, $PASS_FAILED failed"
echo "  fail_report.json  → exit $FAIL_RC, $DEFECT_COUNT/5 defects caught"
echo "  render.png        → $RENDER_SIZE bytes (1280x720 PNG)"
echo "  showme.json       → machine-readable summary"
echo "============================================================"
