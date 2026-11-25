#!/usr/bin/env python3
"""
nodrone_part_validator.py  -  check exported parts and assemblies against the Nodrone contract.

Canonical frame: meters, +Z up, +X forward, +Y left, ground at Z = 0 (Blender space).
Each part ships as  <PartId>.glb|.gltf|.fbx|.blend  plus  <PartId>.part.json  (same folder).

Inside Blender (full mesh checks):
  blender --background --factory-startup --python nodrone_part_validator.py -- \
      --parts ./library --assembly ./ASM_Car.json --report report.json
With the bpy pip module:            python nodrone_part_validator.py --parts ./library ...
Plain Python (contracts/assembly only, CI-friendly):
  python nodrone_part_validator.py --parts ./library --assembly ./ASM_Car.json --contracts-only
Exit code 0 = all pass, 1 = at least one error (or warning with --strict), 2 = usage error.
"""
import sys, os, re, json, math, glob, argparse

try:
    import bpy  # noqa
    import numpy as np
except ImportError:
    bpy = None
    np = None

HERE = os.path.dirname(os.path.abspath(__file__))
MESH_EXT = (".glb", ".gltf", ".fbx", ".blend")
SOCKET_PREFIX = "SOCKET_"       # same prefix Unreal's FBX importer turns into static-mesh sockets
DEFAULT_TOL = 0.005             # 5 mm
DEFAULT_SOCKET_TOL = 0.002      # 2 mm
ROT_TOL_DEG = 0.5


# ------------------------------------------------------------------ mini JSON-schema (subset) validator
_TYPES = {"object": dict, "array": list, "string": str, "boolean": bool, "null": type(None)}

def _type_ok(v, t):
    if t == "number":
        return isinstance(v, (int, float)) and not isinstance(v, bool)
    if t == "integer":
        return isinstance(v, int) and not isinstance(v, bool)
    return isinstance(v, _TYPES[t])

def _resolve(s, root):
    while isinstance(s, dict) and "$ref" in s:
        node = root
        for k in s["$ref"][2:].split("/"):
            node = node[k]
        s = node
    return s

def schema_errors(v, schema, root, path="$"):
    """Supports type, const, enum, pattern, min/max, exclusiveMinimum, required, properties,
    additionalProperties (bool or schema), items, minItems, maxItems, allOf, if/then, $ref (#/...)."""
    s = _resolve(schema, root)
    errs = []
    t = s.get("type")
    if t is not None:
        ts = t if isinstance(t, list) else [t]
        if not any(_type_ok(v, x) for x in ts):
            return [f"{path}: expected {t}, got {type(v).__name__}"]
    if "const" in s and v != s["const"]:
        errs.append(f"{path}: must be {s['const']!r}, got {v!r}")
    if "enum" in s and v not in s["enum"]:
        errs.append(f"{path}: {v!r} not one of {s['enum']}")
    if isinstance(v, str) and "pattern" in s and not re.search(s["pattern"], v):
        errs.append(f"{path}: {v!r} does not match {s['pattern']}")
    if _type_ok(v, "number"):
        if "minimum" in s and v < s["minimum"]:
            errs.append(f"{path}: {v} < minimum {s['minimum']}")
        if "maximum" in s and v > s["maximum"]:
            errs.append(f"{path}: {v} > maximum {s['maximum']}")
        if "exclusiveMinimum" in s and v <= s["exclusiveMinimum"]:
            errs.append(f"{path}: {v} must be > {s['exclusiveMinimum']}")
    if isinstance(v, dict):
        for k in s.get("required", []):
            if k not in v:
                errs.append(f"{path}: missing required '{k}'")
        props = s.get("properties", {})
        addl = s.get("additionalProperties", True)
        for k, val in v.items():
            if k in props:
                errs += schema_errors(val, props[k], root, f"{path}.{k}")
            elif addl is False:
                errs.append(f"{path}: unknown field '{k}'")
            elif isinstance(addl, dict):
                errs += schema_errors(val, addl, root, f"{path}.{k}")
    if isinstance(v, list):
        if "minItems" in s and len(v) < s["minItems"]:
            errs.append(f"{path}: needs at least {s['minItems']} items")
        if "maxItems" in s and len(v) > s["maxItems"]:
            errs.append(f"{path}: at most {s['maxItems']} items")
        if "items" in s:
            for i, it in enumerate(v):
                errs += schema_errors(it, s["items"], root, f"{path}[{i}]")
    for sub in s.get("allOf", []):
        errs += schema_errors(v, sub, root, path)
    if "if" in s and not schema_errors(v, s["if"], root, path) and "then" in s:
        errs += schema_errors(v, s["then"], root, path)
    return errs


