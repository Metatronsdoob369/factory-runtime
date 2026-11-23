"""Headless Blender 5.2 verifier + 4-view studio renderer for SARN+ GLB AC01-AC12 checks."""
import argparse
import json
import math
import os
import sys
import bpy
import bmesh
from mathutils import Vector


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--glb", required=True)
    p.add_argument("--out-dir", required=True)
    p.add_argument("--report", required=True)
    p.add_argument("--ref-side", default="")
    return p.parse_args(argv)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def mesh_bounds_world(objs):
    mins = Vector((1e18, 1e18, 1e18))
    maxs = Vector((-1e18, -1e18, -1e18))
    for obj in objs:
        for corner in obj.bound_box:
            w = obj.matrix_world @ Vector(corner)
            mins.x = min(mins.x, w.x)
            mins.y = min(mins.y, w.y)
            mins.z = min(mins.z, w.z)
            maxs.x = max(maxs.x, w.x)
            maxs.y = max(maxs.y, w.y)
            maxs.z = max(maxs.z, w.z)
    return mins, maxs


def inspect_pbr_and_topology(objs):
    total_tris = 0
    total_verts = 0
    non_manifold = 0
    boundary_edges = 0
    components = 0
    floor_pancake_faces = 0
    pbr_maps = set()

    mins, maxs = mesh_bounds_world(objs)
    min_z = mins.z

    for obj in objs:
        # Inspect materials for PBR channels
        for mat in obj.data.materials:
            if not mat or not mat.use_nodes or not mat.node_tree:
                continue
            for node in mat.node_tree.nodes:
                if node.type == "BSDF_PRINCIPLED":
                    for inp_name, label in [
                        ("Base Color", "baseColor"),
                        ("Roughness", "roughness"),
                        ("Metallic", "metallic"),
                        ("Normal", "normal"),
                    ]:
                        sock = node.inputs.get(inp_name)
                        if sock and sock.is_linked:
                            pbr_maps.add(label)

        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bm.transform(obj.matrix_world)
        total_verts += len(bm.verts)
        for f in bm.faces:
            total_tris += max(1, len(f.verts) - 2)
            # Check for thin horizontal floor pancake right at min_z
            if abs(f.normal.z) > 0.98 and abs(f.calc_center_median().z - min_z) < 0.005 and f.calc_area() > 0.2:
                floor_pancake_faces += 1
        for e in bm.edges:
            if len(e.link_faces) == 1:
                boundary_edges += 1
            elif len(e.link_faces) > 2:
                non_manifold += 1

        # Connected components count
        visited = set()
        for v in bm.verts:
            if v.index in visited:
                continue
            components += 1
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

    return {
        "triangles": total_tris,
        "vertices": total_verts,
        "non_manifold_edges": non_manifold,
        "boundary_edges": boundary_edges,
        "components": components,
        "floor_pancake_faces": floor_pancake_faces,
        "pbr_maps_found": sorted(pbr_maps),
        "raw_bounds_min": [round(mins.x, 4), round(mins.y, 4), round(mins.z, 4)],
        "raw_bounds_max": [round(maxs.x, 4), round(maxs.y, 4), round(maxs.z, 4)],
        "raw_extents_xyz": [
            round(maxs.x - mins.x, 4),
            round(maxs.y - mins.y, 4),
            round(maxs.z - mins.z, 4),
        ],
    }


