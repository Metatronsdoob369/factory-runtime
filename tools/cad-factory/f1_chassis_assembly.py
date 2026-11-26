"""
CAD WORK ORDER: PART-CHASSIS-2026 (SARN+ / Factory_Mesh_Pipeline)
2026 FIA F1 Modular Chassis Core (SM_Chassis):
  - BodyA_MonocoqueNose  (M_Livery_Primary) : Sculpted survival cell, drooping nosecone, cockpit coaming
  - BodyB_EngineCover    (M_Livery_Primary) : Roll-hoop airbox, tapered teardrop engine cover & rear cowl
  - BodyC_AeroAccent     (M_Livery_Accent)  : Shark fin spine, nose tip stripe, sidepod top aero lips
  - BodyD_Sidepods       (M_Livery_Primary) : Sculpted left & right undercut sidepods with Coke-bottle taper
  - BodyE_FloorDiffuser  (M_Carbon_Exposed) : Venturi floor plank, upturned edge fences, multi-strake diffuser, crash box
  - BodyF_Suspension     (M_Carbon_Exposed) : Front & rear double-wishbone A-arms, pushrods, hub uprights
  - BodyG_IntakeCockpit  (M_Intake_Dark)    : Cockpit interior tub, airbox & sidepod intake cavities

Engine: CadQuery 2.8.0 (OpenCASCADE 7.9.3)
Coordinate System: +X Forward, +Y Left, +Z Up. Units: mm.
Origin (0, 0, 0) = Vehicle mid-wheelbase on ground plane Z=0.
"""

import argparse
import json
import math
import os
import time
import cadquery as cq

PARAMS = {
    "wheelbase": 3400.0,
    "front_axle_x": 1700.0,
    "rear_axle_x": -1700.0,
    "hub_y": 775.0,
    "hub_z": 360.0,
    "floor_z": 45.0,
    "floor_half_w": 720.0,
    "sidepod_half_w": 640.0,
    "airbox_top_z": 970.0,
}


def plane_x(x_pos: float) -> cq.Plane:
    """Plane perpendicular to X with local x = +Y (left), local y = +Z (up), normal = +X."""
    return cq.Plane(origin=(x_pos, 0.0, 0.0), xDir=(0.0, 1.0, 0.0), normal=(1.0, 0.0, 0.0))


def rounded_rect_pts(half_w: float, z_bot: float, z_top: float, crown: float = 0.0,
                     bottom_w_ratio: float = 0.9, n_side: int = 4):
    """Smooth closed 2D cross-section points in (Y, Z) for aero fuselage lofting."""
    bw = half_w * bottom_w_ratio
    h = z_top - z_bot
    r_top = min(half_w * 0.42, h * 0.42)
    r_bot = min(bw * 0.25, h * 0.22)
    pts = [
        (0.0, z_bot),
        (bw - r_bot, z_bot),
        (bw, z_bot + r_bot),
        (half_w, z_bot + h * 0.48),
        (half_w - r_top * 0.22, z_top - r_top * 0.45),
        (half_w - r_top, z_top),
        (0.0, z_top + crown),
        (-(half_w - r_top), z_top),
        (-(half_w - r_top * 0.22), z_top - r_top * 0.45),
        (-half_w, z_bot + h * 0.48),
        (-bw, z_bot + r_bot),
        (-(bw - r_bot), z_bot),
    ]
    return pts


def build_loft_from_stations(stations):
    """Loft a smooth closed B-Rep solid through [(x, [(y,z), ...]), ...]."""
    wires = []
    for x_pos, pts in stations:
        w = cq.Workplane(plane_x(x_pos)).spline(pts, includeCurrent=False).close().val()
        wires.append(w)
    solid = cq.Solid.makeLoft(wires, ruled=False)
    return cq.Workplane("XY").newObject([solid])


