# SPDX: Factory_Mesh_Pipeline internal tool
"""
Factory_Mesh_Pipeline Part Tools  -  Blender add-on (Blender 4.2 - 5.3)

Authors v1.0 <PartId>.part.json sidecars (matching part-contract-1.0.schema.json)
plus companion <PartId>.manifest.json checksum/provenance manifests, lints parts
against Factory_Mesh_Pipeline conventions and optional spec contracts, adds
lowercase SOCKET_<name> empties, and exports GLB/FBX with fail-closed validation.

Install: Edit > Preferences > Add-ons > Install from Disk > blender_part_tools.py
Panel:   3D Viewport > N sidebar > "Factory Mesh"

Canonical frame: meters, +Z up, +X forward, +Y left, ground at Z = 0; main mesh
named exactly <PartId>; LODs named <PartId>_LOD1.. ; scale/rotation applied;
origin = pivot; sockets are empties named SOCKET_<lowercase_name> parented to
the main mesh.
"""
bl_info = {
    "name": "Factory_Mesh_Pipeline Part Tools",
    "author": "Factory_Mesh_Pipeline",
    "version": (1, 1, 0),
    "blender": (4, 2, 0),
    "location": "View3D > Sidebar > Factory Mesh",
    "description": "Part Contract v1.0 sidecars, spec-driven bounds lint, socket tools, and gated export",
    "category": "Import-Export",
}

import bpy
import json
import os
import re
import math
import subprocess
import hashlib
import datetime
from mathutils import Vector, Matrix

CONTRACT_VERSION = "1.0"
CATEGORIES = [
    ("chassis", "Chassis / Body", ""),
    ("aero", "Aero Kit", ""),
    ("suspension", "Suspension", ""),
    ("wheel", "Wheel / Tire", ""),
    ("cockpit", "Cockpit", ""),
    ("driver", "Driver", ""),
    ("misc", "Misc", ""),
]
PIVOT_TYPES = [
    ("attach_point", "Attach Point", "Origin at mounting attach point"),
    ("vehicle_origin", "Vehicle Origin", "Origin on ground midway between axles"),
    ("geometric_center", "Geometric Center", "Origin at geometric center"),
]
LOD_STRATEGIES = [
    ("nanite", "Nanite (UE5 static)", ""),
    ("manual", "Manual LODs (Web/Splat)", ""),
    ("both", "Both (Nanite + Manual LODs)", ""),
]
SOURCE_KINDS = [
    ("cad", "CAD Master", ""),
    ("rodin", "Rodin (AI Placeholder)", ""),
    ("manual", "Manual", ""),
    ("scan", "3D Scan", ""),
]

ID_RE = re.compile(r"^(SM|SK)_[A-Z][A-Za-z0-9]*(_(FL|FR|RL|RR|L|R|C))?$")
SLOT_RE = re.compile(r"^M_[A-Za-z0-9_]+$")
SOCKET_NAME_RE = re.compile(r"^[a-z][a-z0-9_]*$")
DUP_RE = re.compile(r"\.\d{3}$")


# ---------------------------------------------------------------- helpers
def part_root(obj):
    """Return the main part mesh/armature for obj (handles selecting a LOD or socket)."""
    if obj is None:
        return None
    if obj.type == "EMPTY" and obj.name.startswith("SOCKET_") and obj.parent:
        obj = obj.parent
    m = re.match(r"^(.*)_LOD\d+$", obj.name)
    if m and m.group(1) in bpy.data.objects:
        obj = bpy.data.objects[m.group(1)]
    return obj if obj.type in {"MESH", "ARMATURE"} else None


def main_mesh(root):
    if root.type == "MESH":
        return root
    kids = [c for c in root.children if c.type == "MESH"]
    return kids[0] if kids else None


def lods_of(root):
    out = []
    for o in bpy.data.objects:
        m = re.match(r"^%s_LOD(\d+)$" % re.escape(root.name), o.name)
        if m and o.type == "MESH":
            out.append((int(m.group(1)), o))
    return [o for _, o in sorted(out, key=lambda t: t[0])]


def sockets_of(root):
    return sorted(
        [c for c in root.children_recursive if c.type == "EMPTY" and c.name.startswith("SOCKET_")],
        key=lambda o: o.name,
    )


def sanitize_socket_name(raw):
    nm = re.sub(r"[^a-z0-9_]", "_", (raw or "").strip().lower())
    nm = re.sub(r"_+", "_", nm).strip("_")
    if not nm or not nm[0].isalpha():
        nm = "mount" if not nm else f"s_{nm}"
    return nm