# ------------------------------------------------------------------ small math (no numpy needed)
def euler_xyz_deg_to_m3(e):
    x, y, z = (math.radians(a) for a in e)
    cx, sx, cy, sy, cz, sz = math.cos(x), math.sin(x), math.cos(y), math.sin(y), math.cos(z), math.sin(z)
    # Blender 'XYZ' euler: R = Rz @ Ry @ Rx
    return [[cz*cy, cz*sy*sx - sz*cx, cz*sy*cx + sz*sx],
            [sz*cy, sz*sy*sx + cz*cx, sz*sy*cx - cz*sx],
            [-sy,   cy*sx,            cy*cx]]

def m4(rot3=None, loc=(0, 0, 0)):
    r = rot3 or [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
    return [r[0] + [loc[0]], r[1] + [loc[1]], r[2] + [loc[2]], [0, 0, 0, 1]]

def m4mul(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(4)) for j in range(4)] for i in range(4)]

def m4inv_rigid(m):
    r = [[m[j][i] for j in range(3)] for i in range(3)]
    t = [-sum(r[i][k] * m[k][3] for k in range(3)) for i in range(3)]
    return m4(r, t)

def m4pt(m, p):
    return [sum(m[i][k] * p[k] for k in range(3)) + m[i][3] for i in range(3)]

def socket_m4(sock):
    return m4(euler_xyz_deg_to_m3(sock.get("rotation_deg", [0, 0, 0])), sock["location"])

def rot_angle_deg(ra, rb):
    tr = sum(ra[k][i] * rb[k][i] for i in range(3) for k in range(3))  # trace(Ra^T Rb)
    return math.degrees(math.acos(max(-1.0, min(1.0, (tr - 1) / 2))))


# ------------------------------------------------------------------ report helpers
class Report:
    def __init__(self, kind, name, path):
        self.d = {"kind": kind, "name": name, "file": path, "status": "pass", "errors": [], "warnings": [], "stats": {}}
    def err(self, code, msg):
        self.d["errors"].append({"code": code, "message": msg}); self.d["status"] = "fail"
    def warn(self, code, msg):
        self.d["warnings"].append({"code": code, "message": msg})
    def finish(self, strict):
        if strict and self.d["warnings"] and self.d["status"] == "pass":
            self.d["status"] = "fail"
        return self.d

def fmt(v):
    return "(" + ", ".join(f"{x:.4f}" for x in v) + ")"


# ------------------------------------------------------------------ contract-level checks (no Blender)
def check_contract_semantics(c, rep):
    b = c.get("bounds", {})
    if "min" in b and "max" in b and any(b["min"][i] >= b["max"][i] for i in range(3)):
        rep.err("BOUNDS_INVERTED", "bounds.min must be < bounds.max on every axis")
    slots = [m["slot"] for m in c.get("materials", [])]
    if len(slots) != len(set(slots)):
        rep.err("DUP_SLOT", "duplicate material slot names")
    if any(m.get("paintable") for m in c.get("materials", [])) and "livery_channel" not in c.get("uv", {}):
        rep.warn("NO_LIVERY_UV", "part has paintable slots but uv.livery_channel is not set")
    uv = c.get("uv", {})
    if "livery_channel" in uv and uv["livery_channel"] >= uv.get("channel_count", 1):
        rep.err("LIVERY_UV_RANGE", "uv.livery_channel >= uv.channel_count")
    if "names" in uv and len(uv["names"]) != uv.get("channel_count"):
        rep.err("UV_NAMES_COUNT", "uv.names length must equal uv.channel_count")
    names = [s["name"] for s in c.get("sockets", [])]
    if len(names) != len(set(names)):
        rep.err("DUP_SOCKET", "duplicate socket names")
    at = c.get("attaches_to")
    if at and at["via_socket"] not in names:
        rep.err("ATTACH_SOCKET", f"attaches_to.via_socket '{at['via_socket']}' is not one of this part's sockets")
    lods = c.get("lods", {})
    if lods.get("strategy") in ("manual", "both"):
        lv = sorted(l["level"] for l in lods.get("levels", []))
        if not lv or lv[0] != 0 or lv != list(range(len(lv))):
            rep.err("LOD_LEVELS", "manual LODs must declare consecutive levels starting at 0")
    if c.get("source", {}).get("placeholder"):
        rep.warn("PLACEHOLDER", "source marked as placeholder (e.g. Rodin stand-in awaiting CAD)")


