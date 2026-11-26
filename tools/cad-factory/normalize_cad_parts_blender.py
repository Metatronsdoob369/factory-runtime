"""
normalize_cad_parts_blender.py  —  Headless Blender 5.2 CAD -> Factory_Mesh_Pipeline normalizer

Reads compiled CadQuery part audits from /tmp/f1_2026_cad/<PartId>/, imports all
discrete STL bodies at 0.001 scale (mm -> m), assigns canonical PBR materials,
creates UV_Main (+ non-overlapping UV_Livery for paintable parts), generates
browser-ready LOD1, parents lowercase SOCKET_* empties, and exports:
  - <PartId>.glb
  - <PartId>.part.json  (strict Factory_Mesh_Pipeline v1.0 contract)
  - <PartId>.manifest.json (sha256 anti-tamper checksums)
"""

import argparse
import hashlib
import json
import math
import os
import sys
import bpy
from mathutils import Vector

# Load shared spec from same directory
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)
from f1_2026_spec import SPEC_2026, MATERIAL_PRESETS


PARTS_CONFIG = [
    {
        "part_id": "SM_Chassis",
        "version": "1.1.0",
        "category": "chassis",
        "pivot_type": "vehicle_origin",
        "pivot_note": "Mid-wheelbase on ground plane Z=0; +X forward, +Y left, +Z up",
        "mass_kg": 420.0,
        "spec_ref": "SARN-2026-CH-001",
        "description": "2026 FIA F1 modular chassis core: monocoque survival cell, drooping nosecone, roll-hoop airbox, engine cover, shark fin, undercut sidepods, Venturi floor/diffuser, and double-wishbone suspension.",
        "lod1_ratio": 0.30,
        "paintable_slots": {"M_Livery_Primary": "R", "M_Livery_Accent": "G"},
        "sockets": SPEC_2026["sockets_chassis"],
        "attaches_to": None,
    },
    {
        "part_id": "SM_FrontWing",
        "version": "1.1.0",
        "category": "aero",
        "pivot_type": "attach_point",
        "pivot_note": "Origin = SOCKET_mount at nose pylon junction",
        "mass_kg": 11.5,
        "spec_ref": "SARN-2026-FW-001",
        "description": "2026 FIA F1 active-aero 3-element front wing: carbon mainplane, dual slotted adjustable flaps, curved outer endplates with diveplanes, and twin nose pylons.",
        "lod1_ratio": 0.35,
        "paintable_slots": {"M_Livery_Primary": "R", "M_Livery_Accent": "G"},
        "sockets": [{"name": "mount", "location": [0.0, 0.0, 0.0], "rotation_deg": [0.0, 0.0, 0.0]}],
        "attaches_to": {"category": "chassis", "via_socket": "mount"},
    },
    {
        "part_id": "SM_RearWing",
        "version": "1.1.0",
        "category": "aero",
        "pivot_type": "attach_point",
        "pivot_note": "Origin = SOCKET_mount at rear crash structure pylon saddle",
        "mass_kg": 9.8,
        "spec_ref": "SARN-2026-RW-001",
        "description": "2026 FIA F1 active-aero rear wing: spoon mainplane, lower beam wing, slotted DRS upper flap with actuator pod, dual swan-neck pylons, and curved endplates.",
        "lod1_ratio": 0.35,
        "paintable_slots": {"M_Livery_Primary": "R", "M_Livery_Accent": "G"},
        "sockets": [{"name": "mount", "location": [0.0, 0.0, 0.0], "rotation_deg": [0.0, 0.0, 0.0]}],
        "attaches_to": {"category": "chassis", "via_socket": "mount"},
    },
    {
        "part_id": "SM_Halo",
        "version": "1.1.0",
        "category": "cockpit",
        "pivot_type": "attach_point",
        "pivot_note": "Origin = SOCKET_mount at front cockpit bulkhead clevis",
        "mass_kg": 7.0,
        "spec_ref": "SARN-2026-HL-001",
        "description": "2026 FIA Grade-5 Titanium cockpit halo hoop with aerodynamic fairing and chassis mounting clevises.",
        "lod1_ratio": 0.35,
        "paintable_slots": {"M_Livery_Primary": "R"},
        "sockets": [{"name": "mount", "location": [0.0, 0.0, 0.0], "rotation_deg": [0.0, 0.0, 0.0]}],
        "attaches_to": {"category": "chassis", "via_socket": "mount"},
    },
    {
        "part_id": "SM_Wheel",
        "version": "1.0.1",
        "category": "wheel",
        "pivot_type": "attach_point",
        "pivot_note": "Origin = wheel hub center on rotational axle; +Y outboard",
        "mass_kg": 17.2,
        "spec_ref": "SARN-2026-WHF-001",
        "description": "2026 FIA 18-inch front 305mm forged magnesium wheel, center-lock nut, drilled carbon-ceramic rotor, 6-piston caliper, and slick tire.",
        "lod1_ratio": 0.18,
        "paintable_slots": {},
        "sockets": [{"name": "mount", "location": [0.0, 0.0, 0.0], "rotation_deg": [0.0, 0.0, 0.0]}],
        "attaches_to": {"category": "chassis", "via_socket": "mount"},
    },
    {
        "part_id": "SM_WheelRear",
        "version": "1.0.0",
        "category": "wheel",
        "pivot_type": "attach_point",
        "pivot_note": "Origin = wheel hub center on rotational axle; +Y outboard",
        "mass_kg": 19.4,
        "spec_ref": "SARN-2026-WHR-001",
        "description": "2026 FIA 18-inch rear 375mm forged magnesium wheel, center-lock nut, drilled carbon-ceramic rotor, 6-piston caliper, and wide rear slick tire.",
        "lod1_ratio": 0.18,
        "paintable_slots": {},
        "sockets": [{"name": "mount", "location": [0.0, 0.0, 0.0], "rotation_deg": [0.0, 0.0, 0.0]}],
        "attaches_to": {"category": "chassis", "via_socket": "mount"},
    },
]


