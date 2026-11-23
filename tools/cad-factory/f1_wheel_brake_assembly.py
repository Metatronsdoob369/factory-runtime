"""
CAD WORK ORDER: PART-WHEEL-01 (Verified Production Implementation)
F1 18-Inch Forged Wheel Rim, Center-Lock Nut, Ventilated Brake Rotor,
6-Piston Monoblock Caliper, and FIA 18-Inch Slick Tire Envelope.

Engine: CadQuery 2.8.0 (OpenCASCADE 7.9.3 B-Rep Kernel)
Coordinate System:
  Right-handed, Z-up, +X = Forward, +Y = Outboard (rotational axis), +Z = Up.
  Origin (0, 0, 0) = Center of wheel mounting hub face on rotational axis
                     (maps directly to SOCKET_WHEEL_FL / RL).
Units: millimeters (mm).
"""

import json
import math
import os
import time
import cadquery as cq


def plane_y(y_pos: float) -> cq.Plane:
    """Right-handed plane perpendicular to Y whose +normal points strictly along +Y (outboard)."""
    return cq.Plane(origin=(0.0, y_pos, 0.0), xDir=(1.0, 0.0, 0.0), normal=(0.0, 1.0, 0.0))


def build_wheel_rim(rim_width: float = 305.0, y_outboard: float = 120.0) -> cq.Workplane:
    """Body A — 18-inch Forged Magnesium 5x Y-Split (10-Spoke) Racing Wheel Rim."""
    r_bead = 457.2 / 2.0      # 228.6 mm
    r_flange = 482.0 / 2.0    # 241.0 mm
    r_inner = r_bead - 7.5    # 221.1 mm barrel ID
    y_in = y_outboard - rim_width
    y_out = y_outboard

    # 1. Revolved outer barrel profile in XY plane around Y axis (x = radius, y = axial)
    barrel_pts = [
        (r_inner, y_in),
        (r_flange, y_in),
        (r_flange, y_in + 10.0),
        (r_bead + 2.5, y_in + 14.0),
        (r_bead, y_in + 22.0),
        (r_bead - 3.5, y_in + 45.0),     # drop center well
        (r_bead - 3.5, y_out - 45.0),
        (r_bead, y_out - 22.0),
        (r_bead + 2.5, y_out - 14.0),
        (r_flange, y_out - 10.0),
        (r_flange, y_out),
        (r_bead - 5.0, y_out),
        (r_inner, y_out - 14.0),
        (r_inner, y_in),
    ]
    barrel = (
        cq.Workplane("XY")
        .polyline(barrel_pts)
        .close()
        .revolve(360.0, (0.0, 0.0, 0.0), (0.0, 1.0, 0.0))
    )

    # 2. Central forged hub flange (extends inboard from mounting face Y=0 to Y=-22, and outboard bell to spoke plane)
    y_spoke_front = y_out - 24.0
    y_spoke_back = y_spoke_front - 14.0

    hub_bell = (
        cq.Workplane("XY")
        .polyline([
            (36.0, -22.0),       # 72mm center bore (r=36)
            (72.0, -22.0),       # hub mounting flange outer radius
            (72.0, 0.0),
            (66.0, 0.0),
            (62.0, y_spoke_front - 4.0),
            (46.0, y_spoke_front),
            (36.0, y_spoke_front),
            (36.0, -22.0),
        ])
        .close()
        .revolve(360.0, (0.0, 0.0, 0.0), (0.0, 1.0, 0.0))
    )

    # 3. 5x Y-split (10-spoke) forged racing spokes — starting cleanly OUTSIDE the hub ring (r=56 -> r=r_inner+3)
    spoke_wp = cq.Workplane(plane_y(y_spoke_back))
    spoke_depth = y_spoke_front - y_spoke_back  # 14 mm axial
    spokes = None

    for pair_idx in range(5):
        base_deg = pair_idx * 72.0
        for side in (-1.0, 1.0):
            # Each arm of the Y splays outward from a root near hub to outer rim barrel
            a0 = math.radians(base_deg + side * 8.0)
            a1 = math.radians(base_deg + side * 22.0)
            r0 = 56.0
            r1 = r_inner + 4.0
            p0 = (r0 * math.cos(a0), r0 * math.sin(a0))
            p1 = (r1 * math.cos(a1), r1 * math.sin(a1))
            dx, dz = p1[0] - p0[0], p1[1] - p0[1]
            length = math.hypot(dx, dz)
            nx, nz = -dz / length, dx / length  # perpendicular in XZ
            w_root = 7.5   # half-width at hub
            w_tip = 5.5    # half-width at rim

            quad = [
                (p0[0] - nx * w_root, p0[1] - nz * w_root),
                (p0[0] + nx * w_root, p0[1] + nz * w_root),
                (p1[0] + nx * w_tip, p1[1] + nz * w_tip),
                (p1[0] - nx * w_tip, p1[1] - nz * w_tip),
            ]
            arm = cq.Workplane(plane_y(y_spoke_back)).polyline(quad).close().extrude(spoke_depth)
            spokes = arm if spokes is None else spokes.union(arm)

    rim = barrel.union(hub_bell).union(spokes)

    # 4. Ensure 72mm center bore is 100% open & drill 6x 10mm drive-pin holes on 96mm BCD in one fast op
    bore_cut = cq.Workplane(plane_y(-30.0)).circle(36.0).extrude(y_out + 40.0)
    rim = rim.cut(bore_cut)

    pin_pts = [
        (48.0 * math.cos(math.radians(i * 60.0)), 48.0 * math.sin(math.radians(i * 60.0)))
        for i in range(6)
    ]
    pins_cut = cq.Workplane(plane_y(-30.0)).pushPoints(pin_pts).circle(5.0).extrude(40.0)
    rim = rim.cut(pins_cut)
    return rim


