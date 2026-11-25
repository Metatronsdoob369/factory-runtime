# TKT-006 Live Show-Me Demonstration — Factory_Mesh_Pipeline Add-on & Library Gate

## What this live demo proves
`live_demo.sh` runs the real `tools/factory_mesh_pipeline/tools/blender_part_tools.py` add-on and `tools/factory_mesh_pipeline/tools/library_gate.py` live in headless **Blender 5.2.2 LTS** (CPU-safe Workbench, zero GPU contention) and writes six inspectable artifacts into `$DEMO_OUT_DIR`:

1. **Pure v1.0 Sidecar + Companion Manifest (`exported_part.json`, `exported_manifest.json`)** — exported directly by `blender_part_tools.py` with zero forbidden keys (`files`, `schema`, `material_slots`, `nanite`, `bones`) and export sha256 checksums cleanly separated into `<PartId>.manifest.json`.
2. **Atomic Library Publish + Accurate Index (`library_index.json`)** — `library_gate.py` validates `SM_RearWing.glb` through headless Blender 5.2 (`--python-exit-code 1` + automatic WSL→Windows `wslpath -w`), publishes atomically to `library/SM_RearWing/1.0.0/`, and populates `library/index.json` with `paintable_slots: ["M_RearWing_Paint"]` and `sockets: ["mount"]`.
3. **Spec-Driven Bounds Trap (`quarantine_cm_report.json`)** — scaling `SM_RearWing` `100×` (simulating a centimeter export error) while linked to its spec contract preserves the spec's bounds in `.part.json` and causes `library_gate.py` to exit `1` and quarantine the part with `BOUNDS`.
4. **Visual Proof (`preview.png`, `showme.json`)** — 1280×720 CPU-safe Workbench Blender 5.2 render loaded directly from the published immutable `library/SM_RearWing/1.0.0/SM_RearWing.glb`.

Run `DEMO_OUT_DIR=/tmp/tkt006_demo bash factory/04_proof/TKT-006/live_demo.sh` to reproduce live.