def build_body_a_monocoque(p: dict) -> cq.Workplane:
    """Survival cell + drooping 2026 nosecone with carved cockpit opening."""
    # Station tuple: (x, half_w, z_bot, z_top, crown, bottom_w_ratio)
    specs = [
        (-850.0,  265.0, 120.0, 620.0, 20.0, 0.85),
        (-350.0,  285.0,  95.0, 635.0, 18.0, 0.88),
        ( 150.0,  285.0,  95.0, 625.0, 15.0, 0.88),
        ( 520.0,  270.0, 105.0, 610.0, 16.0, 0.84),
        (1050.0,  225.0, 130.0, 560.0, 18.0, 0.78),
        (1550.0,  165.0, 155.0, 445.0, 16.0, 0.74),
        (2020.0,  118.0, 170.0, 325.0, 14.0, 0.76),
        (2320.0,   88.0, 178.0, 258.0, 12.0, 0.80),
        (2460.0,   52.0, 185.0, 224.0,  8.0, 0.82),
    ]
    stations = [
        (x, rounded_rect_pts(hw, zb, zt, cr, br))
        for (x, hw, zb, zt, cr, br) in specs
    ]
    mono = build_loft_from_stations(stations)

    # Carve cockpit opening (X from -360 to +380, Y half-width 210, tapered oval)
    cockpit_cut = (
        cq.Workplane("XY")
        .workplane(offset=240.0)
        .moveTo(380.0, 0.0)
        .spline([
            (320.0, 145.0),
            (120.0, 205.0),
            (-160.0, 208.0),
            (-340.0, 150.0),
            (-380.0, 0.0),
            (-340.0, -150.0),
            (-160.0, -208.0),
            (120.0, -205.0),
            (320.0, -145.0),
            (380.0, 0.0),
        ])
        .close()
        .extrude(500.0)
    )
    mono = mono.cut(cockpit_cut)
    return mono


def build_body_b_engine_cover(p: dict) -> cq.Workplane:
    """Airbox roll hoop + teardrop engine cover tapering cleanly to rear crash structure."""
    top_z = p["airbox_top_z"]
    specs = [
        (-2160.0,  95.0, 360.0, 560.0, 12.0, 0.85),
        (-1750.0, 145.0, 260.0, 645.0, 16.0, 0.82),
        (-1250.0, 215.0, 240.0, 775.0, 22.0, 0.84),
        ( -780.0, 250.0, 340.0, 910.0, 28.0, 0.88),
        ( -420.0, 210.0, 560.0, top_z - 15.0, 25.0, 0.90),
        ( -270.0, 145.0, 670.0, top_z - 35.0, 18.0, 0.85),
    ]
    stations = [
        (x, rounded_rect_pts(hw, zb, zt, cr, br))
        for (x, hw, zb, zt, cr, br) in specs
    ]
    cover = build_loft_from_stations(stations)

    # Recessed airbox intake scoop at the front face
    scoop = (
        cq.Workplane(plane_x(-240.0))
        .center(0.0, 825.0)
        .ellipse(92.0, 88.0)
        .extrude(-180.0)
    )
    return cover.cut(scoop)


def build_body_c_aero_accent(p: dict) -> cq.Workplane:
    """Distinct accent aero pieces: dorsal shark fin + sidepod top trim lips."""
    # Dorsal shark fin spine along X in [-1960, -760]
    fin_pts = [
        (-760.0, 885.0),
        (-1100.0, 895.0),
        (-1620.0, 865.0),
        (-1960.0, 790.0),
        (-1960.0, 560.0),
        (-1400.0, 660.0),
        (-760.0, 740.0),
    ]
    # Plane with normal +Y so extrude(22) centered around Y=0
    fin_plane = cq.Plane(origin=(0.0, -11.0, 0.0), xDir=(1.0, 0.0, 0.0), normal=(0.0, 1.0, 0.0))
    # Remember yDir = normal x xDir = (0,1,0) x (1,0,0) = (0,0,-1), so pass -z!
    fin = (
        cq.Workplane(fin_plane)
        .polyline([(x, -z) for (x, z) in fin_pts])
        .close()
        .extrude(22.0)
    )

    # Left & right sidepod top intake eyebrow blades (distinct racing accent sitting cleanly on top intake edge)
    acc = fin
    for side in (1.0, -1.0):
        lip = (
            cq.Workplane("XY")
            .workplane(offset=558.0)
            .moveTo(648.0, side * 270.0)
            .lineTo(575.0, side * 595.0)
            .lineTo(445.0, side * 605.0)
            .lineTo(445.0, side * 530.0)
            .lineTo(545.0, side * 525.0)
            .lineTo(612.0, side * 270.0)
            .close()
            .extrude(20.0)
        )
        acc = acc.union(lip)

    return acc


