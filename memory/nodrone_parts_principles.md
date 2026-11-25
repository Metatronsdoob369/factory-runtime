# Nodrone Parts & Assembly Pipeline — Canonical Principles

Captured from architecture notes and mapped 1:1 to `tools/part-validator/nodrone_contract/` (v1.0) and factory tickets.

## 1. Put CAD at the Top (Rodin as Placeholder)
- For spec-accurate pieces (especially the body shell, which sets overall proportions and panel lines), **CAD is the master source**.
- **Rodin** fills in for parts without CAD data and acts as a **placeholder** until a CAD version replaces it.
- **Schema support (`part-contract-1.0.schema.json`)**: `source.kind` (`"cad" | "rodin" | "manual" | "scan"`), `source.spec_ref`, and `source.placeholder: true` explicitly track stand-ins vs CAD masters.

## 2. One Canonical Axis & Unit Convention
- Author and validate every part in **one canonical frame**: **meters (`m`), `+Z` up, `+X` forward, `+Y` left, ground at `Z = 0`** (Blender space).
- Avoid authoring in glTF Y-up (`Y = 0` ground) or Unreal centimeters (`cm`) upstream; let the **export post-pass** convert cleanly per target (`UE5` → cm/+X forward, `glTF / web / splat` → Y-up).
- **Schema support**: `frame: { units: "m", up: "+Z", forward: "+X" }` enforced by `nodrone_part_validator.py` (bounds checker catches accidental `cm` exports and axis swaps with diagnostic hints).

## 3. One Skeleton for Chaos Vehicles; Socket-Mounted `SM_` Wheels
- Unreal Chaos Vehicles expect **one skeletal mesh** (`SK_`) containing root + wheel + suspension bones — **not** separate `SK_Wheel` assets.
- Keep wheels swappable by attaching `SM_` wheel/rim meshes to **bone sockets** (`SOCKET_*`), so they follow the suspension rig without baking wheels into the skeleton.
- For **Nodrone flybys**, full Chaos physics is often unnecessary — **Sequencer animation** driving the rig/sockets is enough.
- **Schema support**: `part_id` enforces `SM_` vs `SK_`; `SK_` parts require `skeleton.required_bones`; swappable `SM_` parts bind via `sockets[]` (`SOCKET_*` empties) and `attaches_to.via_socket`.

## 4. Dedicated Non-Overlapping Livery UVs + RGB Mask Zones
- Give paintable body parts a **dedicated, non-overlapping livery UV channel** (`0..1`).
- Drive paint zones through an **RGB mask texture** (`mask_channel: R | G | B | A`) so **one Material Instance (`MI_*`)** handles all colorways, with decals layered on top.
- **Schema & Validator support**: `materials[].paintable`, `materials[].mask_channel`, `materials[].default_instance`, `uv.livery_channel`, `uv.livery_max_overlap`, verified via rasterized overlap checks on paintable faces only.

## 5. Expand and Enforce the Contract Fail-Closed on Import/Export
- Every part carries a strict sidecar contract (`<PartId>.part.json`): `part_id`, `version`, `materials` (slot names), `bounds`, `mass_kg`, `sockets`, and `lods`.
- Non-compliant parts are **rejected automatically** on import/post-pass (`TKT-005`: `validate-parts.sh` + `postpass_sarn_exports.py --validate-contract`).

## 6. Treat LODs per Target Output & Fan Out Per-Livery Render-and-Splat Jobs
- **Unreal Engine**: **Nanite** can replace manual LODs for static meshes (`lods.strategy: "nanite"` or `"both"`).
- **Splat / Web Viewer**: still requires **real manual LODs** (`_LOD1`, `_LOD2`, triangle budgets + bounds drift checks).
- **Livery Variant Fan-Out (Candidate `TKT-006`)**:
  - Multi-target export post-pass from one canonical `ASM_*.json` (UE5 cm FBX with sockets + web/splat Y-up glTF with real LODs).
  - Each livery variant in an assembly manifest spawns its own **render-and-splat job**, plugging directly into the existing render/splat scripts.