def tri_count(obj):
    me = obj.data
    me.calc_loop_triangles()
    return len(me.loop_triangles)


def rnd(v, n=6):
    return [round(float(x), n) for x in v]


def local_bounds(obj):
    """Bounds in the part's own frame (origin = pivot), evaluated geometry."""
    dg = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(dg)
    me = ev.to_mesh()
    try:
        if not me.vertices:
            return None
        xs = [v.co for v in me.vertices]
        mn = Vector((min(c.x for c in xs), min(c.y for c in xs), min(c.z for c in xs)))
        mx = Vector((max(c.x for c in xs), max(c.y for c in xs), max(c.z for c in xs)))
        return mn, mx
    finally:
        ev.to_mesh_clear()


def load_spec_doc(settings, spec_doc=None):
    if spec_doc is not None:
        return spec_doc
    sp = getattr(settings, "spec_contract_path", "") or ""
    if sp:
        abs_sp = bpy.path.abspath(sp)
        if os.path.isfile(abs_sp):
            with open(abs_sp, encoding="utf-8") as fh:
                return json.load(fh)
    return None


def uv_overlap_estimate(obj, uv_name, grid=256):
    """Fraction of covered UV cells hit by >1 triangle, plus out-of-0..1 flag."""
    me = obj.data
    if uv_name not in me.uv_layers:
        return None, None
    uvl = me.uv_layers[uv_name].data
    me.calc_loop_triangles()
    cnt = bytearray(grid * grid)
    out_of_range = False
    for tri in me.loop_triangles:
        p = [uvl[i].uv.copy() for i in tri.loops]
        for q in p:
            if q.x < -1e-4 or q.y < -1e-4 or q.x > 1 + 1e-4 or q.y > 1 + 1e-4:
                out_of_range = True
        (ax, ay), (bx, by), (cx, cy) = [(q.x * grid, q.y * grid) for q in p]
        d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if abs(d) < 1e-12:
            continue
        x0 = max(int(math.floor(min(ax, bx, cx))), 0)
        x1 = min(int(math.ceil(max(ax, bx, cx))), grid - 1)
        y0 = max(int(math.floor(min(ay, by, cy))), 0)
        y1 = min(int(math.ceil(max(ay, by, cy))), grid - 1)
        for gy in range(y0, y1 + 1):
            py = gy + 0.5
            for gx in range(x0, x1 + 1):
                px = gx + 0.5
                l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / d
                l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / d
                if l1 >= 0 and l2 >= 0 and l1 + l2 <= 1:
                    k = gy * grid + gx
                    if cnt[k] < 255:
                        cnt[k] += 1
    covered = sum(1 for c in cnt if c)
    over = sum(1 for c in cnt if c > 1)
    return (over / covered if covered else 0.0), out_of_range


def uv_used_by_material(obj, uv_name, uv_index):
    """GLB export drops UV maps no material references."""
    for slot in obj.material_slots:
        mat = slot.material
        if not (mat and mat.node_tree):
            continue
        for n in mat.node_tree.nodes:
            if n.type == "UVMAP" and n.uv_map == uv_name:
                return True
            if n.type == "NORMAL_MAP" and n.uv_map == uv_name:
                return True
            if n.type == "ATTRIBUTE" and n.attribute_name == uv_name:
                return True
    return uv_index == 0


# ---------------------------------------------------------------- settings
class FMP_SlotFlag(bpy.types.PropertyGroup):
    name: bpy.props.StringProperty()
    paintable: bpy.props.BoolProperty(name="Paintable", default=False)
    mask_channel: bpy.props.EnumProperty(
        name="Mask",
        items=[("NONE", "-", ""), ("R", "R", ""), ("G", "G", ""), ("B", "B", ""), ("A", "A", "")],
        default="NONE",
        description="Livery mask channel that drives this slot",
    )


def uv_enum(self, context):
    root = part_root(context.active_object)
    mesh = main_mesh(root) if root else None
    items = [("NONE", "None", "No livery UV channel")]
    if mesh:
        for i, uv in enumerate(mesh.data.uv_layers):
            items.append((uv.name, f"{i}: {uv.name}", ""))
    return items