# ------------------------------------------------------------------ Blender mesh checks
def _clear_scene():
    for coll in (bpy.data.objects, bpy.data.meshes, bpy.data.materials, bpy.data.armatures,
                 bpy.data.images, bpy.data.cameras, bpy.data.lights, bpy.data.actions):
        for item in list(coll):
            try:
                coll.remove(item)
            except Exception:
                pass

def _import(path):
    ext = os.path.splitext(path)[1].lower()
    if ext == ".blend":
        bpy.ops.wm.open_mainfile(filepath=path)
        return
    _clear_scene()
    if ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=path)
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=path)

def _world_verts(obj):
    me = obj.data
    co = np.empty(len(me.vertices) * 3, dtype=np.float32)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3).astype(np.float64)
    M = np.array(obj.matrix_world, dtype=np.float64)
    return co @ M[:3, :3].T + M[:3, 3]

def _uv_array(me, idx):
    layer = me.uv_layers[idx]
    uv = np.empty(len(me.loops) * 2, dtype=np.float32)
    try:
        layer.data.foreach_get("uv", uv)
    except Exception:
        layer.uv.foreach_get("vector", uv)
    return uv.reshape(-1, 2)

def _uv_overlap(tri_uv, res=512):
    """Rasterize UV triangles; return (overlap_fraction, covered_fraction). Strict inside test,
    so pixels exactly on shared edges never count as overlap."""
    cnt = np.zeros((res, res), dtype=np.uint16)
    P = tri_uv * res
    for a, b, c in P:
        area = (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0])
        if abs(area) < 1e-9:
            continue
        xs = (a[0], b[0], c[0]); ys = (a[1], b[1], c[1])
        x0 = max(int(math.floor(min(xs))), 0); x1 = min(int(math.ceil(max(xs))), res)
        y0 = max(int(math.floor(min(ys))), 0); y1 = min(int(math.ceil(max(ys))), res)
        if x1 <= x0 or y1 <= y0:
            continue
        X, Y = np.meshgrid(np.arange(x0, x1) + 0.5, np.arange(y0, y1) + 0.5)
        def ef(p, q):
            return (q[0]-p[0])*(Y-p[1]) - (q[1]-p[1])*(X-p[0])
        w0, w1, w2 = ef(b, c), ef(c, a), ef(a, b)
        inside = ((w0 > 0) & (w1 > 0) & (w2 > 0)) | ((w0 < 0) & (w1 < 0) & (w2 < 0))
        cnt[y0:y1, x0:x1] += inside.astype(np.uint16)
    covered = int((cnt > 0).sum())
    over = int((cnt > 1).sum())
    return (over / covered if covered else 0.0), covered / float(res * res)

def _bounds_hint(exp_min, exp_max, act_min, act_max):
    es = [exp_max[i] - exp_min[i] for i in range(3)]
    as_ = [act_max[i] - act_min[i] for i in range(3)]
    ratios = [as_[i] / es[i] for i in range(3) if es[i] > 1e-6]
    if ratios and all(abs(r - 100) < 3 for r in ratios):
        return "size is ~100x the contract: exported in centimeters (check FBX unit scale / Apply Scalings)"
    if ratios and all(abs(r - 0.01) < 0.0005 for r in ratios):
        return "size is ~1/100 of the contract: a 0.01 scale was applied twice"
    if all(abs(as_[i] - es[i]) < max(0.01, 0.01 * es[i]) for i in range(3)):
        off = [act_min[i] - exp_min[i] for i in range(3)]
        return f"size matches but offset by {fmt(off)} m: origin/pivot is in the wrong place"
    if sorted(round(x, 2) for x in as_) == sorted(round(x, 2) for x in es):
        return "same dimensions on different axes: up/forward axis export settings are wrong"
    return "dimensions differ from the spec"

