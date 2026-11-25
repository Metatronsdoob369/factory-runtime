#!/usr/bin/env bash
set -euo pipefail

WORKTREE="${1:-$(pwd)}"
cd "$WORKTREE"

TOOLS_DIR="$WORKTREE/tools/factory_mesh_pipeline/tools"
ADDON="$TOOLS_DIR/blender_part_tools.py"
GATE="$TOOLS_DIR/library_gate.py"
README="$TOOLS_DIR/README.md"
CONTRACT_DIR="$WORKTREE/tools/factory_mesh_pipeline/contract"
VALIDATOR="$CONTRACT_DIR/part_validator.py"
TEST_FILE="$WORKTREE/tests/unit/factory-mesh-gate.test.ts"
BLENDER_BIN="${BLENDER_BIN:-/mnt/c/Tools/Blender 5.2/blender.exe}"

echo "[TKT-006] Check 1: required files, Python syntax, zero legacy nodrone strings, and untouched contract/"
for f in "$ADDON" "$GATE" "$README" "$TEST_FILE"; do
  [[ -f "$f" ]] || { echo "[TKT-006 FAIL] Missing required file: $f" >&2; exit 1; }
done
python3 -m py_compile "$ADDON" "$GATE"
if grep -rni "nodrone" "$ADDON" "$GATE" "$README" "$TEST_FILE" >/dev/null 2>&1; then
  echo "[TKT-006 FAIL] Found legacy 'nodrone' reference in Factory_Mesh_Pipeline files!" >&2
  grep -rni "nodrone" "$ADDON" "$GATE" "$README" "$TEST_FILE" >&2
  exit 1
fi
if git diff --name-only main...HEAD | grep -q "^tools/factory_mesh_pipeline/contract/"; then
  echo "[TKT-006 FAIL] Upstream contract/ must not be modified on feat/TKT-006!" >&2
  exit 1
fi

