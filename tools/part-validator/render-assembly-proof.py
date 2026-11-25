#!/usr/bin/env python3
"""
render-assembly-proof.py  —  CPU-safe 1280×720 socket-assembled car render (Blender 5.2)

Invoked headless:
  blender.exe --background --factory-startup --python-exit-code 1
              --python render-assembly-proof.py --
              --parts  <parts_dir>
              --assembly <ASM_*.json>
              --out    <output.png>

Args are Windows-style paths when launched via Windows blender.exe from WSL
(wslpath -w was applied by validate-parts.sh / live_demo.sh before passing here).

Engine: BLENDER_WORKBENCH with RANDOM color_type — CPU-only, no CUDA required,
produces a vivid non-blank render regardless of material texture content.
"""

import sys
import os
import json
import math
import glob
import argparse

import bpy
from mathutils import Matrix, Vector

# ---------------------------------------------------------------------------
# Arg parsing (Blender passes everything after "--" as script args)
# ---------------------------------------------------------------------------

def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    ap = argparse.ArgumentParser(description="Render socket-assembled car proof image")
    ap.add_argument("--parts",    required=True,
                    help="Directory containing part meshes (.glb/.fbx) and contracts (.part.json)")
    ap.add_argument("--assembly", required=True,
                    help="Assembly contract JSON file (ASM_*.json)")
    ap.add_argument("--out",      required=True,
                    help="Output PNG path (must be writable from this OS)")
    return ap.parse_args(argv)


# ---------------------------------------------------------------------------
# Scene helpers
# ---------------------------------------------------------------------------

MESH_EXT = (".glb", ".gltf", ".fbx", ".blend")


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def find_mesh_file(parts_dir, part_id):
    # Handle both / and \ separators (Windows paths from wslpath)
    parts_dir = parts_dir.replace("\\", os.sep)
    for ext in MESH_EXT:
        p = os.path.join(parts_dir, part_id + ext)
        if os.path.exists(p):
            return p
    return None


def do_import(mesh_path):
    ext = os.path.splitext(mesh_path)[1].lower()
    if ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=mesh_path)
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=mesh_path)
    elif ext == ".blend":
        bpy.ops.wm.open_mainfile(filepath=mesh_path)


# ---------------------------------------------------------------------------
# Socket transform math (matches nodrone_part_validator.py conventions)
# ---------------------------------------------------------------------------

def euler_to_matrix4(rot_deg):
    """Blender 'XYZ' Euler: M = Rz @ Ry @ Rx (matches Blender's default order)."""
    x, y, z = (math.radians(a) for a in rot_deg)
    return (Matrix.Rotation(z, 4, "Z")
            @ Matrix.Rotation(y, 4, "Y")
            @ Matrix.Rotation(x, 4, "X"))


def socket_matrix(sock):
    """4x4 matrix from a socket definition {"location": [...], "rotation_deg": [...]}."""
    rot = euler_to_matrix4(sock.get("rotation_deg", [0.0, 0.0, 0.0]))
    rot.translation = Vector(sock["location"])
    return rot