class FMP_PartSettings(bpy.types.PropertyGroup):
    part_id: bpy.props.StringProperty(name="Part ID", description="Defaults to the object name")
    version: bpy.props.StringProperty(name="Version", default="1.0.0")
    category: bpy.props.EnumProperty(name="Category", items=CATEGORIES, default="misc")
    pivot_type: bpy.props.EnumProperty(name="Pivot", items=PIVOT_TYPES, default="attach_point")
    mass_kg: bpy.props.FloatProperty(name="Mass (kg)", default=1.0, min=0.001, precision=3)
    livery_uv: bpy.props.EnumProperty(name="Livery UV", items=uv_enum)
    lod_strategy: bpy.props.EnumProperty(name="LOD Strategy", items=LOD_STRATEGIES, default="nanite")
    lod_screen_sizes: bpy.props.StringProperty(
        name="LOD screen sizes",
        default="1.0,0.5,0.25,0.125",
        description="Comma list for LOD0, LOD1, ... (Unreal-style screen size)",
    )
    source_kind: bpy.props.EnumProperty(name="Source", items=SOURCE_KINDS, default="cad")
    source_placeholder: bpy.props.BoolProperty(
        name="Placeholder",
        default=False,
        description="Mark stand-in mesh awaiting CAD master",
    )
    spec_ref: bpy.props.StringProperty(name="Spec Ref", description="Engineering spec ID")
    spec_contract_path: bpy.props.StringProperty(
        name="Spec Contract (.part.json)",
        subtype="FILE_PATH",
        description="Authoritative spec contract providing locked bounds, mass, and sockets",
    )
    notes: bpy.props.StringProperty(name="Description")
    slots: bpy.props.CollectionProperty(type=FMP_SlotFlag)


def sync_slots(settings, mesh):
    names = [s.material.name if s.material else "" for s in mesh.material_slots]
    old = {s.name: (s.paintable, s.mask_channel) for s in settings.slots}
    if [s.name for s in settings.slots] == names:
        return
    settings.slots.clear()
    for n in names:
        it = settings.slots.add()
        it.name = n
        if n in old:
            it.paintable, it.mask_channel = old[n]
        else:
            it.paintable = bool(re.search(r"(paint|livery|body)", n, re.I))


class FMP_Prefs(bpy.types.AddonPreferences):
    bl_idname = __name__
    export_dir: bpy.props.StringProperty(
        name="Export / staging folder",
        subtype="DIR_PATH",
        default="//factory_mesh_staging/",
    )
    validator_path: bpy.props.StringProperty(name="part_validator.py", subtype="FILE_PATH")
    validator_args: bpy.props.StringProperty(
        name="Validator args",
        default="--parts {asset} --report {report}",
        description="Arguments after '--' when running part_validator.py in Blender. "
                    "Placeholders: {asset} {contract} {report} {dir}",
    )

    def draw(self, context):
        c = self.layout.column()
        c.prop(self, "export_dir")
        c.prop(self, "validator_path")
        c.prop(self, "validator_args")


def prefs():
    a = bpy.context.preferences.addons.get(__name__)
    return a.preferences if a else None