def build_body_d_sidepods(p: dict) -> cq.Workplane:
    """Sculpted left & right undercut F1 sidepods with Coke-bottle taper."""
    sw = p["sidepod_half_w"]
    combined = None
    for side in (1.0, -1.0):
        # Asymmetric cross-section per X station (inboard attaches to monocoque, outboard sculpted undercut)
        station_defs = [
            # (x, y_in, y_out_bot, y_out_mid, y_out_top, z_bot, z_top)
            (-1260.0, 150.0, 210.0, 285.0, 235.0, 115.0, 395.0),
            ( -880.0, 210.0, 310.0, 465.0, 410.0, 120.0, 485.0),
            ( -400.0, 235.0, 420.0, sw - 20.0, sw - 65.0, 145.0, 540.0),
            (  150.0, 240.0, 460.0, sw, sw - 35.0, 185.0, 555.0),
            (  540.0, 235.0, 410.0, sw - 30.0, sw - 20.0, 265.0, 550.0),
            (  615.0, 235.0, 340.0, 515.0, 545.0, 320.0, 545.0),
        ]
        wires = []
        for (x, yin, yob, yom, yot, zb, zt) in station_defs:
            zm = (zb + zt) * 0.55
            pts = [
                (side * yin, zb),
                (side * yob, zb),
                (side * yom, zm),
                (side * yot, zt),
                (side * yin, zt),
            ]
            if side < 0:
                pts = list(reversed(pts))
            w = cq.Workplane(plane_x(x)).spline(pts, includeCurrent=False).close().val()
            wires.append(w)
        pod = cq.Workplane("XY").newObject([cq.Solid.makeLoft(wires, ruled=False)])

        # Recessed radiator intake opening on front face
        inlet = (
            cq.Workplane(plane_x(635.0))
            .center(side * 405.0, 445.0)
            .rect(250.0, 145.0)
            .extrude(-190.0)
        )
        pod = pod.cut(inlet)
        combined = pod if combined is None else combined.union(pod)
    return combined


