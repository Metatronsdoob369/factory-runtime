# Nodrone part & assembly contract v1.0

Canonical frame for every part: meters, +Z up, +X forward, +Y left, ground at Z = 0
(Blender space). Your post-pass converts to Unreal (cm) or glTF (Y-up) on export.

## Files
- schemas/part-contract-1.0.schema.json      one sidecar per part: <PartId>.part.json next to <PartId>.glb/.fbx
- schemas/assembly-contract-1.0.schema.json  one per buildable variant (parts, socket mounts, livery)
- nodrone_part_validator.py                  validator (Blender for mesh checks, plain Python for contracts)
- examples/                                  SM_Body (FBX, with LOD1), SM_RearWing + SM_Wheel (GLB), ASM_OpenWheel_Base
- tests/bad_parts/                           a deliberately broken wing (cm scale, wrong slot, stacked UVs, no socket)
- tests/build_test_parts.py                  regenerates the example meshes

## Run
  blender --background --factory-startup --python nodrone_part_validator.py -- \
      --parts ./library --assembly ./assemblies/*.json --report report.json
  python nodrone_part_validator.py --parts ./library --assembly ./assemblies/*.json --contracts-only
Flags: --strict (warnings fail), --schemas DIR. Exit 0 = pass, 1 = fail. Report is JSON.

## In-file conventions the validator expects
- LOD0 mesh object named exactly part_id (or part_id_LOD0); extra LODs part_id_LOD1, _LOD2 ...
- Transforms applied (scale 1, no rotation), object origin = pivot at (0,0,0)
- Material names = contract slot names exactly (watch Blender .001 suffixes)
- Sockets = empties named SOCKET_<name>, parented to the LOD0 mesh (Unreal's FBX importer
  turns these into static-mesh sockets automatically)
- glTF only keeps UV maps a material actually uses; FBX keeps all. UV names are only checked for FBX/.blend.

## What gets checked
Part: schema, file naming, unique IDs, bounds vs contract (catches cm exports, wrong pivot,
swapped axes, with a hint), unapplied/negative transforms, material slots, UV channel count,
livery UVs inside 0..1 and overlap (rasterized, paintable faces only), triangle budgets per
LOD, LOD bounds drift, loose verts, 3+-face edges, zero-area faces, socket position/rotation,
skeleton bones for SK_ parts.
Assembly: schema, part versions (exact or 1.* / 1.2.*), parent/child sockets exist, one root,
no cycles, solved placement of every instance, assembled bounds vs envelope, total mass,
livery only touching paintable slots, decals on paintable slots.
