"""
2026 FIA F1 Canonical Hardpoint & Socket Specification (SARN+ / Factory_Mesh_Pipeline)

Single source of truth shared by every CadQuery part generator and the Blender
normalization/gating pipeline.

Coordinate System:
  Right-handed, +X = Forward, +Y = Left, +Z = Up, Ground plane = Z=0.
  CAD generators operate in millimeters (mm); Blender normalizer scales 0.001 -> meters (m).
"""

# Exact 2026 FIA Regulation Hardpoints (meters)
SPEC_2026 = {
    "wheelbase_m": 3.400,
    "front_axle_x_m": 1.700,
    "rear_axle_x_m": -1.700,
    "wheel_hub_y_m": 0.775,       # With 305/375mm wheels -> outer track ~1.89m (<= 1.90m FIA max)
    "wheel_axle_z_m": 0.362,      # 724mm tire diameter -> tire bottom rests flush on Z=0.000
    "sockets_chassis": [
        {"name": "wheel_fl",   "location": [ 1.700,  0.775, 0.362], "rotation_deg": [0.0, 0.0,   0.0]},
        {"name": "wheel_fr",   "location": [ 1.700, -0.775, 0.362], "rotation_deg": [0.0, 0.0, 180.0]},
        {"name": "wheel_rl",   "location": [-1.700,  0.775, 0.362], "rotation_deg": [0.0, 0.0,   0.0]},
        {"name": "wheel_rr",   "location": [-1.700, -0.775, 0.362], "rotation_deg": [0.0, 0.0, 180.0]},
        {"name": "front_wing", "location": [ 2.320,  0.000, 0.210], "rotation_deg": [0.0, 0.0,   0.0]},
        {"name": "rear_wing",  "location": [-2.120,  0.000, 0.520], "rotation_deg": [0.0, 0.0,   0.0]},
        {"name": "halo",       "location": [ 0.480,  0.000, 0.600], "rotation_deg": [0.0, 0.0,   0.0]},
    ],
}

# Canonical PBR Material Presets (base_color RGBA, metallic, roughness)
MATERIAL_PRESETS = {
    "M_Livery_Primary":      ((0.04, 0.10, 0.24, 1.0), 0.35, 0.20),   # Deep racing midnight blue
    "M_Livery_Accent":       ((0.95, 0.24, 0.03, 1.0), 0.15, 0.24),   # Racing papaya/vermilion orange
    "M_Carbon_Exposed":      ((0.05, 0.05, 0.06, 1.0), 0.12, 0.36),   # Satin weave carbon fiber
    "M_Intake_Dark":         ((0.01, 0.01, 0.015, 1.0), 0.05, 0.85),  # Matte radiator/airbox void
    "M_Titanium":            ((0.46, 0.48, 0.52, 1.0), 0.88, 0.26),   # Grade-5 Ti mounting hardware
    "M_Rim_SatinBlack":      ((0.09, 0.09, 0.11, 1.0), 0.85, 0.26),   # Satin forged magnesium rim
    "M_Rim_ForgedMag":       ((0.09, 0.09, 0.11, 1.0), 0.85, 0.26),   # Alias
    "M_Hub_AnodizedOrange":  ((0.92, 0.30, 0.03, 1.0), 0.85, 0.22),   # Anodized center-lock nut
    "M_Rotor_CarbonCeramic": ((0.20, 0.20, 0.22, 1.0), 0.62, 0.38),   # Drilled carbon-ceramic rotor
    "M_Caliper_RawAlloy":    ((0.80, 0.05, 0.04, 1.0), 0.40, 0.24),   # Racing red 6-piston caliper
    "M_Caliper_RacingRed":   ((0.80, 0.05, 0.04, 1.0), 0.40, 0.24),   # Alias
    "M_Tire_Rubber":         ((0.035, 0.035, 0.04, 1.0), 0.00, 0.74), # Pirelli slick compound
}