def build_body_e_floor_diffuser(p: dict) -> cq.Workplane:
    """2026 Venturi floor, upturned edge fences, rear diffuser tunnels, and rear crash box."""
    fz = p["floor_z"]
    fw = p["floor_half_w"]

    # Main floor silhouette (clears front wheels X<=1260 and rear wheels X>=-1260 outboard, tapers between rear tires)
    floor_poly = [
        ( 1040.0,  220.0),
        (  860.0,  fw - 60.0),
        (  550.0,  fw),
        (-1120.0,  fw),
        (-1280.0,  515.0),
        (-1960.0,  495.0),
        (-1960.0, -495.0),
        (-1280.0, -515.0),
        (-1120.0, -fw),
        (  550.0, -fw),
        (  860.0, -(fw - 60.0)),
        ( 1040.0, -220.0),
    ]
    floor = cq.Workplane("XY").workplane(offset=fz).polyline(floor_poly).close().extrude(34.0)

    # Upturned floor edge wing fences (L/R)
    for side in (1.0, -1.0):
        fence = (
            cq.Workplane("XY")
            .workplane(offset=fz + 28.0)
            .moveTo(540.0, side * (fw - 18.0))
            .lineTo(-1080.0, side * (fw - 18.0))
            .lineTo(-1080.0, side * fw)
            .lineTo(540.0, side * fw)
            .close()
            .extrude(52.0)
        )
        floor = floor.union(fence)

    # Rear diffuser ramp + 4 vertical diffuser strakes
    diff_plane = cq.Plane(origin=(0.0, -475.0, 0.0), xDir=(1.0, 0.0, 0.0), normal=(0.0, 1.0, 0.0))
    diff_ramp = (
        cq.Workplane(diff_plane)
        .polyline([
            (-1450.0, -(fz + 34.0)),
            (-1960.0, -(fz + 210.0)),
            (-1960.0, -(fz + 245.0)),
            (-1450.0, -(fz + 75.0)),
        ])
        .close()
        .extrude(950.0)
    )
    floor = floor.union(diff_ramp)

    for y_strake in (-360.0, -160.0, 160.0, 360.0):
        sp = cq.Plane(origin=(0.0, y_strake - 7.0, 0.0), xDir=(1.0, 0.0, 0.0), normal=(0.0, 1.0, 0.0))
        strake = (
            cq.Workplane(sp)
            .polyline([
                (-1480.0, -(fz + 34.0)),
                (-1960.0, -(fz + 34.0)),
                (-1960.0, -(fz + 215.0)),
                (-1480.0, -(fz + 65.0)),
            ])
            .close()
            .extrude(14.0)
        )
        floor = floor.union(strake)

    # Rear FIA crash structure / rain-light box (mounts SM_RearWing at X=-2120, Z=520)
    crash = (
        cq.Workplane("XY")
        .workplane(offset=255.0)
        .moveTo(-1850.0, -110.0)
        .lineTo(-2140.0, -78.0)
        .lineTo(-2140.0,  78.0)
        .lineTo(-1850.0, 110.0)
        .close()
        .extrude(270.0)
    )
    floor = floor.union(crash)
    return floor


def build_strut(p0, p1, radius: float = 16.0) -> cq.Workplane:
    """Aerodynamic tubular wishbone/pushrod strut connecting two 3D points."""
    dx, dy, dz = p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]
    length = math.sqrt(dx * dx + dy * dy + dz * dz)
    direction = (dx / length, dy / length, dz / length)
    # Build orthonormal basis for plane at p0 with normal = direction
    ref = (0.0, 0.0, 1.0) if abs(direction[2]) < 0.9 else (1.0, 0.0, 0.0)
    # xDir = ref x direction
    ux = ref[1] * direction[2] - ref[2] * direction[1]
    uy = ref[2] * direction[0] - ref[0] * direction[2]
    uz = ref[0] * direction[1] - ref[1] * direction[0]
    un = math.sqrt(ux * ux + uy * uy + uz * uz)
    pl = cq.Plane(origin=p0, xDir=(ux / un, uy / un, uz / un), normal=direction)
    return cq.Workplane(pl).circle(radius).extrude(length)


def build_body_f_suspension(p: dict) -> cq.Workplane:
    """Front & rear double-wishbone A-arms, pushrods, and upright hub knuckles."""
    fx, rx = p["front_axle_x"], p["rear_axle_x"]
    hz = p["hub_z"]
    hy_knuckle = p["hub_y"] - 145.0  # 630 mm — meets inboard hub cleanly inside rim barrel

    susp = None

    def add(s):
        nonlocal susp
        susp = s if susp is None else susp.union(s)

    for side in (1.0, -1.0):
        # --- Front double-wishbone + pushrod (anchored solidly inside drooping monocoque nose) ---
        kn_top = (fx, side * hy_knuckle, hz + 95.0)
        kn_bot = (fx, side * hy_knuckle, hz - 95.0)
        add(build_strut((fx + 140.0, side *  95.0, hz - 25.0), kn_top, 13.0))
        add(build_strut((fx - 260.0, side * 145.0, hz + 60.0), kn_top, 13.0))
        add(build_strut((fx + 140.0, side *  95.0, hz - 145.0), kn_bot, 14.0))
        add(build_strut((fx - 260.0, side * 145.0, hz - 155.0), kn_bot, 14.0))
        # Diagonal pushrod anchored into front monocoque upper bulkhead
        add(build_strut((fx - 210.0, side * 135.0, hz + 75.0), kn_bot, 11.0))
        # Front upright hub carrier
        add(build_strut((fx, side * (hy_knuckle - 15.0), hz), (fx, side * (hy_knuckle + 55.0), hz), 58.0))

        # --- Rear double-wishbone + pullrod/driveshaft ---
        rkn_top = (rx, side * hy_knuckle, hz + 115.0)
        rkn_bot = (rx, side * hy_knuckle, hz - 100.0)
        add(build_strut((rx + 260.0, side * 155.0, hz + 105.0), rkn_top, 15.0))
        add(build_strut((rx - 190.0, side * 115.0, hz + 95.0),  rkn_top, 15.0))
        add(build_strut((rx + 250.0, side * 165.0, hz - 135.0), rkn_bot, 16.0))
        add(build_strut((rx - 180.0, side * 115.0, hz - 125.0), rkn_bot, 16.0))
        # Driveshaft + tie rod
        add(build_strut((rx, side * 130.0, hz), (rx, side * (hy_knuckle + 55.0), hz), 22.0))
        add(build_strut((rx, side * (hy_knuckle - 15.0), hz), (rx, side * (hy_knuckle + 55.0), hz), 62.0))

    return susp


