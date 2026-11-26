"""
CAD WORK ORDER: PART-FRONTWING-2026 (SARN+ / Factory_Mesh_Pipeline)
2026 FIA F1 Active-Aero Front Wing (SM_FrontWing):
  - BodyA_Mainplane    (M_Carbon_Exposed) : Swept spoon-profile carbon mainplane
  - BodyB_UpperFlaps   (M_Livery_Accent)  : Dual slotted adjustable active-aero upper flaps
  - BodyC_Endplates    (M_Livery_Primary) : Sculpted curved outer endplates with diveplane strakes
  - BodyD_NosePylons   (M_Carbon_Exposed) : Twin structural mounting pylons rising to SOCKET_mount

Engine: CadQuery 2.8.0 (OpenCASCADE 7.9.3)
Coordinate System: +X Forward, +Y Left, +Z Up. Units: mm.
Origin (0, 0, 0) = SOCKET_mount on nose tip (world X=+2320, Y=0, Z=+210 mm).
"""

import argparse
import json
import math
import os
import time
import cadquery as cq

PARAMS = {
    "half_span": 880.0,          # 1760mm total width (2026 narrower FIA spec <= 1800mm)
    "mainplane_z": -132.0,       # World Z = 210 - 132 = 78mm ground clearance
    "sweep_back": 155.0,         # Arrowhead sweep from center to tip
    "pylon_y": 62.0,             # Half-spacing of twin nose pylons
}


def plane_y_zup(y_pos: float) -> cq.Plane:
    """Plane at y_pos with local x = +X (forward), local y = +Z (up), normal = -Y."""
    return cq.Plane(origin=(0.0, y_pos, 0.0), xDir=(1.0, 0.0, 0.0), normal=(0.0, -1.0, 0.0))


def airfoil_pts(x_le: float, z_le: float, chord: float, thick: float, aoa_deg: float, camber: float = 0.06):
    """Smooth closed cambered NACA-style inverted downforce airfoil in (X, Z) coords."""
    aoa = math.radians(aoa_deg)
    ca, sa = math.cos(aoa), math.sin(aoa)

    def to_xz(u, w):
        # u=0 at leading edge (+X), u=1 at trailing edge (-X)
        lx = -u * chord
        lz = w * chord
        rx = x_le + lx * ca - lz * sa
        rz = z_le + lx * sa + lz * ca
        return (rx, rz)

    pts = []
    # Upper surface LE -> TE
    for u in (0.0, 0.08, 0.22, 0.45, 0.72, 1.0):
        yt = 5.0 * (thick / chord) * (0.2969 * math.sqrt(max(u, 1e-6)) - 0.1260 * u - 0.3516 * u * u + 0.2843 * u**3 - 0.1015 * u**4)
        yc = -camber * 4.0 * u * (1.0 - u)  # inverted camber for downforce
        pts.append(to_xz(u, yc + yt))
    # Lower surface TE -> LE (skipping endpoints)
    for u in (0.72, 0.45, 0.22, 0.08):
        yt = 5.0 * (thick / chord) * (0.2969 * math.sqrt(max(u, 1e-6)) - 0.1260 * u - 0.3516 * u * u + 0.2843 * u**3 - 0.1015 * u**4)
        yc = -camber * 4.0 * u * (1.0 - u)
        pts.append(to_xz(u, yc - yt))
    return pts


def loft_wing_element(stations):
    wires = []
    for y_pos, pts in stations:
        w = cq.Workplane(plane_y_zup(y_pos)).spline(pts, includeCurrent=False).close().val()
        wires.append(w)
    return cq.Workplane("XY").newObject([cq.Solid.makeLoft(wires, ruled=False)])


def build_body_a_mainplane(p: dict) -> cq.Workplane:
    hs = p["half_span"]
    mz = p["mainplane_z"]
    sw = p["sweep_back"]
    # Spoon-shaped mainplane: lower at center, lifted slightly outboard, swept back toward tips
    ys = [-hs, -hs * 0.65, -hs * 0.25, 0.0, hs * 0.25, hs * 0.65, hs]
    stations = []
    for y in ys:
        t = abs(y) / hs
        x_le = 335.0 - sw * (t ** 1.35)
        z_le = mz + 24.0 * (t ** 1.6)
        chord = 240.0 - 45.0 * t
        stations.append((y, airfoil_pts(x_le, z_le, chord, 26.0, aoa_deg=-5.0 - 4.0 * t, camber=0.05)))
    return loft_wing_element(stations)


