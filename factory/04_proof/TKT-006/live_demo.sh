#!/usr/bin/env bash
# live_demo.sh — TKT-006 Live Show-Me Demonstration (Factory_Mesh_Pipeline)
#
# Runs blender_part_tools.py + library_gate.py live in headless Blender 5.2 and writes
# human-inspectable proof artifacts into $DEMO_OUT_DIR:
#   - exported_part.json        (pure v1.0 schema sidecar from blender_part_tools.py)
#   - exported_manifest.json    (companion sha256 + provenance manifest)
#   - library_index.json        (immutable library/index.json with paintable_slots & sockets)
#   - quarantine_cm_report.json (quarantined 100x cm-scaled export proving spec bounds hold)
#   - preview.png               (1280x720 CPU-safe Workbench Blender 5.2 render of published part)
#   - showme.json               (machine-readable summary for Factory Showroom)

set -euo pipefail

DEMO_OUT_DIR="${DEMO_OUT_DIR:?DEMO_OUT_DIR must be set}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"

# Support running from worktrees/TKT-006 before merge or from main after merge
if [[ -d "$ROOT/worktrees/TKT-006/tools/factory_mesh_pipeline/tools" ]]; then
  BASE="$ROOT/worktrees/TKT-006"
else
  BASE="$ROOT"
fi

ADDON="$BASE/tools/factory_mesh_pipeline/tools/blender_part_tools.py"
GATE="$BASE/tools/factory_mesh_pipeline/tools/library_gate.py"
CONTRACT_DIR="$BASE/tools/factory_mesh_pipeline/contract"
VALIDATOR="$CONTRACT_DIR/part_validator.py"
GOOD_GLB="$CONTRACT_DIR/examples/parts/SM_RearWing.glb"
GOOD_SPEC="$CONTRACT_DIR/examples/parts/SM_RearWing.part.json"
BLENDER_BIN="${BLENDER_BIN:-/mnt/c/Tools/Blender 5.2/blender.exe}"

mkdir -p "$DEMO_OUT_DIR"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

echo "============================================================"
echo "TKT-006 Live Demo — Factory_Mesh_Pipeline Add-on & Library Gate"
echo "============================================================"

# Step 1: Export good part + 100x cm-scaled part via blender_part_tools.py in headless Blender 5.2
cat > "$WORK/export_demo.py" <<'PY'
import sys, os, json, importlib.util, bpy

argv = sys.argv[sys.argv.index("--") + 1:]
addon_path, glb_path, spec_path, out_good, out_cm = argv

spec = importlib.util.spec_from_file_location("blender_part_tools", addon_path)
mod = importlib.util.module_from_spec(spec)
sys.modules["blender_part_tools"] = mod
spec.loader.exec_module(mod)
mod.register()

def do_export(scale, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=glb_path)
    root = bpy.data.objects["SM_RearWing"]
    bpy.context.view_layer.objects.active = root
    root.select_set(True)
    if scale != 1.0:
        root.scale = (scale, scale, scale)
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
    mod.write_json(os.path.join(out_dir, "SM_RearWing.part.json"), sidecar)
    man = mod.build_manifest(sidecar["part_id"], sidecar["version"],
                             [{"path": "SM_RearWing.glb", "sha256": mod.sha256(glb_out)}])
    mod.write_json(os.path.join(out_dir, "SM_RearWing.manifest.json"), man)

do_export(1.0, out_good)
do_export(100.0, out_cm)
PY

echo "[STEP 1] Exporting SM_RearWing (good + 100x cm trap) via blender_part_tools.py..."
"$BLENDER_BIN" --background --factory-startup --python-exit-code 1 \
  --python "$(wslpath -w "$WORK/export_demo.py")" -- \
  "$(wslpath -w "$ADDON")" \
  "$(wslpath -w "$GOOD_GLB")" \
  "$(wslpath -w "$GOOD_SPEC")" \
  "$(wslpath -w "$WORK/staging_good")" \
  "$(wslpath -w "$WORK/staging_cm")"

cp "$WORK/staging_good/SM_RearWing.part.json" "$DEMO_OUT_DIR/exported_part.json"
cp "$WORK/staging_good/SM_RearWing.manifest.json" "$DEMO_OUT_DIR/exported_manifest.json"