# ---------------------------------------------------------------- lint
def lint(root, settings, spec_doc=None):
    """Return list of (level, message). level in ERROR/WARN/INFO."""
    out = []
    E = lambda m: out.append(("ERROR", m))
    W = lambda m: out.append(("WARN", m))
    pid = settings.part_id or root.name
    us = bpy.context.scene.unit_settings
    if us.system != "METRIC" or abs(us.scale_length - 1.0) > 1e-6:
        E(f"Scene units must be metric with unit scale 1.0 (is {us.system}, {us.scale_length})")
    if not ID_RE.match(pid):
        E(f"Part ID '{pid}' must match ^(SM|SK)_[A-Z][A-Za-z0-9]*(_(FL|FR|RL|RR|L|R|C))?$")
    if root.name != pid:
        E(f"Main object is '{root.name}' but Part ID is '{pid}' (must match exactly)")
    if DUP_RE.search(root.name):
        E(f"Object name '{root.name}' has a duplicate suffix")
    sc = root.matrix_world.to_scale()
    if any(abs(s - 1) > 1e-4 for s in sc):
        E(f"Scale not applied: {rnd(sc, 4)}")
    rot = root.matrix_world.to_euler()
    if any(abs(r) > 1e-4 for r in rot):
        E(f"Rotation not applied: {rnd([math.degrees(r) for r in rot], 2)} deg")
    if root.parent:
        W(f"Main object is parented to '{root.parent.name}'; export it as a root")
    mesh = main_mesh(root)
    if mesh is None:
        E("No mesh found")
        return out
    b = local_bounds(mesh)
    if b is None:
        E("Mesh has no vertices")
        return out
    mn, mx = b
    size = mx - mn
    if max(size) > 20:
        E(f"Part is {max(size):.1f} m across; exported in centimeters?")
    elif max(size) < 0.005:
        W(f"Part is only {max(size) * 1000:.1f} mm across")

    spec = load_spec_doc(settings, spec_doc)
    if spec and isinstance(spec.get("bounds"), dict):
        smin = spec["bounds"].get("min")
        smax = spec["bounds"].get("max")
        tol = float(spec["bounds"].get("tolerance_m", 0.005))
        if smin and smax:
            diffs = [abs(mn[i] - smin[i]) for i in range(3)] + [abs(mx[i] - smax[i]) for i in range(3)]
            worst = max(diffs)
            if worst > tol:
                E(f"Mesh bounds drift {worst * 1000:.1f} mm vs spec contract (limit {tol * 1000:.1f} mm)")
    else:
        W("No spec contract linked; sidecar bounds are self-measured draft values")

    if not mesh.material_slots:
        E("No material slots")
    for i, s in enumerate(mesh.material_slots):
        if not s.material:
            E(f"Material slot {i} is empty")
        elif DUP_RE.search(s.material.name):
            E(f"Material '{s.material.name}' has a duplicate suffix")
        elif not SLOT_RE.match(s.material.name):
            E(f"Material '{s.material.name}' must match M_<Name>")
    if not mesh.data.uv_layers:
        E("Mesh has no UV maps")
    paint = [s for s in settings.slots if s.paintable]
    lu = settings.livery_uv
    if paint and lu == "NONE":
        E("Paintable slots exist but no livery UV channel is set")
    if lu not in ("NONE", "") and lu in mesh.data.uv_layers:
        ov, oor = uv_overlap_estimate(mesh, lu)
        if ov is not None and ov > 0.01:
            E(f"Livery UV '{lu}' overlaps (~{ov * 100:.1f}% of covered area)")
        if oor:
            E(f"Livery UV '{lu}' goes outside 0..1")
        idx = mesh.data.uv_layers.find(lu)
        if not uv_used_by_material(mesh, lu, idx):
            W(
                f"Livery UV '{lu}' is not referenced by any material; GLB export will drop it "
                "(add a UV Map node using it, or export FBX)"
            )
    for i, lod in enumerate(lods_of(root), start=1):
        if lod.parent not in (None, root):
            W(f"{lod.name} parented to {lod.parent.name}")
        if (lod.matrix_world.translation - root.matrix_world.translation).length > 1e-4:
            E(f"{lod.name} origin differs from {root.name}")
        if lod.name != f"{root.name}_LOD{i}":
            E(f"LOD numbering gap at {lod.name} (expected {root.name}_LOD{i})")
    socks = sockets_of(root)
    seen = set()
    for s in socks:
        nm = s.name[len("SOCKET_"):]
        if DUP_RE.search(s.name):
            E(f"Socket '{s.name}' has a duplicate suffix")
        if not SOCKET_NAME_RE.match(nm):
            E(f"Socket name '{nm}' must be lowercase snake_case (^[a-z][a-z0-9_]*$)")
        if nm in seen:
            E(f"Duplicate socket '{nm}'")
        seen.add(nm)
        if s.parent != root:
            W(f"Socket '{s.name}' is parented to '{s.parent.name}', not the main mesh")
        ss = s.matrix_world.to_scale()
        if any(abs(x - 1) > 1e-4 for x in ss):
            W(f"Socket '{s.name}' is scaled {rnd(ss, 3)}; Unreal ignores socket scale")
    if not socks and settings.category != "chassis":
        W("No sockets; this part can't be mounted by an assembly")
    if settings.mass_kg <= 0:
        E("Mass must be > 0 kg")
    if root.type == "ARMATURE" and not root.data.bones:
        E("Armature has no bones")
    return out


