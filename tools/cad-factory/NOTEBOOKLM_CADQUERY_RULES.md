# Factory CAD Grounding Sheet — CadQuery 2.8 / OpenCASCADE 7.9

Use this specification whenever generating parametric 3D CAD scripts for our local `cad-factory` compiler. Every script must compile cleanly on the first run with zero manual fixes.

---

## 1. Target Runtime & Coordinate Contract

- **Engine**: `CadQuery 2.8.0` (`cadquery-ocp 7.9.3`, Python 3.12)
- **Units**: **millimeters (`mm`)** strictly (Blender/UE5 importers apply `0.001` scale to meters).
- **Coordinate System**: Right-handed, **`+Z` Up**, **`+X` Forward**, **`+Y` Left / Outboard**.
- **Origin `(0, 0, 0)`**: Must sit on the part's primary mounting socket (`SOCKET_*`) or rotational datum face — never arbitrary world coordinates.
- **No Unexecuted Audit Claims**: Never invent "Verified" bounding-box tables in prose. Always emit Python audit code that computes real values at execution time; in prose, label estimates as *"Target / Expected (pending local compile)"*.

---

## 2. Hard Rules to Prevent Common CadQuery Failures

### Rule A — Never Trust `Workplane("XZ")` Extrusion Direction
In CadQuery, `Workplane("XZ")` has normal **`(0, -1, 0)`** (`X × Z = -Y`), which extrudes **backwards**.
Always construct an explicit plane helper and verify all 3 axes (`yDir = normal × xDir`):

```python
import cadquery as cq

def plane_outboard_y(y_pos: float) -> cq.Plane:
    """Normal points strictly +Y (outboard). Local x = +X (forward), local y = -Z (down!)."""
    return cq.Plane(origin=(0.0, y_pos, 0.0), xDir=(1.0, 0.0, 0.0), normal=(0.0, 1.0, 0.0))

def plane_outboard_y_zup(y_pos: float) -> cq.Plane:
    """Normal points strictly +Y (outboard). Local x = -X, local y = +Z (up!)."""
    return cq.Plane(origin=(0.0, y_pos, 0.0), xDir=(-1.0, 0.0, 0.0), normal=(0.0, 1.0, 0.0))
```

> **Watch `yDir`**: Because `yDir = normal × xDir`, always check whether local `y` in your 2D sketch points `+Z` or `-Z` before placing asymmetric features (calipers, brackets, aero mounts).

### Rule B — Keep Discrete Multi-Body Solids (No Monolithic `fuse()`)
- Every component with a distinct material, motion, or BOM role **must remain a separate named solid** inside one `cq.Assembly()`.
- Naming convention: `BodyA_<PartName>`, `BodyB_<PartName>`, etc., mapped to explicit material slots (`M_Rim_SatinBlack`, `M_Hub_AnodizedOrange`, `M_Carbon_Aero`, etc.).
- Use **`assy.export(step_path)`** (CadQuery 2.8 deprecated `assy.save()`).

### Rule C — Batch Patterns in One Operation (Never Loop 50+ `.cut()` Calls)
Calling `.cut()` inside a loop over 100+ holes stalls OpenCASCADE. Always collect coordinates and execute **one compound boolean**:

```python
drills = (
    cq.Workplane(plane_outboard_y(y_start))
    .pushPoints(hole_pts)
    .circle(hole_dia / 2.0)
    .extrude(depth)
)
part = part.cut(drills)
```

### Rule D — Protect Bores, Clearances & Fillets
- **Bores last**: Re-cut critical center bores, pin holes, and rotor slots *after* unioning spokes/flanges so nothing accidentally plugs a bore.
- **Avoid brittle post-boolean `.fillet()` on complex intersections**: Prefer putting chamfers/radii directly into revolved 2D polylines (`revolve()`) or loft profiles, and wrap optional finishing fillets in `try/except`.
- **Revolve axis rule**: For parts symmetric around the `Y` axis, sketch the half-profile in `Workplane("XY")` with `x >= 0` (radius) and `y` (axial position), then `.revolve(360.0, (0, 0, 0), (0, 1, 0))`.

### Rule E — Freeform Aero / Lofted Surfaces
- For wings, ducts, and fairings: place closed 2D airfoil/section wires along spanwise stations using explicit `cq.Plane` frames, then `.loft(ruled=False)` (or `.sweep(path_wire)`).
- Always cap and verify `shape.isValid()` and `shape.Volume() > 0`.

---

## 3. Required Script Structure & Dual Export Contract

Every generated script must follow this exact template:

1. **Top-level `PARAMS` dict** — all key dimensions in one place so a caller can mutate any parameter and recompile.
2. **One builder function per discrete body** (`build_body_a(params)`, `build_body_b(params)`, ...).
3. **Real OpenCASCADE audit block** checking every solid:
   - `shape.isValid() == True`
   - `len(shape.Solids()) >= 1` (prefer `== 1` per body)
   - `shape.Volume() > 0`
   - Exact `BoundingBox()` `(xmin..xmax, ymin..ymax, zmin..zmax)` in `mm`
   - **Note (CadQuery 2.8 API)**: `Compound` does not have `.isClosed()`. Inspect solids via `shape.Solids()` and `all(s.isValid() and s.Volume() > 0 for s in shape.Solids())`.
4. **Dual export** to a configurable `out_dir`:
   - Multi-body B-Rep **`.step`**: `assy.export(f"{out_dir}/{part_id}.step")`
   - Separate watertight **`.stl`** per named solid for Blender/UE5 ingestion:
     `cq.exporters.export(wp, f"{out_dir}/{part_id}_{name}.stl", tolerance=0.05, angularTolerance=0.1)`
   - Machine-readable **`{part_id}_audit.json`** containing parameters, material slot mapping, solid counts, volumes, and exact bounding boxes.
5. **Mutation sanity check (optional CLI flag `--check-mutation`)**: Re-runs the build with one primary dimension changed (e.g., width `+100 mm` or height `+20%`) and asserts all solids remain valid with positive volume.