def setup_studio(center, size):
    scene = bpy.context.scene
    # Prefer EEVEE Next / EEVEE for fast crisp PBR studio inspection
    for eng in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE", "CYCLES"):
        try:
            scene.render.engine = eng
            break
        except TypeError:
            continue

    scene.render.resolution_x = 1040
    scene.render.resolution_y = 680
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX" if "AgX" in [i.identifier for i in scene.view_settings.bl_rna.properties["view_transform"].enum_items] else "Standard"
    scene.view_settings.exposure = 0.25

    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs[0].default_value = (0.86, 0.86, 0.87, 1.0)
    bg.inputs[1].default_value = 0.85

    # Clean 3-point soft studio lights
    d = max(size.x, size.y, size.z) * 2.2
    lights = [
        ("Key", "AREA", (center.x + d * 0.8, center.y - d * 0.9, center.z + d * 0.9), 260 * (d ** 2) * 0.15, d * 0.8),
        ("Fill", "AREA", (center.x - d * 0.9, center.y - d * 0.5, center.z + d * 0.6), 140 * (d ** 2) * 0.15, d * 1.1),
        ("Rim", "AREA", (center.x, center.y + d * 1.1, center.z + d * 0.8), 180 * (d ** 2) * 0.15, d * 0.9),
    ]
    for name, ltype, loc, energy, lsize in lights:
        ld = bpy.data.lights.new(name, type=ltype)
        ld.energy = energy
        if ltype == "AREA":
            ld.size = lsize
        lo = bpy.data.objects.new(name, ld)
        bpy.context.collection.objects.link(lo)
        lo.location = loc
        direction = center - Vector(loc)
        lo.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()

    cam_data = bpy.data.cameras.new("Cam")
    cam_obj = bpy.data.objects.new("Cam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj
    return cam_obj


def point_camera(cam_obj, loc, target, ortho=False, ortho_scale=6.0, lens=50.0):
    cam_obj.location = Vector(loc)
    direction = Vector(target) - Vector(loc)
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    cam_obj.data.type = "ORTHO" if ortho else "PERSP"
    if ortho:
        cam_obj.data.ortho_scale = ortho_scale
    else:
        cam_obj.data.lens = lens


def main():
    args = parse_args()
    os.makedirs(args.out_dir, exist_ok=True)
    clear_scene()

    bpy.ops.import_scene.gltf(filepath=args.glb)
    mesh_objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not mesh_objs:
        raise RuntimeError("No mesh objects imported from GLB")

    report = inspect_pbr_and_topology(mesh_objs)

    mins, maxs = mesh_bounds_world(mesh_objs)
    center = (mins + maxs) * 0.5
    size = maxs - mins

    # Determine which horizontal axis is the car's length axis (longest horizontal extent)
    long_is_y = size.y >= size.x
    L = max(size.x, size.y)
    W = min(size.x, size.y)
    H = size.z
    report["inferred_length_axis_blender"] = "Y" if long_is_y else "X"
    report["aspect_L_W_H"] = [round(L, 4), round(W, 4), round(H, 4)]
    report["ratio_L_over_W"] = round(L / W, 3) if W > 0 else 0
    report["ratio_L_over_H"] = round(L / H, 3) if H > 0 else 0
    report["target_ratio_L_over_W"] = round(5.277 / 1.963, 3)
    report["target_ratio_L_over_H"] = round(5.277 / 1.162, 3)

    cam = setup_studio(center, size)
    dist = L * 1.45

    if long_is_y:
        # Length along Y, Width along X, Height along Z
        views = [
            ("glb_front_3q.png", (center.x - dist * 0.72, center.y - dist * 0.85, center.z + dist * 0.36), False, 0, 52),
            ("glb_side.png", (center.x + dist * 1.4, center.y, center.z), True, L * 1.18, 50),
            ("glb_top.png", (center.x, center.y, center.z + dist * 1.6), True, L * 1.22, 50),
            ("glb_rear_3q.png", (center.x + dist * 0.72, center.y + dist * 0.85, center.z + dist * 0.34), False, 0, 52),
        ]
    else:
        # Length along X, Width along Y, Height along Z
        views = [
            ("glb_front_3q.png", (center.x + dist * 0.85, center.y - dist * 0.72, center.z + dist * 0.36), False, 0, 52),
            ("glb_side.png", (center.x, center.y - dist * 1.4, center.z), True, L * 1.18, 50),
            ("glb_top.png", (center.x, center.y, center.z + dist * 1.6), True, L * 1.22, 50),
            ("glb_rear_3q.png", (center.x - dist * 0.85, center.y + dist * 0.72, center.z + dist * 0.34), False, 0, 52),
        ]

    rendered = []
    for fname, loc, ortho, oscale, lens in views:
        point_camera(cam, loc, center, ortho=ortho, ortho_scale=oscale, lens=lens)
        out_fp = os.path.join(args.out_dir, fname)
        bpy.context.scene.render.filepath = out_fp
        bpy.ops.render.render(write_still=True)
        rendered.append(out_fp)

    report["rendered_views"] = rendered
    with open(args.report, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    print("VERIFY_OK", args.report)


if __name__ == "__main__":
    main()