# ---------------------------------------------------------------- sidecar & manifest
def build_sidecar(root, settings, spec_doc=None):
    """Build a strict part-contract-1.0.schema.json sidecar.

    When spec_doc (or settings.spec_contract_path) is provided, authoritative spec
    fields (bounds, mass_kg, sockets, pivot, attaches_to, source, lods) are preserved
    so a broken/cm-scaled mesh cannot overwrite the contract and sneak past validation.
    """
    spec = load_spec_doc(settings, spec_doc)
    pid = settings.part_id or (spec.get("part_id") if spec else None) or root.name
    mesh = main_mesh(root)
    mn, mx = local_bounds(mesh)

    # Category (schema enum)
    valid_cats = {c[0] for c in CATEGORIES}
    cat = settings.category if settings.category in valid_cats else "misc"
    if spec and spec.get("category") in valid_cats and cat == "misc":
        cat = spec["category"]

    # Pivot
    if spec and isinstance(spec.get("pivot"), dict):
        pivot = dict(spec["pivot"])
    else:
        default_pivot = "vehicle_origin" if cat == "chassis" else settings.pivot_type
        pivot = {"type": default_pivot}

    # Bounds — ALWAYS prefer authoritative spec bounds when available
    if spec and isinstance(spec.get("bounds"), dict):
        bounds = {
            "min": list(spec["bounds"]["min"]),
            "max": list(spec["bounds"]["max"]),
        }
        if "tolerance_m" in spec["bounds"]:
            bounds["tolerance_m"] = spec["bounds"]["tolerance_m"]
    else:
        bounds = {"min": rnd(mn), "max": rnd(mx)}

    # Mass — prefer spec mass_kg when present, always strictly > 0
    if spec and isinstance(spec.get("mass_kg"), (int, float)) and spec["mass_kg"] > 0:
        mass_kg = round(float(spec["mass_kg"]), 4)
    else:
        mass_kg = round(max(float(settings.mass_kg), 0.001), 4)

    # Materials
    if spec and isinstance(spec.get("materials"), list) and spec["materials"]:
        materials = [dict(m) for m in spec["materials"]]
    else:
        slot_flags = {s.name: s for s in settings.slots}
        materials = []
        for ms in mesh.material_slots:
            n = ms.material.name if ms.material else ""
            if not n:
                continue
            f = slot_flags.get(n)
            entry = {"slot": n, "paintable": bool(f and f.paintable)}
            if f and f.paintable and f.mask_channel != "NONE":
                entry["mask_channel"] = f.mask_channel
            materials.append(entry)

    # UVs
    uv_names = [u.name for u in mesh.data.uv_layers]
    lu = settings.livery_uv if settings.livery_uv not in ("NONE", "") else None
    if spec and isinstance(spec.get("uv"), dict):
        uv = dict(spec["uv"])
    else:
        uv = {"channel_count": max(1, len(uv_names))}
        if uv_names:
            uv["names"] = uv_names
        if lu and lu in uv_names:
            uv["livery_channel"] = uv_names.index(lu)
            uv["livery_max_overlap"] = 0.01

    # Sockets — preserve spec targets when provided so shifted/missing sockets fail validation
    if spec and isinstance(spec.get("sockets"), list):
        sockets = [dict(sk) for sk in spec["sockets"]]
    else:
        inv = root.matrix_world.inverted()
        sockets = []
        for s in sockets_of(root):
            m = inv @ s.matrix_world
            loc, q, _ = m.decompose()
            rot_deg = rnd([math.degrees(a) for a in q.to_euler()], 4)
            sk_entry = {
                "name": sanitize_socket_name(s.name[len("SOCKET_"):]),
                "location": rnd(loc),
            }
            if any(abs(a) > 1e-3 for a in rot_deg):
                sk_entry["rotation_deg"] = rot_deg
            sockets.append(sk_entry)

    # LODs
    if spec and isinstance(spec.get("lods"), dict):
        lods = dict(spec["lods"])
    else:
        sizes = [float(x) for x in settings.lod_screen_sizes.split(",") if x.strip()]
        levels = [
            {
                "level": 0,
                "max_triangles": max(1, tri_count(mesh)),
                "screen_size": sizes[0] if sizes else 1.0,
            }
        ]
        for i, o in enumerate(lods_of(root), start=1):
            levels.append(
                {
                    "level": i,
                    "max_triangles": max(1, tri_count(o)),
                    "screen_size": sizes[i] if i < len(sizes) else round(1.0 / (2 ** i), 4),
                }
            )
        lods = {"strategy": settings.lod_strategy}
        if settings.lod_strategy in ("manual", "both") or len(levels) > 1:
            lods["levels"] = levels

    # Source (strict schema subset)
    if spec and isinstance(spec.get("source"), dict):
        source = {k: v for k, v in spec["source"].items() if k in ("kind", "file", "spec_ref", "placeholder")}
    else:
        source = {"kind": settings.source_kind}
        if settings.spec_ref:
            source["spec_ref"] = settings.spec_ref
        if settings.source_placeholder or spec is None:
            source["placeholder"] = True

    doc = {
        "contract_version": CONTRACT_VERSION,
        "part_id": pid,
        "version": settings.version or (spec.get("version") if spec else "1.0.0"),
        "category": cat,
        "frame": {"units": "m", "up": "+Z", "forward": "+X"},
        "source": source,
        "pivot": pivot,
        "bounds": bounds,
        "mass_kg": mass_kg,
        "materials": materials,
        "uv": uv,
        "sockets": sockets,
        "lods": lods,
    }

    desc = settings.notes or (spec.get("description") if spec else "")
    if desc:
        doc["description"] = desc
    if spec and isinstance(spec.get("attaches_to"), dict):
        doc["attaches_to"] = dict(spec["attaches_to"])

    # Skeleton ONLY for SK_ parts (schema forbids empty "bones")
    if pid.startswith("SK_"):
        if spec and isinstance(spec.get("skeleton"), dict):
            doc["skeleton"] = dict(spec["skeleton"])
        elif root.type == "ARMATURE":
            doc["skeleton"] = {"required_bones": [b.name for b in root.data.bones]}
        else:
            doc["skeleton"] = {"required_bones": []}

    return doc


