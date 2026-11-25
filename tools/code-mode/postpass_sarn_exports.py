"""Deterministic Blender 5.2 post-pass for AI-generated vehicle GLB:
1. Auto-detects nose direction from airbox/rear-wing Z profile vs low front nose.
2. Welds split UV-seam vertices cleanly while preserving UVs and 4 PBR maps.
3. Scales to exact target length (5.277 m), centers X/Y, drops bottom to Z=0.
4. Decimates cleanly to ~100k triangles and exports:
   - <out_dir>/sarn_web_100k.glb   (+Y up, +Z forward in glTF 2.0, meters, pivot 0,0,0)
   - <out_dir>/sarn_ue5_100k.fbx   (+Z up, +X forward for UE 5.8, meters->cm, embedded PBR)
   - <out_dir>/sarn_print_200mm.stl (+Z up, 200.0 mm length, watertight solid via voxel remesh)
"""
import argparse
import json
import math
import os
import sys
import bpy
import bmesh
from mathutils import Vector, Matrix


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--glb", required=True)
    p.add_argument("--out-dir", required=True)
    p.add_argument("--report", required=True)
    p.add_argument("--target-length-m", type=float, default=5.277)
    p.add_argument("--target-tris", type=int, default=100000)
    p.add_argument("--print-length-mm", type=float, default=200.0)
    # Optional Factory_Mesh_Pipeline contract validation gate (backward-compatible: default None)
    p.add_argument("--validate-parts-dir", default=None,
                   help="Run Factory_Mesh_Pipeline part validator on this parts directory before post-pass")
    p.add_argument("--validate-assembly", default=None,
                   help="Assembly JSON to validate alongside --validate-parts-dir")
    return p.parse_args(argv)


def world_bounds(obj):
    bpy.context.view_layer.update()
    mw = obj.matrix_world
    pts = [mw @ v.co for v in obj.data.vertices]
    mins = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    maxs = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    return mins, maxs


