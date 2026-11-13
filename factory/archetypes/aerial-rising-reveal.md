# Archetype: Aerial Rising Reveal (`aerial-rising-reveal`)

## Motion & Optical Profile
- **Shot Structure**: Single continuous eased forward climb (`quintic` ease-in-out, zero cuts).
- **Default Spec**: `1920x1080` (or `3840x2160`), `24 fps`, `18.0s` (`432 frames`), `180°` shutter motion blur.
- **Lens & Pitch Ramp**: Starts low (`~82m`, `35mm` focal length, `-30°` pitch) over primary water/terrain anchor -> rises to wide context (`~420m`, `24mm` focal length, `-58°` pitch).
- **Clearance & Boundary Invariant**: Minimum `7.5m` vertical clearance above highest mesh/canopy vertex; zero outer scan boundary or empty void visible in frame.

## Progressive Stage Gates
1. `01_brief`: Confirm target bounds, unit scale (`meter` or `unverified`), and baked vs. dynamic lighting.
2. `02_still_or_mesh`: Render `frame_001.png`, `frame_216.png`, and `frame_432.png` stills first; visually inspect shoreline/canopy quality before full frame render.
3. `03_scene_or_animate`: Bake `hi3d-camera-trajectory.json` into a new `.blend` copy; verify via `verify_artifact_gate.py blend`.
4. `04_render_or_interactive`: Encode H.264 MP4 and pass full-stream decode (`verify_artifact_gate.py media --width 1920 --height 1080 --fps 24 --frames 432`).