def to_win_path(linux_path: str) -> str:
    if os.name == "nt" and linux_path.startswith("/"):
        return r"\\wsl.localhost\Ubuntu-24.04" + linux_path.replace("/", "\\")
    return linux_path


def get_or_create_material(slot_name: str):
    if slot_name in bpy.data.materials:
        return bpy.data.materials[slot_name]
    mat = bpy.data.materials.new(name=slot_name)
    mat.use_nodes = True
    bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
    color, metallic, roughness = MATERIAL_PRESETS.get(slot_name, ((0.5, 0.5, 0.5, 1.0), 0.2, 0.4))
    if bsdf:
        bsdf.inputs["Base Color"].default_value = color
        bsdf.inputs["Metallic"].default_value = metallic
        bsdf.inputs["Roughness"].default_value = roughness
    mat.diffuse_color = color
    return mat


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def count_tris(mesh_obj) -> int:
    mesh_obj.data.calc_loop_triangles()
    return len(mesh_obj.data.loop_triangles)


def unwrap_mesh(obj, has_livery: bool):
    """Create UV_Main and (if paintable) non-overlapping UV_Livery."""
    me = obj.data
    while len(me.uv_layers) > 0:
        me.uv_layers.remove(me.uv_layers[0])

    uv_main = me.uv_layers.new(name="UV_Main")
    me.uv_layers.active = uv_main

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66.0), island_margin=0.015)

    if has_livery:
        bpy.ops.object.mode_set(mode="OBJECT")
        uv_liv = me.uv_layers.new(name="UV_Livery")
        me.uv_layers.active = uv_liv
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        # Lightmap pack guarantees strictly non-overlapping unique UV islands (0% overlap!)
        bpy.ops.uv.lightmap_pack(PREF_CONTEXT="ALL_FACES", PREF_PACK_IN_ONE=True, PREF_NEW_UVLAYER=False, PREF_BOX_DIV=12, PREF_MARGIN_DIV=0.12)

    bpy.ops.object.mode_set(mode="OBJECT")
    me.uv_layers.active = me.uv_layers[0]