def build_manifest(part_id, version, asset_files, extra=None):
    """Build companion <PartId>.manifest.json for sha256 checksums and export provenance."""
    man = {
        "manifest_version": "1.0",
        "part_id": part_id,
        "version": str(version),
        "files": list(asset_files or []),
        "blend": bpy.data.filepath or None,
        "blender": bpy.app.version_string,
        "generated_utc": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
        "tool": "blender_part_tools %d.%d.%d" % bl_info["version"],
    }
    if extra:
        man.update(extra)
    return man


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def out_dir(context):
    p = prefs()
    d = bpy.path.abspath(p.export_dir if p else "//factory_mesh_staging/")
    if not d or d.startswith("//"):
        d = os.path.join(os.path.dirname(bpy.data.filepath) or os.getcwd(), "factory_mesh_staging")
    os.makedirs(d, exist_ok=True)
    return d


def write_json(path, doc):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(doc, f, indent=2)
    os.replace(tmp, path)


# ---------------------------------------------------------------- operators
def settings_for(context):
    root = part_root(context.active_object)
    if root is None:
        return None, None
    s = root.factory_mesh_part
    if not s.part_id:
        s.part_id = root.name
    mesh = main_mesh(root)
    if mesh:
        sync_slots(s, mesh)
    return root, s


class FMP_OT_lint(bpy.types.Operator):
    bl_idname = "factory_mesh.lint_part"
    bl_label = "Check Part"
    bl_description = "Check the active part against Factory_Mesh_Pipeline Contract v1.0 conventions"

    def execute(self, context):
        root, s = settings_for(context)
        if not root:
            self.report({"ERROR"}, "Select a part mesh")
            return {"CANCELLED"}
        res = lint(root, s)
        context.window_manager.factory_mesh_lint = json.dumps(res)
        errs = sum(1 for l, _ in res if l == "ERROR")
        self.report({"WARNING"} if errs else {"INFO"}, f"{root.name}: {errs} errors, {len(res) - errs} warnings")
        return {"FINISHED"}


class FMP_OT_fix_transforms(bpy.types.Operator):
    bl_idname = "factory_mesh.fix_transforms"
    bl_label = "Apply Rot/Scale"
    bl_description = "Apply rotation and scale on the part and its LODs (sockets keep world placement)"
    bl_options = {"REGISTER", "UNDO"}

    def execute(self, context):
        root, _ = settings_for(context)
        if not root:
            return {"CANCELLED"}
        objs = [root] + lods_of(root)
        bpy.ops.object.select_all(action="DESELECT")
        for o in objs:
            o.select_set(True)
        context.view_layer.objects.active = root
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True, properties=False)
        for sk in sockets_of(root):
            loc, q, _ = sk.matrix_world.decompose()
            sk.matrix_world = Matrix.LocRotScale(loc, q, Vector((1, 1, 1)))
        return {"FINISHED"}