def mesh_stats(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.transform(obj.matrix_world)
    tris = sum(max(1, len(f.verts) - 2) for f in bm.faces)
    verts = len(bm.verts)
    boundary = sum(1 for e in bm.edges if len(e.link_faces) == 1)
    non_manif = sum(1 for e in bm.edges if len(e.link_faces) > 2)
    visited = set()
    comps = 0
    for v in bm.verts:
        if v.index in visited:
            continue
        comps += 1
        stack = [v]
        visited.add(v.index)
        while stack:
            cur = stack.pop()
            for e in cur.link_edges:
                o = e.other_vert(cur)
                if o.index not in visited:
                    visited.add(o.index)
                    stack.append(o)
    bm.free()
    mins, maxs = world_bounds(obj)
    return {
        "triangles": tris,
        "vertices": verts,
        "boundary_edges": boundary,
        "non_manifold_edges": non_manif,
        "components": comps,
        "bounds_min": [round(mins.x, 4), round(mins.y, 4), round(mins.z, 4)],
        "bounds_max": [round(maxs.x, 4), round(maxs.y, 4), round(maxs.z, 4)],
        "extents_xyz": [round(maxs.x - mins.x, 4), round(maxs.y - mins.y, 4), round(maxs.z - mins.z, 4)],
    }


def detect_nose_sign_y(obj):
    """Compare average max-Z in the outer 25% of -Y vs +Y.
    On an F1 car, the front wing/nose is much lower than the rear wing."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.transform(obj.matrix_world)
    ys = [v.co.y for v in bm.verts]
    y_min, y_max = min(ys), max(ys)
    span = y_max - y_min
    neg_zs = [v.co.z for v in bm.verts if v.co.y < y_min + 0.22 * span]
    pos_zs = [v.co.z for v in bm.verts if v.co.y > y_max - 0.22 * span]
    bm.free()
    neg_top = sorted(neg_zs)[int(0.95 * len(neg_zs))] if neg_zs else 0.0
    pos_top = sorted(pos_zs)[int(0.95 * len(pos_zs))] if pos_zs else 0.0
    # Lower end is the nose!
    nose_is_neg_y = neg_top < pos_top
    return nose_is_neg_y, round(neg_top, 4), round(pos_top, 4)


def bake_and_apply_transform(obj, mat):
    obj.data.transform(mat)
    obj.matrix_world = Matrix.Identity(4)
    obj.data.update()
    bpy.context.view_layer.update()


def main():
    args = parse_args()
    os.makedirs(args.out_dir, exist_ok=True)

    # ── Optional Factory_Mesh_Pipeline part-validator gate ──────────────────
    # Runs before any mesh work so a contract failure stops the post-pass early.
    contract_validation = None
    if args.validate_parts_dir:
        import subprocess
        validator_py = os.path.join(
            os.path.dirname(os.path.abspath(__file__)),
            "..", "factory_mesh_pipeline", "contract", "part_validator.py",
        )
        val_report_path = os.path.join(args.out_dir, "_contract_validation.json")
        cmd = [sys.executable, validator_py,
               "--contracts-only",
               "--parts", args.validate_parts_dir,
               "--report", val_report_path]
        if args.validate_assembly:
            cmd += ["--assembly", args.validate_assembly]
        result = subprocess.run(cmd, capture_output=True, text=True)
        val_data = {}
        if os.path.exists(val_report_path):
            try:
                with open(val_report_path, encoding="utf-8") as fh:
                    val_data = json.load(fh)
            except Exception:
                pass
        contract_validation = {
            "exit_code": result.returncode,
            "passed":    val_data.get("passed", 0),
            "failed":    val_data.get("failed", 0),
        }
        if result.returncode != 0:
            raise SystemExit(
                f"[postpass] Factory_Mesh_Pipeline contract validation failed "
                f"({val_data.get('failed', '?')} part(s) failed). "
                f"See {val_report_path}"
            )

    bpy.ops.wm.read_factory_settings(use_empty=True)

    bpy.ops.import_scene.gltf(filepath=args.glb)
    mesh_objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not mesh_objs:
        raise RuntimeError("No meshes in input GLB")

    # Join into one clean vehicle object and bake transforms
    bpy.ops.object.select_all(action="DESELECT")
    for o in mesh_objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = mesh_objs[0]
    if len(mesh_objs) > 1:
        bpy.ops.object.join()
    car = bpy.context.view_layer.objects.active
    car.name = "SARN_Car_Master"

    # Clear parent and bake world transform into mesh data
    world_mat = car.matrix_world.copy()
    car.parent = None
    bake_and_apply_transform(car, world_mat)

    before_stats = mesh_stats(car)

    # 1. Align longest horizontal axis to Y (Blender standard -Y forward -> glTF +Z forward)
    mins, maxs = world_bounds(car)
    ext = maxs - mins
    if ext.x > ext.y:
        bake_and_apply_transform(car, Matrix.Rotation(math.radians(90.0), 4, "Z"))

    # 2. Ensure nose points toward -Y in Blender (which exports to +Z forward in glTF 2.0!)
    nose_is_neg_y, neg_top, pos_top = detect_nose_sign_y(car)
    rotated_180 = False
    if not nose_is_neg_y:
        bake_and_apply_transform(car, Matrix.Rotation(math.radians(180.0), 4, "Z"))
        rotated_180 = True

    # 3. Weld split UV-island vertices cleanly (preserves UV seams & attributes!)
    bm = bmesh.new()
    bm.from_mesh(car.data)
    verts_before_weld = len(bm.verts)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0002)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(car.data)
    bm.free()
    car.data.update()

    # 4. Scale to exact target length (5.277 m) and place bottom-center at (0, 0, 0)
    mins, maxs = world_bounds(car)
    cur_len = maxs.y - mins.y
    scale_factor = args.target_length_m / cur_len
    bake_and_apply_transform(car, Matrix.Scale(scale_factor, 4))

    mins, maxs = world_bounds(car)
    cx = 0.5 * (mins.x + maxs.x)
    cy = 0.5 * (mins.y + maxs.y)
    cz = mins.z
    bake_and_apply_transform(car, Matrix.Translation(Vector((-cx, -cy, -cz))))

    welded_stats = mesh_stats(car)

    # 5. Decimate cleanly to ~target_tris (preserving UVs and materials)
    if welded_stats["triangles"] > args.target_tris:
        ratio = max(0.25, min(0.98, args.target_tris / float(welded_stats["triangles"])))
        dec = car.modifiers.new(name="Decimate100k", type="DECIMATE")
        dec.decimate_type = "COLLAPSE"
        dec.ratio = ratio
        dec.use_collapse_triangulate = True
        bpy.ops.object.select_all(action="DESELECT")
        car.select_set(True)
        bpy.context.view_layer.objects.active = car
        bpy.ops.object.modifier_apply(modifier=dec.name)

    # Smooth shading with preserved normals
    for poly in car.data.polygons:
        poly.use_smooth = True

    web_stats = mesh_stats(car)

    # 6. Export Master Web GLB (+Y up, +Z forward in glTF 2.0, meters, pivot 0,0,0)
    glb_out = os.path.join(args.out_dir, "sarn_web_100k.glb")
    bpy.ops.object.select_all(action="DESELECT")
    car.select_set(True)
    bpy.context.view_layer.objects.active = car
    bpy.ops.export_scene.gltf(
        filepath=glb_out,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
        export_image_format="AUTO",
    )

    # 7. Export UE 5.8 FBX (+Z up, +X forward: rotate +90 deg around Z so -Y nose -> +X forward)
    fbx_out = os.path.join(args.out_dir, "sarn_ue5_100k.fbx")
    ue_car = car.copy()
    ue_car.data = car.data.copy()
    ue_car.name = "SK_SARN_Car_UE5"
    bpy.context.collection.objects.link(ue_car)
    bake_and_apply_transform(ue_car, Matrix.Rotation(math.radians(90.0), 4, "Z"))
    ue_stats = mesh_stats(ue_car)

    bpy.ops.object.select_all(action="DESELECT")
    ue_car.select_set(True)
    bpy.context.view_layer.objects.active = ue_car
    bpy.ops.export_scene.fbx(
        filepath=fbx_out,
        use_selection=True,
        axis_forward="X",
        axis_up="Z",
        apply_scale_options="FBX_SCALE_ALL",
        object_types={"MESH"},
        mesh_smooth_type="FACE",
        path_mode="COPY",
        embed_textures=True,
    )
    bpy.data.objects.remove(ue_car, do_unlink=True)

    # 8. Export Watertight Print-Scale STL (200.0 mm length, +Z up, Z=0 base, voxel-remeshed manifold solid)
    stl_out = os.path.join(args.out_dir, "sarn_print_200mm.stl")
    pr_car = car.copy()
    pr_car.data = car.data.copy()
    pr_car.name = "SARN_Car_Print_200mm"
    bpy.context.collection.objects.link(pr_car)
    # Scale meters (5.277 m) -> 200.0 units (millimeters in STL)
    mm_scale = args.print_length_mm / args.target_length_m
    bake_and_apply_transform(pr_car, Matrix.Scale(mm_scale, 4))

    # Voxel remesh at 0.50 mm for guaranteed watertightness, then dissolve any degenerate faces
    rem = pr_car.modifiers.new(name="PrintVoxelSolid", type="REMESH")
    rem.mode = "VOXEL"
    rem.voxel_size = 0.50
    rem.adaptivity = 0.02
    rem.use_smooth_shade = False
    bpy.ops.object.select_all(action="DESELECT")
    pr_car.select_set(True)
    bpy.context.view_layer.objects.active = pr_car
    bpy.ops.object.modifier_apply(modifier=rem.name)

    # Keep only the largest connected watertight component + remove degenerate zero-area faces
    pbm = bmesh.new()
    pbm.from_mesh(pr_car.data)
    bmesh.ops.dissolve_degenerate(pbm, dist=0.01, edges=pbm.edges)
    bmesh.ops.triangulate(pbm, faces=pbm.faces)
    bmesh.ops.recalc_face_normals(pbm, faces=pbm.faces)
    pbm.verts.ensure_lookup_table()
    visited = set()
    islands = []
    for v in pbm.verts:
        if v.index in visited:
            continue
        island = []
        stack = [v]
        visited.add(v.index)
        while stack:
            cur = stack.pop()
            island.append(cur)
            for e in cur.link_edges:
                o = e.other_vert(cur)
                if o.index not in visited:
                    visited.add(o.index)
                    stack.append(o)
        islands.append(island)
    if len(islands) > 1:
        islands.sort(key=len, reverse=True)
        drop_verts = [v for isl in islands[1:] for v in isl]
        bmesh.ops.delete(pbm, geom=drop_verts, context="VERTS")
    pbm.to_mesh(pr_car.data)
    pbm.free()
    pr_car.data.update()

    # Drop exact print base to Z=0 after remesh
    pmins, pmaxs = world_bounds(pr_car)
    bake_and_apply_transform(
        pr_car,
        Matrix.Translation(Vector((-0.5 * (pmins.x + pmaxs.x), -0.5 * (pmins.y + pmaxs.y), -pmins.z))),
    )
    stl_stats = mesh_stats(pr_car)

    bpy.ops.object.select_all(action="DESELECT")
    pr_car.select_set(True)
    bpy.context.view_layer.objects.active = pr_car
    bpy.ops.wm.stl_export(filepath=stl_out, export_selected_objects=True, ascii_format=False)
    bpy.data.objects.remove(pr_car, do_unlink=True)

    report = {
        "input_glb": args.glb,
        "orientation": {
            "nose_detected_neg_y_before_flip": nose_is_neg_y,
            "neg_y_top_z": neg_top,
            "pos_y_top_z": pos_top,
            "rotated_180_to_align_nose": rotated_180,
            "web_glb_convention": "+Y up, +Z forward (glTF 2.0), meters, bottom-center pivot",
            "ue5_fbx_convention": "+Z up, +X forward (UE 5.8), embedded PBR, bottom-center pivot",
            "print_stl_convention": "+Z up, 200.0 mm length, watertight voxel solid (0.45 mm)",
        },
        "before_weld": before_stats,
        "after_weld_scaled": welded_stats,
        "web_glb_100k": {**web_stats, "path": glb_out, "bytes": os.path.getsize(glb_out)},
        "ue5_fbx_100k": {**ue_stats, "path": fbx_out, "bytes": os.path.getsize(fbx_out)},
        "print_stl_200mm": {**stl_stats, "path": stl_out, "bytes": os.path.getsize(stl_out)},
    }
    if contract_validation is not None:
        report["contract_validation"] = contract_validation
    with open(args.report, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    print("POSTPASS_OK", args.report)


if __name__ == "__main__":
    main()
