# Nodrone part tools

Two pieces, tested on Blender 5.3.0:

## 1. nodrone_part_tools.py  (Blender add-on)
Install: Edit > Preferences > Add-ons > Install from Disk. Panel: 3D Viewport > N > Nodrone.
Preferences: staging folder, path to nodrone_part_validator.py, validator args.

Select a part (or any of its LODs/sockets) and:
- Set Part ID (defaults to object name), version, category, mass, livery UV,
  paintable slots (+ optional R/G/B/A livery-mask channel per slot).
  Settings are stored on the object, so they survive saves and re-exports.
- Add Socket at Cursor -> SOCKET_<name> empty, parented to the part, unit scale.
- Apply Rot/Scale -> applies on part + LODs, keeps sockets in place.
- Check Part -> lint: units, naming, .001 suffixes, applied transforms,
  cm-export guess, empty slots, LOD naming/origins, duplicate/scaled sockets,
  livery UV overlap (cell-sampled estimate) and 0..1 range, and the GLB gotcha
  (livery UV not referenced by any material = dropped on GLB export).
- Write part.json -> <PartId>.part.json in staging.
- Export Part + Sidecar -> lint gate, GLB/FBX/both (part + LODs + sockets),
  sidecar with sha256 of each exported file, optional validator run.

Sidecar keys are built in ONE function: build_sidecar(). If the canonical
schema names something differently, edit it there (and SCHEMA_ID).

## 2. nodrone_library_gate.py  (plain Python, no deps)
    python nodrone_library_gate.py --staging staging --library library \
        --blender /path/to/blender --validator nodrone_part_validator.py [--watch 5]

Per <PartId>.part.json in staging:
 1. prechecks: valid JSON, part_id style + matches filename, semver version,
    asset present, asset hashes still match the sidecar (no edits after export)
 2. immutability: identical re-export of an existing version = no-op;
    different content under an existing version = rejected ("bump the version")
 3. runs your validator in Blender; trusts its exit code
 4. pass -> library/<PartId>/<version>/ (asset, sidecar, manifest.json with
    hashes, gate_report.json) + library/index.json (versions, latest,
    paintable slots, sockets). Publishing is atomic (temp folder + rename).
    fail -> quarantine/<PartId>__<timestamp>/ with gate_report.json + validator report.
Exit code 1 if anything was rejected (CI friendly). Files still being written
are skipped until their size is stable; assets without a sidecar wait.

Validator CLI: set --validator-args to match your validator once.
Placeholders: {asset} {contract} {report} {dir}. Default:
    --parts {asset} --report {report}

From your post-pass:
    from nodrone_library_gate import Gate
    gate = Gate(library="library", blender=BLENDER, validator=VALIDATOR,
                validator_args="--parts {asset} --report {report}")
    if not gate.process_part(f"staging/{part_id}.part.json"):
        raise SystemExit(f"{part_id} rejected, see quarantine/")