def check_mesh(c, path, rep):
    pid = c["part_id"]
    ext = os.path.splitext(path)[1].lower()
    try:
        _import(path)
    except Exception as e:
        rep.err("IMPORT_FAILED", f"could not import: {e}"); return
    scene_objs = list(bpy.context.scene.objects)
    meshes = [o for o in scene_objs if o.type == "MESH"]
    lod_re = re.compile(rf"^{re.escape(pid)}(?:_LOD(\d+))?$")
    lods = {}
    for o in meshes:
        m = lod_re.match(o.name)
        if m:
            lods[int(m.group(1) or 0)] = o
        else:
            rep.warn("STRAY_MESH", f"mesh object '{o.name}' does not follow {pid} / {pid}_LODn naming")
    if 0 not in lods:
        rep.err("NO_LOD0", f"no mesh object named '{pid}' (or '{pid}_LOD0')"); return
    lod0 = lods[0]

    # transforms
    for lvl, o in sorted(lods.items()):
        M = o.matrix_world
        loc, rot, scl = M.decompose()
        if M.to_3x3().determinant() < 0:
            rep.err("NEGATIVE_SCALE", f"{o.name}: negative scale (mirrored); apply transforms and fix normals")
        if any(abs(s - 1) > 1e-4 for s in scl):
            rep.err("UNAPPLIED_SCALE", f"{o.name}: object scale {fmt(scl)}; apply scale before export")
        if rot.angle > math.radians(0.01):
            rep.err("UNAPPLIED_ROTATION", f"{o.name}: object rotation {math.degrees(rot.angle):.2f} deg; apply rotation before export")
        if loc.length > 1e-5:
            rep.warn("OBJECT_OFFSET", f"{o.name}: object origin at {fmt(loc)}; pivot should be the object origin at (0,0,0)")

    # bounds (world space, so wrong pivot or unit scale both show up)
    wv = _world_verts(lod0)
    if len(wv) == 0:
        rep.err("EMPTY_MESH", f"{lod0.name} has no vertices"); return
    amin, amax = wv.min(0).tolist(), wv.max(0).tolist()
    rep.d["stats"]["bounds_min"] = [round(x, 5) for x in amin]
    rep.d["stats"]["bounds_max"] = [round(x, 5) for x in amax]
    b = c["bounds"]; tol = b.get("tolerance_m", DEFAULT_TOL)
    dev = max(max(abs(amin[i] - b["min"][i]), abs(amax[i] - b["max"][i])) for i in range(3))
    rep.d["stats"]["bounds_max_deviation_m"] = round(dev, 6)
    if dev > tol:
        rep.err("BOUNDS", f"bounds {fmt(amin)}..{fmt(amax)} vs contract {fmt(b['min'])}..{fmt(b['max'])} "
                          f"(off by {dev*1000:.1f} mm > {tol*1000:.1f} mm). Hint: {_bounds_hint(b['min'], b['max'], amin, amax)}")

    # materials
    me = lod0.data
    slots = [ms.material.name if ms.material else None for ms in lod0.material_slots]
    if None in slots:
        rep.err("EMPTY_SLOT", "a material slot has no material assigned")
    want = [m["slot"] for m in c["materials"]]
    have = [s for s in slots if s]
    missing = [s for s in want if s not in have]
    extra = [s for s in have if s not in want]
    if missing:
        rep.err("MISSING_SLOT", f"material slots missing: {missing}")
    if extra:
        rep.err("EXTRA_SLOT", f"material slots not in contract: {extra} (names must match exactly; '.001' suffixes count)")
    me.calc_loop_triangles()
    nt = len(me.loop_triangles)
    tri_loops = np.empty(nt * 3, dtype=np.int32); me.loop_triangles.foreach_get("loops", tri_loops)
    tri_loops = tri_loops.reshape(-1, 3)
    tri_mat = np.empty(nt, dtype=np.int32); me.loop_triangles.foreach_get("material_index", tri_mat)
    used = set(tri_mat.tolist())
    for i, s in enumerate(slots):
        if s in want and i not in used:
            rep.warn("UNUSED_SLOT", f"slot '{s}' has no faces assigned")
    rep.d["stats"]["material_slots"] = slots

    # UVs
    uvc = c["uv"]
    n_uv = len(me.uv_layers)
    rep.d["stats"]["uv_channels"] = [l.name for l in me.uv_layers]
    if n_uv != uvc["channel_count"]:
        hint = " (glTF exports only UV maps that a material uses; FBX keeps all)" if ext in (".glb", ".gltf") and n_uv < uvc["channel_count"] else ""
        rep.err("UV_COUNT", f"{n_uv} UV channel(s), contract wants {uvc['channel_count']}{hint}")
    if "names" in uvc and ext in (".fbx", ".blend"):
        got = [l.name for l in me.uv_layers]
        if got[:len(uvc["names"])] != uvc["names"]:
            rep.err("UV_NAMES", f"UV channel names {got} != {uvc['names']}")
    if "livery_channel" in uvc and uvc["livery_channel"] < n_uv and nt:
        uv = _uv_array(me, uvc["livery_channel"])
        paint_idx = [i for i, s in enumerate(slots) if s in [m["slot"] for m in c["materials"] if m["paintable"]]]
        sel = np.isin(tri_mat, paint_idx) if paint_idx else np.ones(nt, bool)
        tuv = uv[tri_loops[sel]]
        if len(tuv):
            if tuv.min() < -1e-4 or tuv.max() > 1 + 1e-4:
                rep.err("LIVERY_UV_OUTSIDE", f"livery UVs leave 0..1 (range {tuv.min():.3f}..{tuv.max():.3f}); livery maps cannot tile")
            ov, cov = _uv_overlap(np.clip(tuv, 0, 1))
            rep.d["stats"]["livery_uv_overlap"] = round(ov, 4)
            rep.d["stats"]["livery_uv_coverage"] = round(cov, 4)
            lim = uvc.get("livery_max_overlap", 0.01)
            if ov > lim:
                rep.err("LIVERY_UV_OVERLAP", f"{ov*100:.1f}% of livery UV area overlaps (limit {lim*100:.1f}%); mirrored/stacked islands paint both sides the same")
            elif cov < 0.25:
                rep.warn("LIVERY_UV_SPARSE", f"livery UVs use only {cov*100:.0f}% of the map; decals will look soft")

    # geometry hygiene + LOD budgets
    lv = {l["level"]: l for l in c["lods"].get("levels", [])}
    strategy = c["lods"]["strategy"]
    tri_counts = {}
    for lvl, o in sorted(lods.items()):
        m2 = o.data; m2.calc_loop_triangles()
        tri_counts[lvl] = len(m2.loop_triangles)
        if lvl in lv and tri_counts[lvl] > lv[lvl]["max_triangles"]:
            rep.err("TRI_BUDGET", f"LOD{lvl}: {tri_counts[lvl]} triangles > budget {lv[lvl]['max_triangles']}")
    rep.d["stats"]["triangles"] = {f"LOD{k}": v for k, v in tri_counts.items()}
    if strategy in ("manual", "both"):
        for k in lv:
            if k not in lods:
                rep.err("MISSING_LOD", f"LOD{k} declared but no object '{pid}_LOD{k}'")
        ks = sorted(tri_counts)
        for a, b2 in zip(ks, ks[1:]):
            if tri_counts[b2] >= tri_counts[a]:
                rep.warn("LOD_NOT_DECREASING", f"LOD{b2} ({tri_counts[b2]}) is not lighter than LOD{a} ({tri_counts[a]})")
    elif len(lods) > 1:
        rep.warn("LODS_IGNORED", "strategy is 'nanite' but extra LOD meshes were exported")
    for lvl, o in sorted(lods.items()):
        if lvl == 0:
            continue
        v = _world_verts(o); size0 = np.array(amax) - np.array(amin)
        d = max(np.abs(v.min(0) - amin).max(), np.abs(v.max(0) - amax).max())
        if d > max(tol, 0.02 * size0.max()):
            rep.warn("LOD_BOUNDS", f"LOD{lvl} bounds drift {d*1000:.0f} mm from LOD0 (popping when switching)")
    edge_users = {}
    for p in me.polygons:
        for ek in p.edge_keys:
            edge_users[ek] = edge_users.get(ek, 0) + 1
    in_edge = set()
    for e in me.edges:
        in_edge.update(e.vertices)
    loose = len(me.vertices) - len(in_edge)
    if loose:
        rep.warn("LOOSE_VERTS", f"{loose} loose vertices")
    over = sum(1 for n in edge_users.values() if n > 2)
    if over:
        rep.warn("NON_MANIFOLD", f"{over} edges shared by 3+ faces (internal faces / bad CAD tessellation)")
    areas = np.empty(len(me.polygons), dtype=np.float32); me.polygons.foreach_get("area", areas)
    degen = int((areas < 1e-10).sum())
    if degen:
        rep.warn("DEGENERATE_FACES", f"{degen} zero-area faces")
    rep.d["stats"]["open_edges"] = sum(1 for n in edge_users.values() if n == 1)

    # sockets (empties named SOCKET_<name>, parented to the LOD0 mesh)
    found = {o.name[len(SOCKET_PREFIX):]: o for o in scene_objs if o.type == "EMPTY" and o.name.startswith(SOCKET_PREFIX)}
    for s in c["sockets"]:
        o = found.get(s["name"])
        if o is None:
            rep.err("MISSING_SOCKET", f"no empty named '{SOCKET_PREFIX}{s['name']}'"); continue
        stol = s.get("tolerance_m", DEFAULT_SOCKET_TOL)
        loc = list(o.matrix_world.translation)
        d = math.dist(loc, s["location"])
        if d > stol:
            rep.err("SOCKET_POSITION", f"socket '{s['name']}' at {fmt(loc)}, contract {fmt(s['location'])} ({d*1000:.1f} mm off)")
        if "rotation_deg" in s:
            ra = [list(r) for r in o.matrix_world.to_3x3().normalized()]
            ang = rot_angle_deg(ra, euler_xyz_deg_to_m3(s["rotation_deg"]))
            if ang > ROT_TOL_DEG:
                rep.err("SOCKET_ROTATION", f"socket '{s['name']}' rotated {ang:.2f} deg away from contract")
        if o.parent != lod0:
            rep.warn("SOCKET_PARENT", f"socket '{s['name']}' is not parented to '{lod0.name}' (Unreal only picks up SOCKET_ empties parented to the mesh)")
    for name in found:
        if name not in [s["name"] for s in c["sockets"]]:
            rep.warn("EXTRA_SOCKET", f"socket '{name}' is not in the contract")

    # skeleton
    arms = [o for o in scene_objs if o.type == "ARMATURE"]
    if pid.startswith("SK_"):
        if not arms:
            rep.err("NO_ARMATURE", "SK_ part has no armature")
        else:
            bones = {b.name for a in arms for b in a.data.bones}
            miss = [b for b in c.get("skeleton", {}).get("required_bones", []) if b not in bones]
            if miss:
                rep.err("MISSING_BONES", f"required bones missing: {miss}")
    elif arms:
        rep.warn("UNEXPECTED_ARMATURE", "SM_ part contains an armature; use the SK_ prefix for skeletal parts")