echo "[TKT-006] Check 2: static verification of --python-exit-code 1 and contracts_only_args"
grep -q -- "--python-exit-code" "$ADDON" || { echo "[TKT-006 FAIL] blender_part_tools.py missing --python-exit-code 1" >&2; exit 1; }
grep -q -- "--parts {contract} --contracts-only" "$GATE" || { echo "[TKT-006 FAIL] library_gate.py missing fixed contracts_only_args (--parts {contract} --contracts-only)" >&2; exit 1; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo "[TKT-006] Check 3: Gate contracts_only mode passes on canonical SM_RearWing.part.json (no exit 2 usage error)"
python3 - "$TOOLS_DIR" "$VALIDATOR" "$CONTRACT_DIR/examples/parts/SM_RearWing.part.json" "$TMP/co_report.json" <<'PY'
import sys, os
sys.path.insert(0, sys.argv[1])
from library_gate import Gate
g = Gate(library=os.path.join(os.path.dirname(sys.argv[4]), "lib_co"), validator=sys.argv[2])
ok, log = g.run_validator(sys.argv[3], sys.argv[3], sys.argv[4], contracts_only=True)
assert ok is True, f"contracts_only failed: {log}"
print("contracts_only PASS")
PY

echo "[TKT-006] Check 4: End-to-end Blender 5.2 add-on build_sidecar + spec-driven cm-trap + Library Gate publish/quarantine"
[[ -x "$BLENDER_BIN" || -f "$BLENDER_BIN" ]] || { echo "[TKT-006 FAIL] Blender 5.2 not found at $BLENDER_BIN" >&2; exit 1; }

cat > "$TMP/blender_probe.py" <<'PY'
import sys, os, json, importlib.util, bpy

argv = sys.argv[sys.argv.index("--") + 1:]
addon_path, glb_path, spec_path, out_good, out_bad_cm = argv

spec = importlib.util.spec_from_file_location("blender_part_tools", addon_path)
mod = importlib.util.module_from_spec(spec)
sys.modules["blender_part_tools"] = mod
spec.loader.exec_module(mod)
mod.register()

def run_export(scale_factor, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=glb_path)
    root = bpy.data.objects["SM_RearWing"]
    bpy.context.view_layer.objects.active = root
    root.select_set(True)
    if scale_factor != 1.0:
        root.scale = (scale_factor, scale_factor, scale_factor)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

    spec_doc = json.load(open(spec_path, encoding="utf-8"))
    s = root.factory_mesh_part
    s.part_id = spec_doc["part_id"]
    s.version = spec_doc["version"]
    s.category = spec_doc["category"]
    s.mass_kg = spec_doc["mass_kg"]
    mod.sync_slots(s, root)
    for slot_item in s.slots:
        for m in spec_doc["materials"]:
            if m["slot"] == slot_item.name:
                slot_item.paintable = m["paintable"]
                if m.get("mask_channel"):
                    slot_item.mask_channel = m["mask_channel"]
    if len(root.data.uv_layers) > 1:
        s.livery_uv = root.data.uv_layers[1].name
    elif len(root.data.uv_layers) == 1:
        s.livery_uv = root.data.uv_layers[0].name

    objs = [root] + mod.lods_of(root) + mod.sockets_of(root)
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.hide_set(False)
        o.select_set(True)
    bpy.context.view_layer.objects.active = root

    glb_out = os.path.join(out_dir, "SM_RearWing.glb")
    bpy.ops.export_scene.gltf(filepath=glb_out, export_format="GLB", use_selection=True,
                              export_extras=True, export_apply=True)
    sidecar = mod.build_sidecar(root, s, spec_doc=spec_doc)
    part_json = os.path.join(out_dir, "SM_RearWing.part.json")
    mod.write_json(part_json, sidecar)
    man = mod.build_manifest(sidecar["part_id"], sidecar["version"],
                             [{"path": "SM_RearWing.glb", "sha256": mod.sha256(glb_out)}])
    mod.write_json(os.path.join(out_dir, "SM_RearWing.manifest.json"), man)

run_export(1.0, out_good)
run_export(100.0, out_bad_cm)
print("BLENDER_PROBE_OK")
PY

"$BLENDER_BIN" --background --factory-startup --python-exit-code 1 \
  --python "$(wslpath -w "$TMP/blender_probe.py")" -- \
  "$(wslpath -w "$ADDON")" \
  "$(wslpath -w "$CONTRACT_DIR/examples/parts/SM_RearWing.glb")" \
  "$(wslpath -w "$CONTRACT_DIR/examples/parts/SM_RearWing.part.json")" \
  "$(wslpath -w "$TMP/staging_good")" \
  "$(wslpath -w "$TMP/staging_cm")"

python3 - "$TMP/staging_good/SM_RearWing.part.json" "$TMP/staging_good/SM_RearWing.manifest.json" <<'PY'
import json, sys
doc = json.load(open(sys.argv[1]))
man = json.load(open(sys.argv[2]))
assert doc.get("contract_version") == "1.0", doc.get("contract_version")
assert doc.get("frame", {}).get("units") == "m", doc.get("frame")
assert isinstance(doc.get("pivot"), dict) and "type" in doc["pivot"], doc.get("pivot")
assert "materials" in doc and "material_slots" not in doc
assert "uv" in doc and "uv_maps" not in doc and "livery_uv" not in doc
assert isinstance(doc.get("lods"), dict) and "strategy" in doc["lods"]
for forbidden in ("schema", "files", "nanite", "bones", "notes"):
    assert forbidden not in doc, f"Forbidden key in .part.json: {forbidden}"
assert "size" not in doc.get("bounds", {}), "Forbidden bounds.size key"
assert man.get("files") and man["files"][0]["sha256"], "Manifest missing file sha256"
print("Sidecar & manifest v1.0 schema structure verified")
PY

python3 "$GATE" \
  --staging "$TMP/staging_good" \
  --library "$TMP/library" \
  --quarantine "$TMP/quarantine" \
  --blender "$BLENDER_BIN" \
  --validator "$VALIDATOR"

python3 - "$TMP/library/index.json" <<'PY'
import json, sys
idx = json.load(open(sys.argv[1]))
p = idx["parts"]["SM_RearWing"]
assert "M_RearWing_Paint" in p["paintable_slots"], f"paintable_slots missing: {p}"
assert "mount" in p["sockets"], f"sockets missing: {p}"
print("Library publish + index.json verified:", p)
PY

set +e
python3 "$GATE" \
  --staging "$TMP/staging_cm" \
  --library "$TMP/library_cm" \
  --quarantine "$TMP/quarantine_cm" \
  --blender "$BLENDER_BIN" \
  --validator "$VALIDATOR"
CM_RC=$?
set -e
if [[ "$CM_RC" -eq 0 ]]; then
  echo "[TKT-006 FAIL] 100x cm-scaled mesh passed Gate (spec bounds were NOT preserved!)" >&2
  exit 1
fi
python3 - "$TMP/quarantine_cm" <<'PY'
import glob, json, os, sys
reps = glob.glob(os.path.join(sys.argv[1], "SM_RearWing__*", "validator_report.json"))
assert reps, f"No quarantine validator_report.json found in {sys.argv[1]}"
r = json.load(open(reps[0]))
codes = {e["code"] for item in r.get("reports", []) for e in item.get("errors", [])}
assert "BOUNDS" in codes, f"Expected BOUNDS error on cm-scaled export, got {codes}"
print("CM-scale spec-bounds trap verified (quarantined with BOUNDS):", sorted(codes))
PY

echo "[TKT-006] Check 5: Bun unit & integration test suite"
bun test "$TEST_FILE"

echo "[TKT-006] Check 6: locked smoke oracle"
bash "$WORKTREE/factory/locked_evals/00_smoke_oracle.sh" "$WORKTREE"

echo "[TKT-006] All eval.md checks passed."