def build_body_b_upper_flaps(p: dict) -> cq.Workplane:
    hs = p["half_span"] - 14.0
    mz = p["mainplane_z"]
    sw = p["sweep_back"]
    ys = [-hs, -hs * 0.65, -hs * 0.25, 0.0, hs * 0.25, hs * 0.65, hs]

    # Flap 1 (mid element)
    s1 = []
    for y in ys:
        t = abs(y) / hs
        x_le = 155.0 - sw * 0.85 * (t ** 1.3)
        z_le = mz + 42.0 + 28.0 * (t ** 1.4)
        chord = 155.0 - 25.0 * t
        s1.append((y, airfoil_pts(x_le, z_le, chord, 16.0, aoa_deg=-15.0 - 5.0 * t, camber=0.07)))
    flap1 = loft_wing_element(s1)

    # Flap 2 (top trailing active-aero element)
    s2 = []
    for y in ys:
        t = abs(y) / hs
        x_le = 45.0 - sw * 0.72 * (t ** 1.25)
        z_le = mz + 92.0 + 30.0 * (t ** 1.3)
        chord = 128.0 - 18.0 * t
        s2.append((y, airfoil_pts(x_le, z_le, chord, 14.0, aoa_deg=-24.0 - 6.0 * t, camber=0.08)))
    flap2 = loft_wing_element(s2)

    return flap1.union(flap2)


def build_body_c_endplates(p: dict) -> cq.Workplane:
    hs = p["half_span"]
    mz = p["mainplane_z"]
    endplates = None
    for side in (1.0, -1.0):
        y0 = side * (hs - 12.0)
        # Sculpted curved 2026 F1 endplate profile
        profile = [
            ( 220.0, mz + 10.0),
            ( 150.0, mz + 145.0),
            ( -45.0, mz + 235.0),
            (-215.0, mz + 225.0),
            (-235.0, mz + 25.0),
            (-160.0, mz - 5.0),
            ( 185.0, mz - 5.0),
        ]
        # plane_y_zup has normal = -Y, so extrude in +side direction
        dist = -24.0 if side > 0 else 24.0
        ep = cq.Workplane(plane_y_zup(y0)).polyline(profile).close().extrude(dist)
        # Outer diveplane strake
        dive = (
            cq.Workplane("XY")
            .workplane(offset=mz + 95.0)
            .moveTo(110.0, side * (hs + 10.0))
            .lineTo(-140.0, side * (hs + 52.0))
            .lineTo(-175.0, side * (hs + 48.0))
            .lineTo(-140.0, side * (hs + 8.0))
            .close()
            .extrude(14.0)
        )
        ep = ep.union(dive)
        endplates = ep if endplates is None else endplates.union(ep)
    return endplates


def build_body_d_pylons(p: dict) -> cq.Workplane:
    py = p["pylon_y"]
    mz = p["mainplane_z"]
    pylons = None
    for side in (1.0, -1.0):
        prof = [
            ( 140.0, mz + 12.0),
            (  95.0,  22.0),
            ( -95.0,  22.0),
            (-115.0, mz + 12.0),
        ]
        y_center = side * py
        pl = cq.Workplane(plane_y_zup(y_center + 11.0)).polyline(prof).close().extrude(22.0)
        pylons = pl if pylons is None else pylons.union(pl)

    # Central mounting bridge at SOCKET_mount (0,0,0)
    bridge = (
        cq.Workplane("XY")
        .workplane(offset=-12.0)
        .box(170.0, py * 2.0 + 22.0, 34.0, centered=(True, True, False))
    )
    return pylons.union(bridge)


def build_all(params: dict, out_dir: str):
    t0 = time.time()
    os.makedirs(out_dir, exist_ok=True)
    part_id = "SM_FrontWing"

    bodies = [
        ("BodyA_Mainplane",  "M_Carbon_Exposed", build_body_a_mainplane(params)),
        ("BodyB_UpperFlaps", "M_Livery_Accent",  build_body_b_upper_flaps(params)),
        ("BodyC_Endplates",  "M_Livery_Primary", build_body_c_endplates(params)),
        ("BodyD_NosePylons", "M_Carbon_Exposed", build_body_d_pylons(params)),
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
        cq.exporters.export(wp, stl_path, tolerance=0.20, angularTolerance=0.15)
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
    ap.add_argument("--out", default="/tmp/f1_2026_cad/SM_FrontWing")
    args = ap.parse_args()
    build_all(PARAMS, args.out)
