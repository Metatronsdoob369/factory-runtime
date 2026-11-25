# Factory_Mesh_Pipeline Tools

Two pieces aligned to **Part Contract v1.0** (`tools/factory_mesh_pipeline/contract/schemas/part-contract-1.0.schema.json`), tested on headless **Blender 5.2.2 LTS** (and compatible with Blender 4.2–5.3):

## 1. `blender_part_tools.py` (Blender add-on)
- **Install:** Edit → Preferences → Add-ons → Install from Disk → `blender_part_tools.py`
- **Panel:** 3D Viewport → `N` sidebar → **Factory Mesh**
- **Preferences:** staging folder (`//factory_mesh_staging/`), path to `part_validator.py`, validator args (`--parts {asset} --report {report}`).

### Spec-Driven Bounds Workflow (Anti-Self-Grading)
Link an authoritative engineering spec `.part.json` in **Spec Contract (.part.json)** (or pass `spec_doc=` in headless scripts):
- `build_sidecar()` preserves the spec's **`bounds`**, **`mass_kg`**, **`sockets`**, **`pivot`**, **`attaches_to`**, and **`source`**.
- `lint()` compares live mesh bounds against the spec contract.
- If an export accidentally goes out in centimeters (`100×`) or with a shifted pivot, the sidecar does **not** overwrite the spec bounds — so downstream validation fails closed with `BOUNDS`.

### Pure v1.0 Sidecar + Companion Manifest
Exporting writes two sibling files into staging:
1. `<PartId>.part.json` — strictly valid against `part-contract-1.0.schema.json` (`contract_version: "1.0"`, `units: "m"`, `materials[].slot`, `uv`, `lods: {strategy, levels}`, lowercase `sockets`, zero forbidden extra properties).
2. `<PartId>.manifest.json` — export sha256 checksums (`files[].{path, sha256}`) and Blender/tool provenance.

### Fail-Closed Blender Validation
When **Run validator after export** is checked, `blender_part_tools.py` invokes headless Blender with **`--python-exit-code 1`** so Python validation failures never exit `0`.

---

## 2. `library_gate.py` (plain Python 3.9+, zero external deps)
```bash
python3 library_gate.py \
  --staging staging \
  --library library \
  --blender "/mnt/c/Tools/Blender 5.2/blender.exe" \
  --validator tools/factory_mesh_pipeline/contract/part_validator.py
```

Per `<PartId>.part.json` in `staging/`:
1. **Prechecks:** valid JSON, `SM_`/`SK_` `part_id` matching filename, semver `version`, asset present, and **anti-tamper sha256 check** against sibling `<PartId>.manifest.json`.
2. **Version immutability:** identical re-export → `[same]` no-op; modified content under an existing version → rejected (`bump the version`).
3. **Headless Blender mesh validation:** invokes `part_validator.py` with `--python-exit-code 1` (and automatically converts WSL paths via `wslpath -w` when `--blender` points to Windows `blender.exe`).
   - Full mesh check default: `--parts {asset} --report {report}`
   - Contracts-only CI mode default: `--parts {contract} --contracts-only --report {report}`
4. **Atomic publish or quarantine:**
   - **PASS** → `library/<PartId>/<version>/` (asset, `.part.json`, `.manifest.json`, `manifest.json`, `gate_report.json`) + `library/index.json` (versions, latest, `paintable_slots` from `materials[].slot`, `sockets`).
   - **FAIL** → `quarantine/<PartId>__<timestamp>/` with `gate_report.json` + `validator_report.json`. Exit code `1` if anything was rejected.

Environment variable: `FACTORY_MESH_VALIDATOR` (sets default `--validator`).