def build_center_lock_nut(y_outboard: float = 120.0) -> cq.Workplane:
    """Body B — 12-Point Splined Anodized Center-Lock Wheel Nut protruding proud of hub face."""
    y_base = y_outboard - 26.0
    nut_len = 34.0          # protrudes proudly into outboard center recess
    r_nut = 44.0            # 88.0 mm OD
    r_socket = 12.0         # 24.0 mm hollow socket recess

    # Revolved profile with integrated 45 deg x 5mm nose cone chamfer & flanged collar
    nut_pts = [
        (r_socket, y_base),
        (r_nut + 4.0, y_base),
        (r_nut + 4.0, y_base + 7.0),
        (r_nut, y_base + 9.0),
        (r_nut, y_base + nut_len - 5.0),
        (r_nut - 5.0, y_base + nut_len),
        (r_socket + 3.0, y_base + nut_len),
        (r_socket, y_base + nut_len - 3.0),
        (r_socket, y_base),
    ]
    nut = (
        cq.Workplane("XY")
        .polyline(nut_pts)
        .close()
        .revolve(360.0, (0.0, 0.0, 0.0), (0.0, 1.0, 0.0))
    )

    # Cut 12-point spline grip flutes in a single compound operation
    flute_pts = [
        ((r_nut + 1.2) * math.cos(math.radians(i * 30.0)),
         (r_nut + 1.2) * math.sin(math.radians(i * 30.0)))
        for i in range(12)
    ]
    flutes = cq.Workplane(plane_y(y_base + 7.5)).pushPoints(flute_pts).circle(3.8).extrude(nut_len)
    nut = nut.cut(flutes)
    return nut