def build_body_g_intake_cockpit(p: dict) -> cq.Workplane:
    """Dark cockpit seat bucket + recessed airbox/radiator depth plugs."""
    seat = (
        cq.Workplane("XY")
        .workplane(offset=150.0)
        .center(-20.0, 0.0)
        .ellipse(310.0, 185.0)
        .extrude(130.0)
    )
    airbox_plug = (
        cq.Workplane(plane_x(-390.0))
        .center(0.0, 825.0)
        .ellipse(86.0, 82.0)
        .extrude(30.0)
    )
    out = seat.union(airbox_plug)
    for side in (1.0, -1.0):
        rad = (
            cq.Workplane(plane_x(465.0))
            .center(side * 405.0, 445.0)
            .rect(235.0, 130.0)
            .extrude(25.0)
        )
        out = out.union(rad)
    return out


def build_all(params: dict, out_dir: str):
    t0 = time.time()
    os.makedirs(out_dir, exist_ok=True)
    part_id = "SM_Chassis"

    bodies = [
        ("BodyA_MonocoqueNose", "M_Livery_Primary", build_body_a_monocoque(params)),
        ("BodyB_EngineCover",   "M_Livery_Primary", build_body_b_engine_cover(params)),
        ("BodyC_AeroAccent",    "M_Livery_Accent",  build_body_c_aero_accent(params)),
        ("BodyD_Sidepods",      "M_Livery_Primary", build_body_d_sidepods(params)),
        ("BodyE_FloorDiffuser", "M_Carbon_Exposed", build_body_e_floor_diffuser(params)),
        ("BodyF_Suspension",    "M_Carbon_Exposed", build_body_f_suspension(params)),
        ("BodyG_IntakeCockpit", "M_Intake_Dark",    build_body_g_intake_cockpit(params)),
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
            raise RuntimeError(f"Invalid CAD solid in {part_id}/{name}: valid={shape.isValid()} solids={len(solids)}")
        assy.add(wp, name=name)
        stl_path = os.path.join(out_dir, f"{part_id}_{name}.stl")
        cq.exporters.export(wp, stl_path, tolerance=0.25, angularTolerance=0.18)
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

    audit_path = os.path.join(out_dir, f"{part_id}_audit.json")
    with open(audit_path, "w", encoding="utf-8") as fh:
        json.dump(audit, fh, indent=2)
    print(f"[cad-factory] {part_id} built in {audit['elapsed_s']}s -> {out_dir}")
    return audit


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="/tmp/f1_2026_cad/SM_Chassis")
    ap.add_argument("--check-mutation", action="store_true")
    args = ap.parse_args()
    build_all(PARAMS, args.out)
    if args.check_mutation:
        mut = dict(PARAMS, sidepod_half_w=PARAMS["sidepod_half_w"] + 40.0)
        build_all(mut, args.out + "_mut")
        print("[cad-factory] Mutation sanity check PASSED")