# ------------------------------------------------------------------ assembly checks (no Blender)
def version_ok(spec, actual):
    if "*" not in spec:
        return spec == actual
    pre = spec.split("*")[0]
    return actual.startswith(pre)

def check_assembly(a, library, rep, asm_schema):
    for e in schema_errors(a, asm_schema, asm_schema):
        rep.err("SCHEMA", e)
    if rep.d["errors"]:
        return
    inst = {}
    for p in a["parts"]:
        if p["instance"] in inst:
            rep.err("DUP_INSTANCE", f"instance '{p['instance']}' used twice")
        inst[p["instance"]] = p
    roots = [p for p in a["parts"] if "parent" not in p]
    if len(roots) != 1:
        rep.err("ROOTS", f"exactly one root part (no parent) required, found {len(roots)}")
    for p in a["parts"]:
        c = library.get(p["part_id"])
        if c is None:
            rep.err("UNKNOWN_PART", f"{p['instance']}: part '{p['part_id']}' has no contract in the library"); continue
        if not version_ok(p["version"], c["version"]):
            rep.err("VERSION", f"{p['instance']}: wants {p['part_id']} {p['version']}, library has {c['version']}")
        if "parent" in p:
            par = inst.get(p["parent"]["instance"])
            if par is None:
                rep.err("UNKNOWN_PARENT", f"{p['instance']}: parent instance '{p['parent']['instance']}' not found"); continue
            pc = library.get(par["part_id"])
            if pc and p["parent"]["socket"] not in [s["name"] for s in pc["sockets"]]:
                rep.err("PARENT_SOCKET", f"{p['instance']}: parent '{par['part_id']}' has no socket '{p['parent']['socket']}'")
            cs = p.get("child_socket") or (c.get("attaches_to") or {}).get("via_socket")
            if not cs:
                rep.err("CHILD_SOCKET", f"{p['instance']}: no child_socket and the part has no attaches_to.via_socket")
            elif cs not in [s["name"] for s in c["sockets"]]:
                rep.err("CHILD_SOCKET", f"{p['instance']}: part '{p['part_id']}' has no socket '{cs}'")
            at = c.get("attaches_to")
            if pc and at and at["category"] != pc["category"]:
                rep.warn("CATEGORY", f"{p['instance']}: {p['part_id']} expects a '{at['category']}' parent, got '{pc['category']}'")
    # cycles
    for p in a["parts"]:
        seen, cur = set(), p
        while cur and "parent" in cur:
            if cur["instance"] in seen:
                rep.err("CYCLE", f"parent cycle through '{p['instance']}'"); break
            seen.add(cur["instance"]); cur = inst.get(cur["parent"]["instance"])
    if rep.d["errors"]:
        return
    # solve placements: child_world = parent_world @ S_parent @ inv(S_child)
    world = {}
    def solve(name, depth=0):
        if name in world:
            return world[name]
        p = inst[name]; c = library[p["part_id"]]
        if "parent" not in p:
            world[name] = m4()
        else:
            pw = solve(p["parent"]["instance"], depth + 1)
            pc = library[inst[p["parent"]["instance"]]["part_id"]]
            sp = next(s for s in pc["sockets"] if s["name"] == p["parent"]["socket"])
            cs_name = p.get("child_socket") or c["attaches_to"]["via_socket"]
            sc = next(s for s in c["sockets"] if s["name"] == cs_name)
            world[name] = m4mul(m4mul(pw, socket_m4(sp)), m4inv_rigid(socket_m4(sc)))
        return world[name]
    lo, hi = [1e18] * 3, [-1e18] * 3
    placements = {}
    total_mass = 0.0
    for name in inst:
        W = solve(name); c = library[inst[name]["part_id"]]
        b = c["bounds"]
        for x in (b["min"][0], b["max"][0]):
            for y in (b["min"][1], b["max"][1]):
                for z in (b["min"][2], b["max"][2]):
                    q = m4pt(W, [x, y, z])
                    lo = [min(lo[i], q[i]) for i in range(3)]; hi = [max(hi[i], q[i]) for i in range(3)]
        placements[name] = {"part_id": inst[name]["part_id"], "location": [round(W[i][3], 5) for i in range(3)]}
        total_mass += c["mass_kg"]
    rep.d["stats"]["placements"] = placements
    rep.d["stats"]["assembled_bounds_min"] = [round(x, 4) for x in lo]
    rep.d["stats"]["assembled_bounds_max"] = [round(x, 4) for x in hi]
    rep.d["stats"]["total_mass_kg"] = round(total_mass, 3)
    if lo[2] < -0.01:
        rep.warn("BELOW_GROUND", f"assembled car reaches Z = {lo[2]:.3f} m, below the ground plane")
    env = a.get("envelope")
    if env:
        t = env.get("tolerance_m", DEFAULT_TOL)
        if any(lo[i] < env["min"][i] - t or hi[i] > env["max"][i] + t for i in range(3)):
            rep.err("ENVELOPE", f"assembled bounds {fmt(lo)}..{fmt(hi)} exceed envelope {fmt(env['min'])}..{fmt(env['max'])}")
    # livery
    lv = a.get("livery")
    if lv:
        paint = {m["slot"] for p in inst.values() if p["part_id"] in library for m in library[p["part_id"]]["materials"] if m["paintable"]}
        allslots = {m["slot"] for p in inst.values() if p["part_id"] in library for m in library[p["part_id"]]["materials"]}
        for s, val in lv["slots"].items():
            if s not in allslots:
                rep.err("LIVERY_SLOT", f"livery slot '{s}' does not exist on any part in this assembly")
            elif s not in paint:
                rep.err("LIVERY_NOT_PAINTABLE", f"livery overrides '{s}', which is not marked paintable")
            if "mask_colors" in val:
                chans = {m.get("mask_channel") for p in inst.values() if p["part_id"] in library for m in library[p["part_id"]]["materials"] if m["slot"] == s}
                if chans == {None}:
                    rep.warn("MASK_UNUSED", f"livery gives mask_colors for '{s}' but the slot declares no mask_channel")
        for d in lv.get("decals", []):
            if d["slot"] not in paint:
                rep.err("DECAL_SLOT", f"decal '{d['texture']}' targets non-paintable slot '{d['slot']}'")