def build_brake_rotor() -> cq.Workplane:
    """Body C — FIA 328mm Cross-Drilled Ventilated Carbon-Ceramic Brake Rotor & Mounting Bell."""
    r_out = 328.0 / 2.0      # 164.0 mm
    r_hat = 185.0 / 2.0      # 92.5 mm
    r_bore = 72.0 / 2.0      # 36.0 mm
    y_inboard_face = -87.0   # -55mm offset - 32mm thickness
    thickness = 32.0

    # Friction ring
    rotor_ring = (
        cq.Workplane(plane_y(y_inboard_face))
        .circle(r_out)
        .circle(r_hat)
        .extrude(thickness)
    )

    # Center mounting bell reaching cleanly from rotor (-55mm) back to hub face (Y=0)
    hat_pts = [
        (r_bore, -22.0),
        (72.0, -22.0),
        (72.0, -34.0),
        (r_hat + 4.0, -55.0),
        (r_hat + 4.0, -68.0),
        (r_hat - 8.0, -68.0),
        (60.0, -36.0),
        (r_bore, -36.0),
        (r_bore, -22.0),
    ]
    hat = (
        cq.Workplane("XY")
        .polyline(hat_pts)
        .close()
        .revolve(360.0, (0.0, 0.0, 0.0), (0.0, 1.0, 0.0))
    )

    rotor = rotor_ring.union(hat)

    # All 144 cross-drilled cooling holes (6 staggered radial rows x 24) in ONE fast compound cut!
    hole_pts = []
    for row in range(6):
        r_hole = r_hat + 12.0 + row * ((r_out - r_hat - 22.0) / 5.0)
        for i in range(24):
            deg = (360.0 / 24.0) * i + row * 3.0
            rad = math.radians(deg)
            hole_pts.append((r_hole * math.cos(rad), r_hole * math.sin(rad)))

    drills = cq.Workplane(plane_y(y_inboard_face - 2.0)).pushPoints(hole_pts).circle(2.2).extrude(thickness + 4.0)
    rotor = rotor.cut(drills)
    return rotor


def build_brake_caliper() -> cq.Workplane:
    """Body D — Curved Radial-Arc 6-Piston Monoblock Racing Brake Caliper (Lower-Front Quadrant)."""
    r_in = 120.0
    r_out = 186.0           # clears 221mm rim barrel ID by 35mm!
    y_center = -71.0        # centered on rotor (-87 to -55)
    caliper_w = 78.0
    a_start = math.radians(-165.0)  # ~7:30 to 5:30 lower-front FIA low-CG position
    a_end = math.radians(-100.0)
    steps = 16

    outer_arc = [
        (r_out * math.cos(a_start + (a_end - a_start) * i / steps),
         r_out * math.sin(a_start + (a_end - a_start) * i / steps))
        for i in range(steps + 1)
    ]
    inner_arc = [
        (r_in * math.cos(a_end - (a_end - a_start) * i / steps),
         r_in * math.sin(a_end - (a_end - a_start) * i / steps))
        for i in range(steps + 1)
    ]
    profile = outer_arc + inner_arc

    caliper = (
        cq.Workplane(plane_y(y_center - caliper_w / 2.0))
        .polyline(profile)
        .close()
        .extrude(caliper_w)
    )

    # Cut clean 38mm rotor clearance slot through caliper
    slot = (
        cq.Workplane(plane_y(y_center - 19.0))
        .circle(172.0)
        .extrude(38.0)
    )
    caliper = caliper.cut(slot)

    # Cut 3 piston-bridge weight-relief pockets along outer spine
    for k in (-1, 0, 1):
        ang = (a_start + a_end) * 0.5 + k * math.radians(17.0)
        px, pz = 175.0 * math.cos(ang), 175.0 * math.sin(ang)
        pocket = (
            cq.Workplane(plane_y(y_center - 14.0))
            .center(px, pz)
            .circle(9.0)
            .extrude(28.0)
        )
        caliper = caliper.cut(pocket)
    return caliper


def build_f1_slick_tire(tire_width: float = 305.0, y_outboard: float = 120.0) -> cq.Workplane:
    """Body E — FIA 18-Inch Slick Tire Envelope (720mm OD, crowned shoulder & sidewall profile)."""
    r_bead = 457.2 / 2.0    # 228.6 mm
    r_od = 720.0 / 2.0      # 360.0 mm FIA 18" tire OD
    y_out = y_outboard
    y_in = y_out - tire_width
    y_mid = (y_out + y_in) * 0.5
    hw = tire_width / 2.0

    # Smooth crowned sidewall + tread cross-section in XY plane revolved around Y
    pts = [
        (r_bead, y_in + 10.0),
        (r_bead + 16.0, y_in + 4.0),
        (r_bead + 55.0, y_in - 5.0),       # slight sidewall bulge
        (r_od - 28.0, y_in - 2.0),
        (r_od - 8.0, y_in + 14.0),         # rounded shoulder
        (r_od, y_in + 34.0),               # contact patch edge
        (r_od + 2.0, y_mid),               # subtle crown
        (r_od, y_out - 34.0),
        (r_od - 8.0, y_out - 14.0),
        (r_od - 28.0, y_out + 2.0),
        (r_bead + 55.0, y_out + 5.0),
        (r_bead + 16.0, y_out - 4.0),
        (r_bead, y_out - 10.0),
        (r_bead, y_in + 10.0),
    ]
    tire = (
        cq.Workplane("XY")
        .polyline(pts)
        .close()
        .revolve(360.0, (0.0, 0.0, 0.0), (0.0, 1.0, 0.0))
    )
    return tire