class FMP_OT_add_socket(bpy.types.Operator):
    bl_idname = "factory_mesh.add_socket"
    bl_label = "Add Socket at Cursor"
    bl_description = "Create lowercase SOCKET_<name> at the 3D cursor, parented to the part"
    bl_options = {"REGISTER", "UNDO"}
    name: bpy.props.StringProperty(name="Socket name", default="mount")

    def invoke(self, context, event):
        return context.window_manager.invoke_props_dialog(self)

    def execute(self, context):
        root, _ = settings_for(context)
        if not root:
            return {"CANCELLED"}
        nm = sanitize_socket_name(self.name)
        full = "SOCKET_" + nm
        if full in bpy.data.objects:
            self.report({"ERROR"}, f"{full} already exists")
            return {"CANCELLED"}
        e = bpy.data.objects.new(full, None)
        e.empty_display_type = "ARROWS"
        e.empty_display_size = 0.1
        for c in root.users_collection:
            c.objects.link(e)
        cur = context.scene.cursor
        e.matrix_world = Matrix.LocRotScale(cur.location, cur.matrix.to_quaternion(), Vector((1, 1, 1)))
        mw = e.matrix_world.copy()
        e.parent = root
        e.matrix_parent_inverse = root.matrix_world.inverted()
        e.matrix_world = mw
        return {"FINISHED"}


class FMP_OT_write_sidecar(bpy.types.Operator):
    bl_idname = "factory_mesh.write_sidecar"
    bl_label = "Write part.json"
    bl_description = "Generate v1.0 <PartId>.part.json for the active part into the staging folder"

    def execute(self, context):
        root, s = settings_for(context)
        if not root:
            self.report({"ERROR"}, "Select a part mesh")
            return {"CANCELLED"}
        doc = build_sidecar(root, s)
        path = os.path.join(out_dir(context), f"{doc['part_id']}.part.json")
        write_json(path, doc)
        self.report({"INFO"}, f"Wrote {path}")
        return {"FINISHED"}


class FMP_OT_export(bpy.types.Operator):
    bl_idname = "factory_mesh.export_part"
    bl_label = "Export Part + Sidecar"
    bl_description = "Lint, export GLB/FBX of part+LODs+sockets, write v1.0 sidecar + .manifest.json, optionally validate"
    fmt: bpy.props.EnumProperty(
        name="Format",
        items=[("GLB", "GLB", ""), ("FBX", "FBX", ""), ("BOTH", "GLB + FBX", "")],
        default="GLB",
    )
    validate: bpy.props.BoolProperty(name="Run validator after export", default=True)
    allow_errors: bpy.props.BoolProperty(name="Export even with lint errors", default=False)

    def invoke(self, context, event):
        return context.window_manager.invoke_props_dialog(self)

    def execute(self, context):
        root, s = settings_for(context)
        if not root:
            self.report({"ERROR"}, "Select a part mesh")
            return {"CANCELLED"}
        res = lint(root, s)
        context.window_manager.factory_mesh_lint = json.dumps(res)
        errs = [m for l, m in res if l == "ERROR"]
        if errs and not self.allow_errors:
            self.report({"ERROR"}, f"{len(errs)} lint errors, export blocked: {errs[0]}")
            return {"CANCELLED"}
        d = out_dir(context)
        pid = s.part_id or root.name
        objs = [root] + lods_of(root) + sockets_of(root)
        if root.type == "ARMATURE":
            objs += [c for c in root.children_recursive if c.type == "MESH"]
        if context.mode != "OBJECT":
            bpy.ops.object.mode_set(mode="OBJECT")
        bpy.ops.object.select_all(action="DESELECT")
        for o in objs:
            o.hide_set(False)
            o.select_set(True)
        context.view_layer.objects.active = root
        files = []
        if self.fmt in ("GLB", "BOTH"):
            p = os.path.join(d, pid + ".glb")
            bpy.ops.export_scene.gltf(
                filepath=p,
                export_format="GLB",
                use_selection=True,
                export_extras=True,
                export_apply=True,
            )
            files.append(p)
        if self.fmt in ("FBX", "BOTH"):
            p = os.path.join(d, pid + ".fbx")
            bpy.ops.export_scene.fbx(
                filepath=p,
                use_selection=True,
                apply_unit_scale=True,
                apply_scale_options="FBX_SCALE_ALL",
                add_leaf_bones=False,
                mesh_smooth_type="FACE",
                use_mesh_modifiers=True,
                object_types={"MESH", "EMPTY", "ARMATURE"},
            )
            files.append(p)
        doc = build_sidecar(root, s)
        cpath = os.path.join(d, pid + ".part.json")
        write_json(cpath, doc)
        manifest = build_manifest(
            doc["part_id"],
            doc["version"],
            [{"path": os.path.basename(f), "sha256": sha256(f)} for f in files],
        )
        mpath = os.path.join(d, pid + ".manifest.json")
        write_json(mpath, manifest)
        msg = f"Exported {pid} ({len(files)} file(s)) + sidecar + manifest"
        if self.validate:
            p = prefs()
            if p and p.validator_path and os.path.isfile(bpy.path.abspath(p.validator_path)):
                rep = os.path.join(d, pid + ".report.json")
                fmt_map = dict(asset=files[0], contract=cpath, report=rep, dir=d)
                args = [a.format(**fmt_map) for a in p.validator_args.split()]
                cmd = [
                    bpy.app.binary_path,
                    "--background",
                    "--factory-startup",
                    "--python-exit-code",
                    "1",
                    "--python",
                    bpy.path.abspath(p.validator_path),
                    "--",
                ] + args
                r = subprocess.run(cmd, capture_output=True, text=True, timeout=600)
                if r.returncode != 0:
                    self.report({"ERROR"}, f"{msg}, but validator FAILED (see {rep})")
                    return {"FINISHED"}
                msg += ", validator passed"
            else:
                msg += " (validator path not set in add-on preferences, skipped)"
        self.report({"INFO"}, msg)
        return {"FINISHED"}


