# Archetype: Landmark Miniature (`landmark-miniature`)

## Capture To Solid
- **Inputs**: a geographic capture mesh plus OSM footprints. Crop, scale, base thickness, minimum feature size, building groups, and comparison cameras live in `01_brief/brief.json`.
- **Bench**: Blender 5.2.2 LTS (`/mnt/c/Tools/Blender 5.2/blender.exe`, `--background --factory-startup --python-exit-code 1`). A 5.2 rejection of a 4.5 script is `blender-api-drift`, not a version switch.
- **Nameplate**: plain location text on the display base. An official mark stays in the reference files and is not copied onto the bench plate.

## Progressive Stage Gates
1. `01_brief`: Write `brief.json`. Pass `vram.preflight` before later GPU work.
2. `02_still_or_mesh`: Rerun the source relief unchanged on Blender 5.2. Pass `stl.gate`.
3. `03_scene_or_animate`: Rebuild the display scene as closed solids. Pass `slop.pregate` before any union, then `blend.gate` on the rebuild.
4. `04_render_or_interactive`: Print solid, color bake, web mesh, and stills. Pass `stl.gate`, `product.check`, `mesh.gate`, and `stills.media`.
5. `05_deploy`: Pass `stills.review`, then `promote`.