def build_and_export(variant: str, width_mm: float, out_dir: str):
    t0 = time.time()
    os.makedirs(out_dir, exist_ok=True)
    y_outboard = width_mm * 0.42  # wheel hub offset matching real F1 track envelope

    bodies = [
        ("BodyA_WheelRim", "M_Rim_SatinBlack", cq.Color("gray20"), build_wheel_rim(width_mm, y_outboard)),
        ("BodyB_CenterLockNut", "M_Hub_AnodizedOrange", cq.Color("darkorange"), build_center_lock_nut(y_outboard)),
        ("BodyC_BrakeRotor", "M_Rotor_CarbonCeramic", cq.Color("gray35"), build_brake_rotor()),
        ("BodyD_BrakeCaliper", "M_Caliper_RawAlloy", cq.Color("firebrick"), build_brake_caliper()),
        ("BodyE_TireSlick", "M_Tire_Rubber", cq.Color("gray10"), build_f1_slick_tire(width_mm, y_outboard)),
    ]

    assy = cq.Assembly(name=f"PART-WHEEL-01_{variant}")
    audit = {"variant": variant, "width_mm": width_mm, "origin_convention": "X=fwd, Y=outboard, Z=up, mm", "bodies": []}

    for name, mat_slot, color, wp in bodies:
        shape = wp.val()
        bb = shape.BoundingBox()
        solids = shape.Solids()
        is_valid = bool(shape.isValid())
        is_closed = bool(solids) and all(s.isValid() and s.Closed() for s in solids)
        solid_count = len(solids)
        vol_cm3 = round(shape.Volume() / 1000.0, 2)
        assy.add(wp, name=name, color=color)

        stl_path = os.path.join(out_dir, f"{variant}_{name}.stl")
        cq.exporters.export(wp, stl_path, tolerance=0.05, angularTolerance=0.1)

        rec = {
            "name": name,
            "material_slot": mat_slot,
            "valid": is_valid,
            "closed": is_closed,
            "solid_count": solid_count,
            "volume_cm3": vol_cm3,
            "bbox_mm": {
                "xmin": round(bb.xmin, 3), "xmax": round(bb.xmax, 3), "dx": round(bb.xlen, 3),
                "ymin": round(bb.ymin, 3), "ymax": round(bb.ymax, 3), "dy": round(bb.ylen, 3),
                "zmin": round(bb.zmin, 3), "zmax": round(bb.zmax, 3), "dz": round(bb.zlen, 3),
            },
            "stl_path": stl_path,
        }
        audit["bodies"].append(rec)
        print(f"  [{variant}] {name}: valid={is_valid} closed={is_closed} "
              f"size=({bb.xlen:.2f} x {bb.ylen:.2f} x {bb.zlen:.2f})mm vol={vol_cm3}cm3")

    step_path = os.path.join(out_dir, f"PART-WHEEL-01_{variant}.step")
    assy.save(step_path)
    audit["step_path"] = step_path
    audit["elapsed_sec"] = round(time.time() - t0, 2)
    print(f"  -> Exported Multi-Body STEP: {step_path} ({audit['elapsed_sec']}s)")
    return audit


if __name__ == "__main__":
    out_dir = "/mnt/c/Users/Superuser/Desktop/sarn-exports/cad"
    reports = [
        build_and_export("Front_305mm", 305.0, out_dir),
        build_and_export("Rear_405mm", 405.0, out_dir),
    ]
    report_path = os.path.join(out_dir, "PART-WHEEL-01_audit.json")
    with open(report_path, "w") as f:
        json.dump(reports, f, indent=2)
    print(f"Saved audit report: {report_path}")