def solve_world_matrices(asm, library):
    """Return {instance_name: Matrix4x4} for every part in the assembly."""
    inst = {p["instance"]: p for p in asm["parts"]}
    world = {}

    def solve(name, depth=0):
        if name in world:
            return world[name]
        if depth > 20:                        # cycle guard
            return Matrix.Identity(4)
        p = inst[name]
        contract = library[p["part_id"]]
        if "parent" not in p:
            world[name] = Matrix.Identity(4)
        else:
            pw = solve(p["parent"]["instance"], depth + 1)
            pc = library[inst[p["parent"]["instance"]]["part_id"]]
            sp_def = next(s for s in pc["sockets"] if s["name"] == p["parent"]["socket"])
            cs_name = (p.get("child_socket")
                       or contract.get("attaches_to", {}).get("via_socket"))
            sc_def = next(s for s in contract["sockets"] if s["name"] == cs_name)
            world[name] = pw @ socket_matrix(sp_def) @ socket_matrix(sc_def).inverted()
        return world[name]

    for name in inst:
        solve(name)
    return inst, world


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main():
    args = parse_args()

    # Normalize paths (Windows blender.exe may pass backslashes)
    parts_dir  = args.parts.replace("\\", os.sep) if os.sep == "/" else args.parts
    asm_path   = args.assembly.replace("\\", os.sep) if os.sep == "/" else args.assembly
    out_path   = args.out

    # Ensure output directory exists
    out_dir = os.path.dirname(os.path.abspath(out_path))
    os.makedirs(out_dir, exist_ok=True)

    clear_scene()

    # ── Load assembly & part contracts ───────────────────────────────────────
    with open(asm_path, encoding="utf-8") as fh:
        asm = json.load(fh)

    # Discover part contracts from the parts directory
    library = {}
    contract_glob = os.path.join(parts_dir, "*.part.json")
    for cp in glob.glob(contract_glob):
        try:
            c = json.load(open(cp, encoding="utf-8"))
            library[c["part_id"]] = c
        except Exception as exc:
            print(f"[render-proof] WARNING: could not load {cp}: {exc}")

    if not library:
        print(f"[render-proof] ERROR: no part contracts found in {parts_dir}", file=sys.stderr)
        sys.exit(1)

    inst, world_mats = solve_world_matrices(asm, library)

    # ── Import & place every part instance ───────────────────────────────────
    all_mesh_objects = []

    for inst_name, p_data in inst.items():
        part_id   = p_data["part_id"]
        mesh_path = find_mesh_file(parts_dir, part_id)
        if not mesh_path:
            print(f"[render-proof] WARNING: no mesh file for {part_id}, skipping {inst_name}")
            continue

        # Snapshot scene before import
        before_names = {o.name for o in bpy.context.scene.objects}

        try:
            do_import(mesh_path)
        except Exception as exc:
            print(f"[render-proof] WARNING: import failed for {mesh_path}: {exc}")
            continue

        after_names = {o.name for o in bpy.context.scene.objects}
        new_names   = after_names - before_names
        new_objects = [bpy.context.scene.objects[n] for n in new_names]

        W = world_mats[inst_name]

        for obj in new_objects:
            if obj.type == "MESH":
                # Parent may carry a local transform; apply world on top
                obj.matrix_world = W @ obj.matrix_world
                # Rename so the render viewport shows meaningful names
                obj.name = f"{inst_name}::{obj.name}"
                all_mesh_objects.append(obj)
            elif obj.type == "EMPTY" and obj.name.startswith("SOCKET_"):
                obj.hide_render = True        # hide socket empties from render
            elif obj.type in ("CAMERA", "LIGHT", "ARMATURE"):
                # Remove any cameras/lights/rigs imported from the asset
                bpy.data.objects.remove(obj, do_unlink=True)

    if not all_mesh_objects:
        print("[render-proof] ERROR: no mesh objects were imported", file=sys.stderr)
        sys.exit(1)

    print(f"[render-proof] Imported {len(all_mesh_objects)} mesh object(s) for {len(inst)} instances")

    # ── Compute assembled bounding box ───────────────────────────────────────
    bpy.context.view_layer.update()
    inf = 1e18
    b_min = Vector(( inf,  inf,  inf))
    b_max = Vector((-inf, -inf, -inf))

    for obj in all_mesh_objects:
        for corner in obj.bound_box:   # 8 corners in local space
            world_co = obj.matrix_world @ Vector(corner)
            b_min.x = min(b_min.x, world_co.x)
            b_min.y = min(b_min.y, world_co.y)
            b_min.z = min(b_min.z, world_co.z)
            b_max.x = max(b_max.x, world_co.x)
            b_max.y = max(b_max.y, world_co.y)
            b_max.z = max(b_max.z, world_co.z)

    center = (b_min + b_max) * 0.5
    extent = max(b_max.x - b_min.x,
                 b_max.y - b_min.y,
                 b_max.z - b_min.z)
    if extent < 0.001:
        extent = 1.0   # fallback for degenerate bounds

    bmin_s = "[" + ", ".join(f"{v:.4f}" for v in b_min) + "]"
    bmax_s = "[" + ", ".join(f"{v:.4f}" for v in b_max) + "]"
    print(f"[render-proof] Assembly bounds: {bmin_s} .. {bmax_s}, extent={extent:.3f} m")

    # ── Camera: 3/4 studio automotive angle ──────────────────────────────────
    scene = bpy.context.scene
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100

    cam_dist  = extent * 1.9
    angle_h   = math.radians(40.0)   # horizontal (from +X axis)
    angle_v   = math.radians(28.0)   # elevation

    cam_pos = Vector((
        center.x + cam_dist * math.cos(angle_v) * math.cos(angle_h),
        center.y - cam_dist * math.cos(angle_v) * math.sin(angle_h),
        center.z + cam_dist * math.sin(angle_v),
    ))

    cam_data = bpy.data.cameras.new("ProofCam")
    cam_data.lens = 50.0            # 50 mm — natural automotive FOV
    cam_obj  = bpy.data.objects.new("ProofCam", cam_data)
    scene.collection.objects.link(cam_obj)
    cam_obj.location = cam_pos

    # Point camera at center of assembled car
    direction   = center - cam_pos
    rot_quat    = direction.to_track_quat("-Z", "Y")  # -Z is Blender camera's view axis
    cam_obj.rotation_euler = rot_quat.to_euler()
    scene.camera = cam_obj

    # ── CPU-safe render engine: BLENDER_WORKBENCH ─────────────────────────────
    # Workbench is always available, never requires CUDA / GPU, and renders quickly.
    # RANDOM color_type assigns vivid random colors per object — guaranteed non-blank
    # output regardless of whether the imported meshes have color materials.
    scene.render.engine = "BLENDER_WORKBENCH"

    shading = scene.display.shading
    shading.light               = "STUDIO"
    shading.color_type          = "RANDOM"
    shading.show_specular_highlight = True
    shading.background_type     = "VIEWPORT"
    shading.background_color    = (0.12, 0.12, 0.14)   # dark studio grey

    # Output settings
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode  = "RGB"
    scene.render.image_settings.color_depth = "8"
    scene.render.filepath = out_path

    # ── Render ────────────────────────────────────────────────────────────────
    print(f"[render-proof] Rendering 1280×720 PNG to: {out_path}")
    bpy.ops.render.render(write_still=True)

    # Verify output file was written
    # On Windows blender.exe the out_path is a Windows path; check with os.path
    if not os.path.exists(out_path):
        print(f"[render-proof] ERROR: render did not produce {out_path}", file=sys.stderr)
        sys.exit(1)

    size = os.path.getsize(out_path)
    print(f"[render-proof] Done — {size} bytes written to {out_path}")


if __name__ == "__main__":
    main()