echo "[STEP 2] Running library_gate.py on GOOD export (headless Blender 5.2)..."
python3 "$GATE" \
  --staging "$WORK/staging_good" \
  --library "$WORK/library" \
  --quarantine "$WORK/quarantine" \
  --blender "$BLENDER_BIN" \
  --validator "$VALIDATOR"

cp "$WORK/library/index.json" "$DEMO_OUT_DIR/library_index.json"

echo "[STEP 3] Running library_gate.py on 100x cm-scaled export (MUST QUARANTINE with BOUNDS)..."
set +e
python3 "$GATE" \
  --staging "$WORK/staging_cm" \
  --library "$WORK/library_cm" \
  --quarantine "$WORK/quarantine_cm" \
  --blender "$BLENDER_BIN" \
  --validator "$VALIDATOR"
CM_RC=$?
set -e
if [[ "$CM_RC" -eq 0 ]]; then
  echo "[FAIL] 100x cm-scaled mesh passed Gate!" >&2
  exit 1
fi
Q_REPORT=$(find "$WORK/quarantine_cm" -name "gate_report.json" | head -n 1)
cp "$Q_REPORT" "$DEMO_OUT_DIR/quarantine_cm_report.json"

echo "[STEP 4] Rendering 1280x720 CPU-safe Workbench proof of published library/SM_RearWing/1.0.0/SM_RearWing.glb..."
cat > "$WORK/render_part.py" <<'PY'
import sys, math, bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:]
glb_path, out_png = argv

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=glb_path)

meshes = [o for o in bpy.data.objects if o.type == "MESH"]
pts = [o.matrix_world @ Vector(c) for o in meshes for c in o.bound_box]
mn = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
mx = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
center = (mn + mx) * 0.5
radius = max((mx - mn).length * 0.5, 0.2)

cam_data = bpy.data.cameras.new("Cam")
cam_data.lens = 50.0
cam = bpy.data.objects.new("Cam", cam_data)
bpy.context.scene.collection.objects.link(cam)
cam.location = center + Vector((radius * 2.1, -radius * 2.3, radius * 1.4))
direction = center - cam.location
cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
bpy.context.scene.camera = cam

scene = bpy.context.scene
scene.render.engine = "BLENDER_WORKBENCH"
scene.display.shading.light = "STUDIO"
scene.display.shading.color_type = "RANDOM"
scene.display.shading.show_cavity = True
scene.render.resolution_x = 1280
scene.render.resolution_y = 720
scene.render.image_settings.file_format = "PNG"
scene.render.filepath = out_png
bpy.ops.render.render(write_still=True)
PY

"$BLENDER_BIN" --background --factory-startup --python-exit-code 1 \
  --python "$(wslpath -w "$WORK/render_part.py")" -- \
  "$(wslpath -w "$WORK/library/SM_RearWing/1.0.0/SM_RearWing.glb")" \
  "$(wslpath -w "$DEMO_OUT_DIR/preview.png")"

echo "[STEP 5] Writing showme.json..."
python3 - "$DEMO_OUT_DIR" "$CM_RC" <<'PY'
import json, os, sys
from datetime import datetime, timezone

out_dir, cm_rc = sys.argv[1], int(sys.argv[2])
idx = json.load(open(os.path.join(out_dir, "library_index.json")))
qrep = json.load(open(os.path.join(out_dir, "quarantine_cm_report.json")))
vrep = qrep.get("validator_report", {})
cm_codes = sorted({e["code"] for r in vrep.get("reports", []) for e in r.get("errors", [])})
png_bytes = os.path.getsize(os.path.join(out_dir, "preview.png"))
assert png_bytes > 10_000, f"preview.png too small: {png_bytes}"

summary = {
    "ticket": "TKT-006",
    "verdict": "PASS",
    "headline": "Factory_Mesh_Pipeline add-on & library gate publish v1.0 SM_RearWing and quarantine 100x cm exports",
    "published_part": idx["parts"]["SM_RearWing"],
    "cm_trap_exit_code": cm_rc,
    "cm_trap_error_codes": cm_codes,
    "preview_png_bytes": png_bytes,
    "generated_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
}
with open(os.path.join(out_dir, "showme.json"), "w", encoding="utf-8") as fh:
    json.dump(summary, fh, indent=2)
print("SHOWME_SUMMARY:", json.dumps(summary))
PY

echo "TKT-006 Live Demo COMPLETE."