# ---------------------------------------------------------------- UI
class FMP_PT_panel(bpy.types.Panel):
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "Factory Mesh"
    bl_label = "Factory Mesh Part"

    def draw(self, context):
        L = self.layout
        root = part_root(context.active_object)
        if root is None:
            L.label(text="Select a part mesh (SM_/SK_)", icon="INFO")
            return
        s = root.factory_mesh_part
        col = L.column(align=True)
        col.prop(s, "part_id", text="ID" if s.part_id else "ID (= object name)")
        col.prop(s, "version")
        col.prop(s, "category")
        col.prop(s, "pivot_type")
        col.prop(s, "mass_kg")
        col.prop(s, "livery_uv")
        col.prop(s, "lod_strategy")
        col.prop(s, "lod_screen_sizes")
        col.prop(s, "source_kind")
        col.prop(s, "source_placeholder")
        col.prop(s, "spec_ref")
        col.prop(s, "spec_contract_path")
        col.prop(s, "notes")
        box = L.box()
        box.label(text="Material slots (paintable / mask)")
        mesh = main_mesh(root)
        if mesh and [x.name for x in s.slots] != [m.material.name if m.material else "" for m in mesh.material_slots]:
            box.label(text="Slots changed: press Check Part to refresh", icon="ERROR")
        for it in s.slots:
            r = box.row(align=True)
            r.prop(it, "paintable", text=it.name or "<empty>")
            sub = r.row()
            sub.enabled = it.paintable
            sub.prop(it, "mask_channel", text="")
        info = L.box()
        info.label(text=f"LODs: {len(lods_of(root))}   Sockets: {len(sockets_of(root))}")
        for sk in sockets_of(root):
            info.label(text=sk.name, icon="EMPTY_ARROWS")
        r = L.row(align=True)
        r.operator("factory_mesh.add_socket", icon="EMPTY_ARROWS")
        r.operator("factory_mesh.fix_transforms", icon="CON_TRANSFORM")
        L.operator("factory_mesh.lint_part", icon="CHECKMARK")
        try:
            res = json.loads(context.window_manager.factory_mesh_lint or "[]")
        except Exception:
            res = []
        if res:
            b = L.box()
            for lvl, m in res[:14]:
                b.label(text=m, icon={"ERROR": "CANCEL", "WARN": "ERROR"}.get(lvl, "INFO"))
        r = L.row(align=True)
        r.operator("factory_mesh.write_sidecar", icon="FILE_TEXT")
        r.operator("factory_mesh.export_part", icon="EXPORT")


classes = (
    FMP_SlotFlag,
    FMP_PartSettings,
    FMP_Prefs,
    FMP_OT_lint,
    FMP_OT_fix_transforms,
    FMP_OT_add_socket,
    FMP_OT_write_sidecar,
    FMP_OT_export,
    FMP_PT_panel,
)


def register():
    for c in classes:
        bpy.utils.register_class(c)
    bpy.types.Object.factory_mesh_part = bpy.props.PointerProperty(type=FMP_PartSettings)
    bpy.types.WindowManager.factory_mesh_lint = bpy.props.StringProperty()


def unregister():
    del bpy.types.WindowManager.factory_mesh_lint
    del bpy.types.Object.factory_mesh_part
    for c in reversed(classes):
        bpy.utils.unregister_class(c)


if __name__ == "__main__":
    register()
