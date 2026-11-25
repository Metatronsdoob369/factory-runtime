# Routing Brief — TKT-006

## Objective
Align `tools/factory_mesh_pipeline/tools/blender_part_tools.py` (Blender add-on) and `tools/factory_mesh_pipeline/tools/library_gate.py` (immutable staging → library/quarantine gate) to our canonical **Factory_Mesh_Pipeline Part Contract v1.0** (`tools/factory_mesh_pipeline/contract/schemas/part-contract-1.0.schema.json`), removing all leftover legacy `nodrone` identifiers and fixing all 5 audited mismatches + 3 bonus bugs (spec-driven bounds, `<PartId>.manifest.json` checksums, `--parts {contract}` CLI, WSL/Windows Blender path bridge, `--python-exit-code 1`, `materials[].slot` indexing, and lowercase socket names).

## Track & Risk
- **Track:** `software`
- **Risk tier:** `medium` (developer/pipeline tooling + Blender add-on + staging gate; does not touch `contract/` schemas or production assets).

## Show-Me Proof Plan
Run an end-to-end live pipeline test in headless Blender 5.2 + `library_gate.py` (`factory/04_proof/TKT-006/live_demo.sh`):
1. Headless Blender 5.2 loads `blender_part_tools.py`, imports canonical `SM_RearWing.glb` + its spec contract, exports `SM_RearWing.glb` + v1.0 `SM_RearWing.part.json` + `SM_RearWing.manifest.json` to `staging/`.
2. `library_gate.py` validates via headless Blender 5.2 (`--python-exit-code 1`), publishes to `library/SM_RearWing/<ver>/`, and populates `library/index.json` with accurate `paintable_slots` and `sockets`.
3. Negative controls prove fail-closed quarantine for: (a) a 100× cm-scaled mesh exported against the spec contract (proving spec bounds are preserved and catch cm exports!), (b) `tests/bad_parts/SM_RearWing` (all 5 defects), (c) post-export tampered `.glb` caught via `.manifest.json` sha256 mismatch, and (d) immutable version collision (`bump the version`).
4. Renders a visual Show-Me proof image (`demo/preview.png`) via CPU-safe headless Blender 5.2 showing the gated `SM_RearWing` part so Factory Showroom & NocoDB display a real visual proof cover.
