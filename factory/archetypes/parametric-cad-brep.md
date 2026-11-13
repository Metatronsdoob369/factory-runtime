# Archetype: Parametric CAD & B-Rep Solid Assembly (`parametric-cad-brep`)

## Engineering Rules
- **Explicit Millimeters (`mm`)**: Every dimension, hole diameter, upright pitch, and wall thickness must live in a named parameter table—never substitute subdivision or sculpted meshes for CAD features.
- **Native + Neutral Delivery**: Deliver both parametric native source (`.FCStd`, `.dxf`/`.dwg` via `cadcraft-cli`, or CadQuery recipe) **and** `.STEP` + binary `.STL`.

## Progressive Stage Gates
1. `01_brief`: Record nominal dimensions in `mm`, component count, and whether output is a single fused manifold solid or a multi-member closed assembly.
2. `02_still_or_mesh`: Build parametric model and export baseline `.STEP` + `.STL` (or `.DXF`/`.DWG`).
3. `03_scene_or_animate`: Run `verify_artifact_gate.py stl <file.stl> --units mm --weld-tol 0.0001` (or `/usr/bin/cadcraft-cli roundtrip <file.dxf>`).
4. `04_render_or_interactive`: **Parametric Mutation Proof** — change one primary driving dimension (e.g., height `16 ft -> 18 ft`), regenerate, and verify dependent members/angles update cleanly with positive solid volume.
