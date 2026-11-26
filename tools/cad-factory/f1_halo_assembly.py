"""
CAD WORK ORDER: PART-HALO-2026 (SARN+ / Factory_Mesh_Pipeline)
2026 FIA Grade-5 Titanium Cockpit Halo (SM_Halo):
  - BodyA_HaloFairing  (M_Livery_Primary) : Swept central aero pillar + sculpted cockpit hoop fairing
  - BodyB_TiMounts     (M_Titanium)       : Front & rear chassis mounting clevises

Engine: CadQuery 2.8.0 (OpenCASCADE 7.9.3)
Coordinate System: +X Forward, +Y Left, +Z Up. Units: mm.
Origin (0, 0, 0) = SOCKET_mount at front cockpit bulkhead (world X=+480, Y=0, Z=+600 mm).
"""

import argparse
import json
import math
import os
import time
import cadquery as cq

PARAMS = {
    "hoop_half_w": 258.0,
    "hoop_len": 820.0,
    "crown_z": 215.0,
    "tube_rx": 24.0,
    "tube_rz": 20.0,
}


def sweep_oval_along_path(pts_3d, rx: float, rz: float) -> cq.Workplane:
    """Sweep an aerodynamic elliptical tube cleanly along a 3D spline."""
    path_wire = cq.Workplane("XY").spline(pts_3d).val()
    # Tangent at start point
    p0, p1 = pts_3d[0], pts_3d[1]
    dx, dy, dz = p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]
    n = math.sqrt(dx * dx + dy * dy + dz * dz)
    tang = (dx / n, dy / n, dz / n)
    ref = (0.0, 0.0, 1.0) if abs(tang[2]) < 0.9 else (1.0, 0.0, 0.0)
    ux = ref[1] * tang[2] - ref[2] * tang[1]
    uy = ref[2] * tang[0] - ref[0] * tang[2]
    uz = ref[0] * tang[1] - ref[1] * tang[0]
    un = math.sqrt(ux * ux + uy * uy + uz * uz)
    pl = cq.Plane(origin=p0, xDir=(ux / un, uy / un, uz / un), normal=tang)
    section = cq.Workplane(pl).ellipse(rx, rz)
    return section.sweep(cq.Workplane("XY").newObject([path_wire]), isFrenet=False)


def build_body_a_halo_fairing(p: dict) -> cq.Workplane:
    hw = p["hoop_half_w"]
    hl = p["hoop_len"]
    cz = p["crown_z"]

    # Swept front central pillar rising from SOCKET_mount (0, 0, 0) up & back to apex
    pillar_pts = [
        (   0.0, 0.0,   0.0),
        ( -75.0, 0.0, cz * 0.58),
        (-165.0, 0.0, cz),
    ]
    pillar = sweep_oval_along_path(pillar_pts, 17.0, 28.0)

    # Full continuous U-shaped titanium halo hoop from left rear clevis around apex to right rear clevis
    hoop_pts = [
        (-hl,         hw,        12.0),
        (-hl * 0.78,  hw + 10.0, cz * 0.65),
        (-hl * 0.45,  hw * 0.88, cz * 0.98),
        (-165.0,      0.0,       cz),
        (-hl * 0.45, -hw * 0.88, cz * 0.98),
        (-hl * 0.78, -(hw + 10.0), cz * 0.65),
        (-hl,        -hw,        12.0),
    ]
    hoop = sweep_oval_along_path(hoop_pts, p["tube_rx"], p["tube_rz"])
    return hoop.union(pillar)


def build_body_b_mounts(p: dict) -> cq.Workplane:
    hw = p["hoop_half_w"]
    hl = p["hoop_len"]
    # Front central bulkhead clevis at (0,0,0)
    front_clevis = (
        cq.Workplane("XY")
        .workplane(offset=-18.0)
        .box(76.0, 48.0, 44.0, centered=(True, True, False))
    )
    out = front_clevis
    for side in (1.0, -1.0):
        rear_clevis = (
            cq.Workplane("XY")
            .workplane(offset=-16.0)
            .center(-hl, side * hw)
            .box(72.0, 48.0, 42.0, centered=(True, True, False))
        )
        out = out.union(rear_clevis)
    return out


def build_all(params: dict, out_dir: str):
    t0 = time.time()
    os.makedirs(out_dir, exist_ok=True)
    part_id = "SM_Halo"

    bodies = [
        ("BodyA_HaloFairing", "M_Livery_Primary", build_body_a_halo_fairing(params)),
        ("BodyB_TiMounts",    "M_Titanium",       build_body_b_mounts(params)),
    ]

    assy = cq.Assembly(name=part_id)
    audit = {"part_id": part_id, "params": params, "bodies": {}}

    for name, mat, wp in bodies:
        shape = wp.val()
        solids = shape.Solids()
        valid = bool(shape.isValid()) and len(solids) >= 1 and all(s.isValid() and s.Volume() > 0 for s in solids)
        bb = shape.BoundingBox()
        vol = sum(s.Volume() for s in solids)
        if not valid:
            raise RuntimeError(f"Invalid CAD solid in {part_id}/{name}")
        assy.add(wp, name=name)
        stl_path = os.path.join(out_dir, f"{part_id}_{name}.stl")
        cq.exporters.export(wp, stl_path, tolerance=0.15, angularTolerance=0.15)
        audit["bodies"][name] = {
            "material_slot": mat,
            "solids": len(solids),
            "valid": valid,
            "volume_mm3": round(vol, 2),
            "bbox_mm": {
                "min": [round(bb.xmin, 2), round(bb.ymin, 2), round(bb.zmin, 2)],
                "max": [round(bb.xmax, 2), round(bb.ymax, 2), round(bb.zmax, 2)],
            },
            "stl": stl_path,
        }

    step_path = os.path.join(out_dir, f"{part_id}.step")
    assy.export(step_path)
    audit["step"] = step_path
    audit["elapsed_s"] = round(time.time() - t0, 2)

    with open(os.path.join(out_dir, f"{part_id}_audit.json"), "w", encoding="utf-8") as fh:
        json.dump(audit, fh, indent=2)
    print(f"[cad-factory] {part_id} built in {audit['elapsed_s']}s -> {out_dir}")
    return audit


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="/tmp/f1_2026_cad/SM_Halo")
    args = ap.parse_args()
    build_all(PARAMS, args.out)
