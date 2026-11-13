# Archetype: UE 5.8 Lake Water & Shoreline Foliage Patch (`ue5-water-foliage-patch`)

## Target Engine & Plugins
- **Engine**: Unreal Engine `5.8.3` (`C:\Program Files\Epic Games\UE_5.8`).
- **Required `.uproject` Plugins**: `Water` and `Landmass` (enable via Hi3D `dcc_preset.py apply --preset unreal.water --project <file>.uproject --write`).

## Progressive Stage Gates
1. `01_brief`: Read camera trajectory JSON and pond patch plan; check GPU Guardian (`verify_artifact_gate.py vram`) and ensure ComfyUI/Blender GPU tenants are freed before opening UE 5.8.
2. `02_still_or_mesh`: Import base terrain/course mesh into a separate test level (verify importer unit conversion without blindly multiplying `x100`). Mask scanned static pond faces and fit `WaterBodyLake` spline to shoreline.
3. `03_scene_or_animate`: Place 3–5 regional deciduous shoreline trees (Quixel Bridge / Fab), masking clumped scan canopy locally and aligning directional sun azimuth/elevation with baked ground shadows (zero double shadows).
4. `04_render_or_interactive`: Render matching comparison stills (`F001`, `F216`, `F432`) and a short 3–5s motion sample via Movie Render Queue (`MRQ`) before full 18s render; verify output via `verify_artifact_gate.py media`.
