"""
CAD WORK ORDER: PART-CHASSIS-2026 v1.1.0 (SARN+ / Factory_Mesh_Pipeline)
Aggressive 2026 FIA F1 Ground-Effect Chassis Core (SM_Chassis):
  - BodyA_MonocoqueNose  (M_Livery_Primary) : Sleek flat-chiseled wedge nose, chamfered survival cell, cockpit coaming
  - BodyB_EngineCover    (M_Livery_Primary) : Sharp triangular roll-hoop airbox, sleek downwash cannon-duct cover
  - BodyC_AeroAccent     (M_Livery_Accent)  : Razor dorsal shark fin, overbite sidepod lips, T-cam accents, mirror caps
  - BodyD_Sidepods       (M_Livery_Primary) : Aggressive shark-mouth overbite sidepods with deep undercut & steep downwash ramp
  - BodyE_FloorDiffuser  (M_Carbon_Exposed) : Venturi tunnel floor, forward bargeboard fences, edge-wing scrolls, 5-strake diffuser, crash box
  - BodyF_Suspension     (M_Carbon_Exposed) : Aerodynamic airfoil-section double-wishbone arms, pushrods, upright hubs, mirror stalks, T-cam mast
  - BodyG_IntakeCockpit  (M_Intake_Dark)    : Cockpit carbon tub, headrest, F1 steering wheel, recessed radiator/airbox cores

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
    "hub_z": 362.0,
    "floor_z": 42.0,
    "floor_half_w": 735.0,
    "sidepod_half_w": 615.0,
    "airbox_top_z": 955.0,
}


def plane_x(x_pos: float) -> cq.Plane:
    """Plane perpendicular to X: local x = +Y (left), local y = +Z (up), normal = +X."""
    return cq.Plane(origin=(x_pos, 0.0, 0.0), xDir=(0.0, 1.0, 0.0), normal=(1.0, 0.0, 0.0))


def plane_y_zup(y_pos: float) -> cq.Plane:
    """Plane perpendicular to Y: local x = +X (forward), local y = +Z (up), normal = -Y."""
    return cq.Plane(origin=(0.0, y_pos, 0.0), xDir=(1.0, 0.0, 0.0), normal=(0.0, -1.0, 0.0))


def chamfered_section(half_w: float, z_bot: float, z_top: float,
                      top_w_ratio: float = 0.72, bot_w_ratio: float = 0.84,
                      crown: float = 10.0, shoulder_z_ratio: float = 0.76):
    """Crisp, creased F1 carbon monocoque cross-section (polyline, NOT blobby spline!)."""
    tw = half_w * top_w_ratio
    bw = half_w * bot_w_ratio
    zs = z_bot + (z_top - z_bot) * shoulder_z_ratio
    zb_ch = z_bot + (z_top - z_bot) * 0.14
    return [
        ( 0.0,    z_bot),
        ( bw,     z_bot),
        ( half_w, zb_ch),
        ( half_w, zs),
        ( tw,     z_top),
        ( 0.0,    z_top + crown),
        (-tw,     z_top),
        (-half_w, zs),
        (-half_w, zb_ch),
        (-bw,     z_bot),
    ]


def loft_crisp(stations, ruled: bool = True) -> cq.Workplane:
    """Loft crisp creased polyline cross-sections along X."""
    wires = []
    for x_pos, pts in stations:
        w = cq.Workplane(plane_x(x_pos)).polyline(pts).close().val()
        wires.append(w)
    solid = cq.Solid.makeLoft(wires, ruled=ruled)
    return cq.Workplane("XY").newObject([solid])


def build_body_a_monocoque(p: dict) -> cq.Workplane:
    """Sleek flat-chiseled F1 nosecone & sharp-shouldered survival cell."""
    # (x, half_w, z_bot, z_top, top_w_ratio, bot_w_ratio, crown, shoulder_z_ratio)
    specs = [
        (-860.0, 245.0, 115.0, 595.0, 0.76, 0.82,  8.0, 0.78),
        (-360.0, 265.0,  90.0, 618.0, 0.80, 0.86,  6.0, 0.78),
        ( 160.0, 265.0,  90.0, 608.0, 0.78, 0.86,  6.0, 0.78),
        ( 520.0, 250.0, 102.0, 598.0, 0.76, 0.84,  8.0, 0.76),
        (1050.0, 200.0, 125.0, 535.0, 0.70, 0.82, 10.0, 0.74),
        (1580.0, 145.0, 152.0, 415.0, 0.68, 0.84, 10.0, 0.72),
        (2060.0, 106.0, 168.0, 282.0, 0.72, 0.88,  8.0, 0.68),
        (2360.0,  86.0, 174.0, 224.0, 0.78, 0.90,  6.0, 0.65),
        (2520.0,  64.0, 178.0, 202.0, 0.82, 0.92,  4.0, 0.62),
    ]
    stations = [
        (x, chamfered_section(hw, zb, zt, tr, br, cr, sr))
        for (x, hw, zb, zt, tr, br, cr, sr) in specs
    ]
    mono = loft_crisp(stations, ruled=True)

    # Crisp F1 cockpit opening cutout (clean trapezoid/oval opening)
    cockpit_cut = (
        cq.Workplane("XY")
        .workplane(offset=240.0)
        .polyline([
            ( 375.0,  110.0),
            ( 150.0,  195.0),
            (-210.0,  198.0),
            (-355.0,  145.0),
            (-355.0, -145.0),
            (-210.0, -198.0),
            ( 150.0, -195.0),
            ( 375.0, -110.0),
        ])
        .close()
        .extrude(500.0)
    )
    return mono.cut(cockpit_cut)


def build_body_b_engine_cover(p: dict) -> cq.Workplane:
    """Sharp triangular FIA roll-hoop airbox + sleek tight downwash engine cover (NO blimp!)."""
    tz = p["airbox_top_z"]
    # Sharp triangular/pentagonal modern F1 airbox tapering tightly into cannon cooling ducts
    stations = [
        (-2160.0, [
            (  0.0, 325.0), ( 78.0, 345.0), ( 88.0, 470.0), ( 48.0, 545.0), (  0.0, 560.0),
            (-48.0, 545.0), (-88.0, 470.0), (-78.0, 345.0),
        ]),
        (-1680.0, [
            (  0.0, 240.0), (135.0, 265.0), (160.0, 490.0), ( 72.0, 620.0), (  0.0, 645.0),
            (-72.0, 620.0), (-160.0, 490.0), (-135.0, 265.0),
        ]),
        (-1120.0, [
            (  0.0, 225.0), (195.0, 260.0), (220.0, 535.0), (105.0, 740.0), (  0.0, 785.0),
            (-105.0, 740.0), (-220.0, 535.0), (-195.0, 260.0),
        ]),
        ( -620.0, [
            (  0.0, 360.0), (225.0, 400.0), (215.0, 625.0), (130.0, 865.0), (  0.0, tz - 15.0),
            (-130.0, 865.0), (-215.0, 625.0), (-225.0, 400.0),
        ]),
        ( -305.0, [
            (  0.0, 610.0), (155.0, 635.0), (145.0, 760.0), ( 98.0, 910.0), (  0.0, tz),
            (-98.0, 910.0), (-145.0, 760.0), (-155.0, 635.0),
        ]),
    ]
    cover = loft_crisp(stations, ruled=True)

    # Sharp triangular/trapezoidal airbox intake scoop opening
    scoop = (
        cq.Workplane(plane_x(-285.0))
        .polyline([
            (  0.0, 912.0),
            ( 88.0, 745.0),
            ( 68.0, 685.0),
            (-68.0, 685.0),
            (-88.0, 745.0),
        ])
        .close()
        .extrude(-180.0)
    )
    return cover.cut(scoop)


def build_body_d_sidepods(p: dict) -> cq.Workplane:
    """
    Aggressive 2026 Shark-Mouth Overbite Downwash Sidepods (ZERO jalapeño puffiness!):
    - Crisp flat-angled top deck with sharp outer shoulder crease
    - Dramatic deep lower undercut exposing the Venturi floor beneath
    - Steep downwash waterside ramp sloping smoothly down toward the rear diffuser
    """
    sw = p["sidepod_half_w"]
    combined = None

    for side in (1.0, -1.0):
        # 7-vertex sharp-creased cross-section per X station:
        # (y_in_bot, z_bot) -> (y_undercut, z_bot) -> (y_mid_out, z_mid) ->
        # (y_shoulder, z_sh) -> (y_top_out, z_top) -> (y_in_top, z_top_in) -> (y_in_bot, z_mid_in)
        station_defs = [
            # Rear Coke-bottle termination — tight against gearbox, low downwash exit
            (-1320.0, 140.0, 185.0, 240.0, 230.0, 200.0, 125.0, 215.0, 315.0, 345.0),
            # Mid-rear downwash ramp dropping sharply
            ( -900.0, 185.0, 255.0, 395.0, 415.0, 355.0, 130.0, 265.0, 395.0, 435.0),
            # Mid-body aggressive undercut & crisp high shoulder
            ( -420.0, 210.0, 305.0, 530.0, sw - 25.0, sw - 90.0, 145.0, 320.0, 470.0, 505.0),
            # Forward wide shoulder + deep undercut tunnel underneath
            (  140.0, 220.0, 315.0, 555.0, sw, sw - 65.0, 175.0, 355.0, 515.0, 540.0),
            # Radiator inlet bulkhead (tall crisp side, high undercut clearance)
            (  545.0, 220.0, 295.0, 510.0, sw - 20.0, sw - 50.0, 245.0, 385.0, 525.0, 542.0),
            # Forward shark-mouth overbite hood extending ahead of lower inlet lip
            (  665.0, 225.0, 275.0, 445.0, sw - 55.0, sw - 85.0, 380.0, 445.0, 520.0, 535.0),
        ]
        wires = []
        for (x, yin, yuc, ymo, ysh, yto, zb, zm, zt, zti) in station_defs:
            pts = [
                (side * yin, zb),
                (side * yuc, zb),
                (side * ymo, zm),
                (side * ysh, zt - 18.0),
                (side * yto, zt),
                (side * yin, zti),
            ]
            if side < 0:
                pts = list(reversed(pts))
            w = cq.Workplane(plane_x(x)).polyline(pts).close().val()
            wires.append(w)
        pod = cq.Workplane("XY").newObject([cq.Solid.makeLoft(wires, ruled=True)])

        # Crisp rectangular/trapezoidal shark-mouth radiator intake cut under the overbite lip
        inlet = (
            cq.Workplane(plane_x(685.0))
            .polyline([
                (side * 255.0, 325.0),
                (side * 520.0, 355.0),
                (side * 545.0, 488.0),
                (side * 255.0, 495.0),
            ] if side > 0 else [
                (side * 255.0, 495.0),
                (side * 545.0, 488.0),
                (side * 520.0, 355.0),
                (side * 255.0, 325.0),
            ])
            .close()
            .extrude(-245.0)
        )
        pod = pod.cut(inlet)
        combined = pod if combined is None else combined.union(pod)
    return combined


def build_body_c_aero_accent(p: dict) -> cq.Workplane:
    """Razor-sharp racing accent parts: tall dorsal shark fin, overbite hood strips, mirror caps, T-cam."""
    # 1. Razor-thin tall F1 carbon/accent dorsal shark fin (14mm thick!)
    fin_pts = [
        (-580.0, 915.0),
        (-1120.0, 885.0),
        (-1680.0, 825.0),
        (-2020.0, 740.0),
        (-2020.0, 510.0),
        (-1450.0, 610.0),
        (-580.0, 760.0),
    ]
    fin = cq.Workplane(plane_y_zup(7.0)).polyline(fin_pts).close().extrude(14.0)

    # 2. Broadcast T-cam wing atop the roll-hoop airbox (iconic F1 silhouette!)
    tcam_wing = (
        cq.Workplane("XY")
        .workplane(offset=p["airbox_top_z"] + 58.0)
        .center(-365.0, 0.0)
        .box(78.0, 295.0, 18.0, centered=(True, True, False))
    )
    acc = fin.union(tcam_wing)

    # 3. Crisp sidepod overbite eyebrow accent strips + aerodynamic side mirrors
    for side in (1.0, -1.0):
        # Flush leading edge accent blade on top of shark-mouth overbite
        eyebrow = (
            cq.Workplane("XY")
            .workplane(offset=532.0)
            .polyline([
                (675.0, side * 245.0),
                (655.0, side * 545.0),
                (555.0, side * 575.0),
                (555.0, side * 515.0),
                (620.0, side * 490.0),
                (635.0, side * 245.0),
            ])
            .close()
            .extrude(14.0)
        )
        # Sculpted F1 aero wing mirror housing
        mirror = (
            cq.Workplane("XY")
            .workplane(offset=625.0)
            .center(455.0, side * 475.0)
            .box(95.0, 138.0, 44.0, centered=(True, True, False))
        )
        # Front wheel wake deflector top accent winglet
        wake_lip = (
            cq.Workplane("XY")
            .workplane(offset=660.0)
            .center(1560.0, side * 585.0)
            .box(195.0, 18.0, 28.0, centered=(True, True, False))
        )
        acc = acc.union(eyebrow).union(mirror).union(wake_lip)

    return acc


def build_body_e_floor_diffuser(p: dict) -> cq.Workplane:
    """Detailed 2026 Venturi floor, forward tunnel bargeboard fences, edge wing, 5-strake diffuser, crash box."""
    fz = p["floor_z"]
    fw = p["floor_half_w"]

    floor_poly = [
        ( 1080.0,  205.0),
        (  880.0,  fw - 45.0),
        (  560.0,  fw),
        (-1120.0,  fw),
        (-1290.0,  510.0),
        (-1980.0,  495.0),
        (-1980.0, -495.0),
        (-1290.0, -510.0),
        (-1120.0, -fw),
        (  560.0, -fw),
        (  880.0, -(fw - 45.0)),
        ( 1080.0, -205.0),
    ]
    floor = cq.Workplane("XY").workplane(offset=fz).polyline(floor_poly).close().extrude(28.0)

    # Edge wing scroll fences + forward Venturi tunnel inlet fences (3 per side!)
    for side in (1.0, -1.0):
        edge_wing = (
            cq.Workplane("XY")
            .workplane(offset=fz + 22.0)
            .polyline([
                (  560.0, side * (fw - 26.0)),
                (-1080.0, side * (fw - 26.0)),
                (-1080.0, side * fw),
                (  560.0, side * fw),
            ])
            .close()
            .extrude(42.0)
        )
        floor = floor.union(edge_wing)

        # 3 angled Venturi tunnel inlet fences ahead of sidepods
        for idx, (y_in, y_out, h_f) in enumerate([(330.0, 390.0, 145.0), (470.0, 545.0, 130.0), (610.0, 695.0, 115.0)]):
            fence = (
                cq.Workplane("XY")
                .workplane(offset=fz + 24.0)
                .polyline([
                    (895.0 - idx * 35.0, side * y_in),
                    (610.0 - idx * 30.0, side * y_out),
                    (610.0 - idx * 30.0, side * (y_out + 12.0)),
                    (895.0 - idx * 35.0, side * (y_in + 12.0)),
                ])
                .close()
                .extrude(h_f)
            )
            floor = floor.union(fence)

    # Aggressive rear diffuser ramp + 5 vertical strakes
    diff_ramp = (
        cq.Workplane(plane_y_zup(475.0))
        .polyline([
            (-1440.0, fz + 28.0),
            (-1980.0, fz + 220.0),
            (-1980.0, fz + 252.0),
            (-1440.0, fz + 68.0),
        ])
        .close()
        .extrude(950.0)
    )
    floor = floor.union(diff_ramp)

    for y_strake in (-390.0, -210.0, 0.0, 210.0, 390.0):
        strake = (
            cq.Workplane(plane_y_zup(y_strake + 6.0))
            .polyline([
                (-1460.0, fz + 28.0),
                (-1980.0, fz + 28.0),
                (-1980.0, fz + 225.0),
                (-1460.0, fz + 62.0),
            ])
            .close()
            .extrude(12.0)
        )
        floor = floor.union(strake)

    # Rear FIA crash structure / rain-light housing
    crash = (
        cq.Workplane("XY")
        .workplane(offset=245.0)
        .polyline([
            (-1850.0, -102.0),
            (-2145.0,  -72.0),
            (-2145.0,   72.0),
            (-1850.0,  102.0),
        ])
        .close()
        .extrude(280.0)
    )
    return floor.union(crash)


def build_aero_strut(p0, p1, w_chord: float = 28.0, h_thick: float = 12.0) -> cq.Workplane:
    """Flattened airfoil-section carbon wishbone/pushrod strut connecting two 3D points."""
    dx, dy, dz = p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]
    length = math.sqrt(dx * dx + dy * dy + dz * dz)
    direction = (dx / length, dy / length, dz / length)
    ref = (0.0, 0.0, 1.0) if abs(direction[2]) < 0.9 else (1.0, 0.0, 0.0)
    ux = ref[1] * direction[2] - ref[2] * direction[1]
    uy = ref[2] * direction[0] - ref[0] * direction[2]
    uz = ref[0] * direction[1] - ref[1] * direction[0]
    un = math.sqrt(ux * ux + uy * uy + uz * uz)
    pl = cq.Plane(origin=p0, xDir=(ux / un, uy / un, uz / un), normal=direction)
    return cq.Workplane(pl).ellipse(w_chord * 0.5, h_thick * 0.5).extrude(length)


def build_body_f_suspension(p: dict) -> cq.Workplane:
    """Airfoil double-wishbones, pushrods, upright hubs, wheel wake deflectors, mirror stalks & T-cam stalk."""
    fx, rx = p["front_axle_x"], p["rear_axle_x"]
    hz = p["hub_z"]
    hy_knuckle = p["hub_y"] - 145.0  # 630 mm

    # T-cam central carbon mast atop airbox
    susp = (
        cq.Workplane("XY")
        .workplane(offset=p["airbox_top_z"] - 18.0)
        .center(-365.0, 0.0)
        .box(68.0, 26.0, 82.0, centered=(True, True, False))
    )

    # Pitot aero sensor mast on forward nose
    pitot = (
        cq.Workplane("XY")
        .workplane(offset=545.0)
        .center(860.0, 0.0)
        .box(16.0, 12.0, 95.0, centered=(True, True, False))
    )
    susp = susp.union(pitot)

    def add(s):
        nonlocal susp
        susp = susp.union(s)

    for side in (1.0, -1.0):
        # Front double-wishbone + pushrod (anchored solidly inside monocoque nose)
        kn_top = (fx, side * hy_knuckle, hz + 95.0)
        kn_bot = (fx, side * hy_knuckle, hz - 95.0)
        add(build_aero_strut((fx + 145.0, side *  95.0, hz - 35.0), kn_top, 30.0, 13.0))
        add(build_aero_strut((fx - 265.0, side * 145.0, hz + 52.0), kn_top, 30.0, 13.0))
        add(build_aero_strut((fx + 145.0, side *  95.0, hz - 150.0), kn_bot, 32.0, 14.0))
        add(build_aero_strut((fx - 265.0, side * 145.0, hz - 155.0), kn_bot, 32.0, 14.0))
        add(build_aero_strut((fx - 210.0, side * 135.0, hz + 68.0), kn_bot, 22.0, 11.0))
        # Upright hub knuckle
        add(build_aero_strut((fx, side * (hy_knuckle - 15.0), hz), (fx, side * (hy_knuckle + 55.0), hz), 110.0, 110.0))

        # Front over-wheel carbon wake deflector vane (signature 2022–2026 F1 detail!)
        deflector = (
            cq.Workplane(plane_y_zup(side * 585.0 + 7.0))
            .polyline([
                (1760.0, 610.0),
                (1655.0, 668.0),
                (1455.0, 665.0),
                (1365.0, 560.0),
                (1420.0, 515.0),
                (1520.0, 595.0),
                (1690.0, 590.0),
            ])
            .close()
            .extrude(14.0)
        )
        add(deflector)

        # Sculpted horizontal + vertical aero mirror stalk
        add(build_aero_strut((455.0, side * 245.0, 585.0), (455.0, side * 475.0, 635.0), 34.0, 10.0))
        add(build_aero_strut((455.0, side * 475.0, 525.0), (455.0, side * 475.0, 635.0), 38.0, 10.0))

        # Rear double-wishbone + driveshaft + upright hub
        rkn_top = (rx, side * hy_knuckle, hz + 112.0)
        rkn_bot = (rx, side * hy_knuckle, hz - 98.0)
        add(build_aero_strut((rx + 265.0, side * 150.0, hz + 102.0), rkn_top, 32.0, 14.0))
        add(build_aero_strut((rx - 195.0, side * 105.0, hz + 92.0),  rkn_top, 32.0, 14.0))
        add(build_aero_strut((rx + 255.0, side * 160.0, hz - 135.0), rkn_bot, 34.0, 15.0))
        add(build_aero_strut((rx - 185.0, side * 105.0, hz - 125.0), rkn_bot, 34.0, 15.0))
        add(build_aero_strut((rx, side * 125.0, hz), (rx, side * (hy_knuckle + 55.0), hz), 38.0, 38.0))
        add(build_aero_strut((rx, side * (hy_knuckle - 15.0), hz), (rx, side * (hy_knuckle + 55.0), hz), 118.0, 118.0))

    return susp


def build_body_g_intake_cockpit(p: dict) -> cq.Workplane:
    """Cockpit seat bucket, padded headrest, F1 steering wheel, and dark airbox/radiator cores."""
    seat = (
        cq.Workplane("XY")
        .workplane(offset=155.0)
        .center(-35.0, 0.0)
        .box(580.0, 340.0, 115.0, centered=(True, True, False))
    )
    # Cockpit headrest collar behind driver
    headrest = (
        cq.Workplane("XY")
        .workplane(offset=540.0)
        .center(-245.0, 0.0)
        .box(165.0, 320.0, 95.0, centered=(True, True, False))
    )
    # Iconic butterfly F1 steering wheel inside cockpit
    wheel = (
        cq.Workplane(plane_x(245.0))
        .center(0.0, 525.0)
        .rect(260.0, 138.0)
        .extrude(26.0)
    )
    airbox_core = (
        cq.Workplane(plane_x(-425.0))
        .center(0.0, 775.0)
        .rect(145.0, 175.0)
        .extrude(25.0)
    )
    out = seat.union(headrest).union(wheel).union(airbox_core)
    for side in (1.0, -1.0):
        rad = (
            cq.Workplane(plane_x(465.0))
            .center(side * 395.0, 415.0)
            .rect(250.0, 145.0)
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
        cq.exporters.export(wp, stl_path, tolerance=0.22, angularTolerance=0.16)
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
    print(f"[cad-factory] {part_id} v1.1.0 built in {audit['elapsed_s']}s -> {out_dir}")
    return audit


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="/tmp/f1_2026_cad/SM_Chassis")
    args = ap.parse_args()
    build_all(PARAMS, args.out)
