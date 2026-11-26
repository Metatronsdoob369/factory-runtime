"""
CAD WORK ORDER: PART-REARWING-2026 (SARN+ / Factory_Mesh_Pipeline)
2026 FIA F1 Active-Aero Rear Wing (SM_RearWing):
  - BodyA_Mainplane   (M_Carbon_Exposed) : Spoon-profile rear wing mainplane + lower beam wing
  - BodyB_DRSFlap     (M_Livery_Accent)  : Slotted active-aero upper DRS flap + actuator pod
  - BodyC_Endplates   (M_Livery_Primary) : Sculpted curved rear wing endplates with aerodynamic cutouts
  - BodyD_SwanPylons  (M_Carbon_Exposed) : Dual swan-neck central mounting pylons to SOCKET_mount

Engine: CadQuery 2.8.0 (OpenCASCADE 7.9.3)
Coordinate System: +X Forward, +Y Left, +Z Up. Units: mm.
Origin (0, 0, 0) = SOCKET_mount on rear crash structure (world X=-2120, Y=0, Z=+520 mm).
"""

import argparse
import json
import math
import os
import time
import cadquery as cq

PARAMS = {
    "half_span": 495.0,      # 990mm total width (2026 FIA rear wing spec)
    "main_z": 315.0,         # World Z = 520 + 315 = 835mm
    "beam_z": -125.0,        # World Z = 520 - 125 = 395mm
    "pylon_y": 54.0,
}


def plane_y_zup(y_pos: float) -> cq.Plane:
    return cq.Plane(origin=(0.0, y_pos, 0.0), xDir=(1.0, 0.0, 0.0), normal=(0.0, -1.0, 0.0))


def airfoil_pts(x_le: float, z_le: float, chord: float, thick: float, aoa_deg: float, camber: float = 0.08):
    aoa = math.radians(aoa_deg)
    ca, sa = math.cos(aoa), math.sin(aoa)

    def to_xz(u, w):
        lx = -u * chord
        lz = w * chord
        return (x_le + lx * ca - lz * sa, z_le + lx * sa + lz * ca)

    pts = []
    for u in (0.0, 0.1, 0.25, 0.5, 0.75, 1.0):
        yt = 5.0 * (thick / chord) * (0.2969 * math.sqrt(max(u, 1e-6)) - 0.1260 * u - 0.3516 * u * u + 0.2843 * u**3 - 0.1015 * u**4)
        yc = -camber * 4.0 * u * (1.0 - u)
        pts.append(to_xz(u, yc + yt))
    for u in (0.75, 0.5, 0.25, 0.1):
        yt = 5.0 * (thick / chord) * (0.2969 * math.sqrt(max(u, 1e-6)) - 0.1260 * u - 0.3516 * u * u + 0.2843 * u**3 - 0.1015 * u**4)
        yc = -camber * 4.0 * u * (1.0 - u)
        pts.append(to_xz(u, yc - yt))
    return pts


def loft_wing(stations):
    wires = [cq.Workplane(plane_y_zup(y)).spline(pts, includeCurrent=False).close().val() for (y, pts) in stations]
    return cq.Workplane("XY").newObject([cq.Solid.makeLoft(wires, ruled=False)])


def build_body_a_mainplane(p: dict) -> cq.Workplane:
    hs = p["half_span"]
    mz = p["main_z"]
    bz = p["beam_z"]
    ys = [-hs, -hs * 0.55, 0.0, hs * 0.55, hs]

    # Spoon-shaped upper mainplane
    s_main = []
    for y in ys:
        t = abs(y) / hs
        z_spoon = mz + 36.0 * (t ** 1.5)
        chord = 250.0 - 28.0 * t
        s_main.append((y, airfoil_pts(15.0, z_spoon, chord, 28.0, aoa_deg=-18.0 + 3.0 * t, camber=0.09)))
    mainplane = loft_wing(s_main)

    # Lower beam wing element spanning between endplates
    s_beam = []
    for y in ys:
        t = abs(y) / hs
        s_beam.append((y, airfoil_pts(10.0, bz + 15.0 * t, 175.0, 18.0, aoa_deg=-14.0, camber=0.07)))
    beam = loft_wing(s_beam)

    return mainplane.union(beam)


def build_body_b_drs_flap(p: dict) -> cq.Workplane:
    hs = p["half_span"] - 10.0
    mz = p["main_z"]
    ys = [-hs, -hs * 0.55, 0.0, hs * 0.55, hs]

    s_flap = []
    for y in ys:
        t = abs(y) / hs
        z_f = mz + 108.0 + 18.0 * (t ** 1.5)
        s_flap.append((y, airfoil_pts(-105.0, z_f, 165.0, 16.0, aoa_deg=-34.0 + 3.0 * t, camber=0.08)))
    flap = loft_wing(s_flap)

    # Central DRS actuator pod housing
    pod = (
        cq.Workplane("XY")
        .workplane(offset=mz + 78.0)
        .center(-130.0, 0.0)
        .box(145.0, 56.0, 92.0, centered=(True, True, False))
    )
    return flap.union(pod)


def build_body_c_endplates(p: dict) -> cq.Workplane:
    hs = p["half_span"]
    mz = p["main_z"]
    bz = p["beam_z"]
    eps = None
    for side in (1.0, -1.0):
        y0 = side * (hs - 12.0)
        prof = [
            (  55.0, mz + 160.0),
            (-260.0, mz + 175.0),
            (-275.0, mz - 20.0),
            (-215.0, bz - 50.0),
            (  15.0, bz - 50.0),
            (  55.0, mz - 60.0),
        ]
        dist = -24.0 if side > 0 else 24.0
        ep = cq.Workplane(plane_y_zup(y0)).polyline(prof).close().extrude(dist)
        eps = ep if eps is None else eps.union(ep)
    return eps


def build_body_d_pylons(p: dict) -> cq.Workplane:
    py = p["pylon_y"]
    mz = p["main_z"]
    pylons = None
    for side in (1.0, -1.0):
        # Swept swan-neck pylon looping up from SOCKET_mount (0,0,0) over the mainplane leading edge
        prof = [
            (  45.0, -45.0),
            (  58.0, mz + 58.0),
            ( -75.0, mz + 78.0),
            ( -95.0, mz + 35.0),
            (   5.0, mz + 24.0),
            ( -35.0, -45.0),
        ]
        pl = cq.Workplane(plane_y_zup(side * py + 9.0)).polyline(prof).close().extrude(18.0)
        pylons = pl if pylons is None else pylons.union(pl)

    # Rear crash structure mounting saddle at SOCKET_mount (0,0,0)
    mount = (
        cq.Workplane("XY")
        .workplane(offset=-52.0)
        .box(100.0, py * 2.0 + 26.0, 96.0, centered=(True, True, False))
    )
    return pylons.union(mount)


def build_all(params: dict, out_dir: str):
    t0 = time.time()
    os.makedirs(out_dir, exist_ok=True)
    part_id = "SM_RearWing"

    bodies = [
        ("BodyA_Mainplane",  "M_Carbon_Exposed", build_body_a_mainplane(params)),
        ("BodyB_DRSFlap",    "M_Livery_Accent",  build_body_b_drs_flap(params)),
        ("BodyC_Endplates",  "M_Livery_Primary", build_body_c_endplates(params)),
        ("BodyD_SwanPylons", "M_Carbon_Exposed", build_body_d_pylons(params)),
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
    ap.add_argument("--out", default="/tmp/f1_2026_cad/SM_RearWing")
    args = ap.parse_args()
    build_all(PARAMS, args.out)
