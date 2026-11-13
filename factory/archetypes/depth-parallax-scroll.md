# Archetype: 3D Depth-Parallax & Interactive Scroll (`depth-parallax-scroll`)

## Purpose
Stage-driven ICM pipeline converting a concept or real location into a verified hero still, depth-conditioned camera drift, and interactive live browser preview.

## Progressive Stage Gates (Hard Sequence — Never Skip Ahead)
1. `01_brief`: Define subject focal plane, foreground/midground/background depth separation, and camera drift vector (e.g., subtle push-in or lateral parallax).
2. `02_still_or_mesh`: Generate or stage the high-resolution hero still (`ComfyUI` / `Hi3D` / real render plate) + extract metric depth map. **Gate**: Verify `verify_artifact_gate.py media` dimensions and confirm foreground/background separation before animating.
3. `03_scene_or_animate`: Execute CLI camera drift / parallax pass (`Blender 5.2`, `World Labs`, or video depth pass) and pass full-stream decode check.
4. `04_render_or_interactive`: Mount inside a responsive HTML/WebGPU/Three.js scroll harness and verify smooth scroll-linked parallax in a live headless browser check before `05_deploy`.