# ------------------------------------------------------------------ main
def _args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    ap = argparse.ArgumentParser(description="Validate Nodrone parts and assemblies")
    ap.add_argument("--parts", nargs="*", default=[], help="folders and/or files (.glb/.gltf/.fbx/.blend/.part.json)")
    ap.add_argument("--assembly", nargs="*", default=[], help="assembly contract JSON file(s)")
    ap.add_argument("--schemas", default=os.path.join(HERE, "schemas"))
    ap.add_argument("--report", default="validation_report.json")
    ap.add_argument("--contracts-only", action="store_true", help="skip mesh checks (works without Blender)")
    ap.add_argument("--strict", action="store_true", help="treat warnings as failures")
    return ap.parse_args(argv)

def main():
    a = _args()
    part_schema = json.load(open(os.path.join(a.schemas, "part-contract-1.0.schema.json")))
    asm_schema = json.load(open(os.path.join(a.schemas, "assembly-contract-1.0.schema.json")))
    mesh_mode = not a.contracts_only
    if mesh_mode and bpy is None:
        print("bpy not available: running contract/assembly checks only (use Blender for mesh checks)")
        mesh_mode = False

    contracts = []
    for p in a.parts:
        if os.path.isdir(p):
            contracts += sorted(glob.glob(os.path.join(p, "**", "*.part.json"), recursive=True))
        elif p.endswith(".part.json"):
            contracts.append(p)
        elif p.lower().endswith(MESH_EXT):
            contracts.append(os.path.splitext(p)[0] + ".part.json")
    contracts = list(dict.fromkeys(contracts))

    reports, library = [], {}
    for cp in contracts:
        rep = Report("part", os.path.basename(cp).replace(".part.json", ""), cp)
        try:
            c = json.load(open(cp))
        except Exception as e:
            rep.err("JSON", f"cannot read contract: {e}"); reports.append(rep.finish(a.strict)); continue
        for e in schema_errors(c, part_schema, part_schema):
            rep.err("SCHEMA", e)
        if not rep.d["errors"]:
            check_contract_semantics(c, rep)
        pid = c.get("part_id", rep.d["name"])
        rep.d["name"] = pid
        stem = os.path.basename(cp)[:-len(".part.json")]
        if stem != pid:
            rep.err("FILENAME", f"contract file '{stem}.part.json' must be named after part_id '{pid}'")
        if pid in library:
            rep.err("DUP_PART", f"part_id '{pid}' defined twice")
        elif not rep.d["errors"]:
            library[pid] = c
        meshes = [os.path.splitext(cp)[0][:-len(".part")] + e for e in MESH_EXT]
        meshes = [m for m in meshes if os.path.exists(m)]
        if meshes:
            rep.d["file"] = meshes[0]
        if mesh_mode and not [e for e in rep.d["errors"] if e["code"] == "SCHEMA"]:
            if not meshes:
                rep.err("NO_MESH", "no .glb/.gltf/.fbx/.blend next to the contract")
            else:
                check_mesh(c, meshes[0], rep)
        reports.append(rep.finish(a.strict))

    for ap_ in a.assembly:
        rep = Report("assembly", os.path.basename(ap_), ap_)
        try:
            asm = json.load(open(ap_))
            rep.d["name"] = asm.get("assembly_id", rep.d["name"])
            check_assembly(asm, library, rep, asm_schema)
        except Exception as e:
            rep.err("JSON", f"cannot read assembly: {e}")
        reports.append(rep.finish(a.strict))

    summary = {"mesh_checks": mesh_mode, "passed": sum(r["status"] == "pass" for r in reports),
               "failed": sum(r["status"] == "fail" for r in reports), "reports": reports}
    with open(a.report, "w") as f:
        json.dump(summary, f, indent=2)
    for r in reports:
        print(f"[{r['status'].upper():4}] {r['kind']:8} {r['name']}  ({len(r['errors'])} errors, {len(r['warnings'])} warnings)")
        for e in r["errors"]:
            print(f"        ERROR {e['code']}: {e['message']}")
        for w in r["warnings"]:
            print(f"        warn  {w['code']}: {w['message']}")
    print(f"{summary['passed']} passed, {summary['failed']} failed -> {a.report}")
    return 1 if summary["failed"] else 0

if __name__ == "__main__":
    code = main()
    sys.stdout.flush()
    if code:
        sys.exit(code)