def normalize_one(cfg: dict, cad_root: str, staging_root: str):
    part_id = cfg["part_id"]
    cad_dir = os.path.join(cad_root, part_id)
    audit_path = to_win_path(os.path.join(cad_dir, f"{part_id}_audit.json"))
    if not os.path.exists(audit_path):
        raise FileNotFoundError(f"Missing CAD audit: {audit_path}")
    audit = json.load(open(audit_path, encoding="utf-8"))

    bpy.ops.wm.read_factory_settings(use_empty=True)

    # Support both dict-form (`bodies: {name: {...}}`) and list-form (`bodies: [{name, stl_path, ...}]`)
    raw_bodies = audit["bodies"]
    body_list = []
    if isinstance(raw_bodies, dict):
        for bname, binfo in raw_bodies.items():
            body_list.append((bname, binfo["material_slot"], binfo["stl"]))
    else:
        for binfo in raw_bodies:
            body_list.append((binfo["name"], binfo["material_slot"], binfo["stl_path"]))

    imported_objs = []
    seen_slots = []
    for bname, slot_name, stl_linux in body_list:
        stl_path = to_win_path(stl_linux)
        bpy.ops.wm.stl_import(filepath=stl_path, global_scale=0.001)
        obj = bpy.context.active_object
        obj.name = bname
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        # Smooth shading with razor-sharp CAD creases preserved (EdgeSplit at 32 deg -> crisp speculars in Three.js!)
        bpy.ops.object.shade_smooth()
        es = obj.modifiers.new(name="SharpCreases", type="EDGE_SPLIT")
        es.use_edge_angle = True
        es.split_angle = math.radians(32.0)
        es.use_edge_sharp = True
        bpy.ops.object.modifier_apply(modifier=es.name)
        mat = get_or_create_material(slot_name)
        obj.data.materials.clear()
        obj.data.materials.append(mat)
        if slot_name not in seen_slots:
            seen_slots.append(slot_name)
        imported_objs.append(obj)

    # Join all bodies into single canonical LOD0 mesh named <part_id>
    bpy.ops.object.select_all(action="DESELECT")
    for o in imported_objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = imported_objs[0]
    if len(imported_objs) > 1:
        bpy.ops.object.join()
    lod0 = bpy.context.active_object
    lod0.name = part_id
    lod0.data.name = part_id
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Light merge ONLY on coplanar/nearly-coincident verts BEFORE edge split would be destructive;
    # keep sharp split normals intact! Just validate mesh data.
    lod0.data.validate(clean_customdata=False)

    has_livery = bool(cfg["paintable_slots"])
    unwrap_mesh(lod0, has_livery)
    lod0_tris = count_tris(lod0)

    # Create browser-ready LOD1 mesh named <part_id>_LOD1
    lod1 = lod0.copy()
    lod1.data = lod0.data.copy()
    lod1.name = f"{part_id}_LOD1"
    lod1.data.name = f"{part_id}_LOD1"
    bpy.context.scene.collection.objects.link(lod1)

    bpy.ops.object.select_all(action="DESELECT")
    lod1.select_set(True)
    bpy.context.view_layer.objects.active = lod1
    dec = lod1.modifiers.new(name="LOD1_Decimate", type="DECIMATE")
    dec.decimate_type = "COLLAPSE"
    dec.ratio = cfg["lod1_ratio"]
    dec.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=dec.name)
    lod1.data.validate(clean_customdata=False)
    lod1_tris = count_tris(lod1)

    # Compute exact world bounds from LOD0
    bpy.context.view_layer.update()
    pts = [lod0.matrix_world @ Vector(c) for c in lod0.bound_box]
    bmin = [round(min(p[i] for p in pts), 4) for i in range(3)]
    bmax = [round(max(p[i] for p in pts), 4) for i in range(3)]

    # Create lowercase SOCKET_* empties parented directly to LOD0
    for s in cfg["sockets"]:
        emp = bpy.data.objects.new(f"SOCKET_{s['name']}", None)
        emp.empty_display_type = "ARROWS"
        emp.empty_display_size = 0.12
        emp.parent = lod0
        emp.location = Vector(s["location"])
        rot_deg = s.get("rotation_deg", [0.0, 0.0, 0.0])
        emp.rotation_mode = "XYZ"
        emp.rotation_euler = tuple(math.radians(a) for a in rot_deg)
        bpy.context.scene.collection.objects.link(emp)

    # Export to staging/<part_id>/
    out_dir = to_win_path(os.path.join(staging_root, part_id))
    os.makedirs(out_dir, exist_ok=True)
    glb_path = os.path.join(out_dir, f"{part_id}.glb")

    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format="GLB",
        use_selection=False,
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
        export_texcoords=True,
        export_normals=True,
        export_extras=True,
    )

    # Build strict v1.0 contract JSON
    materials_list = []
    for slot in seen_slots:
        entry = {"slot": slot, "paintable": slot in cfg["paintable_slots"]}
        if slot in cfg["paintable_slots"]:
            entry["mask_channel"] = cfg["paintable_slots"][slot]
        materials_list.append(entry)

    uv_block = {
        "channel_count": 2 if has_livery else 1,
        "names": ["UV_Main", "UV_Livery"] if has_livery else ["UV_Main"],
    }
    if has_livery:
        uv_block["livery_channel"] = 1
        uv_block["livery_max_overlap"] = 0.02

    contract = {
        "contract_version": "1.0",
        "part_id": part_id,
        "version": cfg["version"],
        "category": cfg["category"],
        "description": cfg["description"],
        "source": {
            "kind": "cad",
            "file": audit.get("step") or audit.get("step_path") or f"tools/cad-factory/{part_id}.step",
            "spec_ref": cfg["spec_ref"],
            "placeholder": False,
        },
        "frame": {"units": "m", "up": "+Z", "forward": "+X"},
        "pivot": {"type": cfg["pivot_type"], "note": cfg["pivot_note"]},
        "bounds": {"min": bmin, "max": bmax, "tolerance_m": 0.005},
        "mass_kg": cfg["mass_kg"],
        "materials": materials_list,
        "uv": uv_block,
        "sockets": cfg["sockets"],
        "lods": {
            "strategy": "both",
            "levels": [
                {"level": 0, "max_triangles": int(math.ceil(lod0_tris * 1.05)) + 50, "screen_size": 1.0},
                {"level": 1, "max_triangles": int(math.ceil(lod1_tris * 1.10)) + 50, "screen_size": 0.35},
            ],
        },
    }
    if cfg["attaches_to"] is not None:
        contract["attaches_to"] = cfg["attaches_to"]

    contract_path = os.path.join(out_dir, f"{part_id}.part.json")
    with open(contract_path, "w", encoding="utf-8") as fh:
        json.dump(contract, fh, indent=2)

    manifest = {
        "part_id": part_id,
        "version": cfg["version"],
        "files": {
            f"{part_id}.glb": {"sha256": sha256_file(glb_path), "bytes": os.path.getsize(glb_path)},
            f"{part_id}.part.json": {"sha256": sha256_file(contract_path), "bytes": os.path.getsize(contract_path)},
        },
    }
    manifest_path = os.path.join(out_dir, f"{part_id}.manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, indent=2)

    print(
        f"[normalize] {part_id} v{cfg['version']} -> LOD0={lod0_tris:,} tris, LOD1={lod1_tris:,} tris, "
        f"bounds={bmin}..{bmax}, sockets={len(cfg['sockets'])}, livery_uv={has_livery}"
    )


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--cad-root", default="/tmp/f1_2026_cad")
    ap.add_argument("--staging-root", default="/tmp/f1_2026_staging")
    args = ap.parse_args(argv)

    for cfg in PARTS_CONFIG:
        normalize_one(cfg, args.cad_root, args.staging_root)


if __name__ == "__main__":
    main()
