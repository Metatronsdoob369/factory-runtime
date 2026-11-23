#!/usr/bin/env python3
"""slop.pregate runner for the landmark-miniature canon.

Reads factory/slop/landmark-miniature.json and measures a blend in headless
Blender 5.2.2 on CPU. It does not render, union, bake, or call Hi3D.
Exit 0 on pass, 1 on fail, 2 if the blend could not be measured.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
from pathlib import Path

DEFAULT_BLENDER = Path("/mnt/c/Tools/Blender 5.2/blender.exe")
REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_CANON = REPO_ROOT / "factory" / "slop" / "landmark-miniature.json"
THIS_STEP = "before-union"

PROBE = r"""
import json
import sys
import bmesh
import bpy

out_path = sys.argv[sys.argv.index("--") + 1]
min_mm = float(sys.argv[sys.argv.index("--") + 2])
gap_m = float(sys.argv[sys.argv.index("--") + 3])

def extents(obj):
    pts = [obj.matrix_world @ v.co for v in obj.data.vertices]
    if not pts:
        return (0.0, 0.0, 0.0), (0.0, 0.0, 0.0, 0.0, 0.0, 0.0)
    xs = [p.x for p in pts]
    ys = [p.y for p in pts]
    zs = [p.z for p in pts]
    box = (min(xs), max(xs), min(ys), max(ys), min(zs), max(zs))
    dims = (box[1] - box[0], box[3] - box[2], box[5] - box[4])
    return dims, box

meshes = [o for o in bpy.data.objects if o.type == "MESH"]
open_parts = []
below = []
boxes = []
boundary_total = 0
nonmanifold_total = 0
nameplate = None
ascension = []
for obj in meshes:
    if "Ascension" in obj.name or "ascension" in obj.name:
        ascension.append(obj.name)
    dims, box = extents(obj)
    min_extent_mm = min(dims) * 1000.0
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.edges.ensure_lookup_table()
    boundary = sum(1 for e in bm.edges if e.is_boundary)
    nonmanifold = sum(1 for e in bm.edges if (not e.is_manifold) and (not e.is_boundary))
    bm.free()
    boundary_total += boundary
    nonmanifold_total += nonmanifold
    if boundary or nonmanifold:
        open_parts.append({"name": obj.name, "boundary_edges": boundary, "nonmanifold_edges": nonmanifold})
    if min_extent_mm < min_mm:
        below.append({"name": obj.name, "min_mm": round(min_extent_mm, 4)})
    if obj.name == "Nameplate_StVincents" or obj.name.startswith("Nameplate"):
        nameplate = {"name": obj.name, "min_mm": round(min_extent_mm, 4), "present": True}
    boxes.append((obj.name, box))

coplanar = []
for i in range(len(boxes)):
    an, a = boxes[i]
    for j in range(i + 1, len(boxes)):
        bn, b = boxes[j]
        gaps = []
        overlap = 0
        for lo1, hi1, lo2, hi2 in ((a[0], a[1], b[0], b[1]), (a[2], a[3], b[2], b[3]), (a[4], a[5], b[4], b[5])):
            if hi1 < lo2:
                gaps.append(lo2 - hi1)
            elif hi2 < lo1:
                gaps.append(lo1 - hi2)
            else:
                gaps.append(0.0)
                overlap += 1
        if overlap == 2:
            gap = max(gaps)
            if 0.0 <= gap <= gap_m:
                coplanar.append({"a": an, "b": bn, "gap_m": gap})
                if len(coplanar) >= 30:
                    break
    if len(coplanar) >= 30:
        break

base = bpy.data.objects.get("Display_Base")
base_info = {"present": base is not None and base.type == "MESH"}
if base_info["present"]:
    dims, _box = extents(base)
    base_info.update({"x_mm": dims[0] * 1000.0, "y_mm": dims[1] * 1000.0, "z_mm": dims[2] * 1000.0})
if nameplate is None:
    nameplate = {"name": None, "min_mm": None, "present": False}

payload = {
    "blender": bpy.app.version_string,
    "mesh_count": len(meshes),
    "boundary_edges": boundary_total,
    "nonmanifold_edges": nonmanifold_total,
    "open_parts": open_parts[:30],
    "open_count": len(open_parts),
    "below_min": below[:30],
    "below_min_count": len(below),
    "nameplate": nameplate,
    "ascension_names": ascension,
    "display_base": base_info,
    "coplanar_pairs": coplanar,
    "coplanar_capped": len(coplanar) >= 30,
}
with open(out_path, "w", encoding="utf-8") as handle:
    json.dump(payload, handle)
"""


def wsl_to_win(path: Path) -> str:
    text = str(path.resolve())
    if text.startswith("/mnt/") and len(text) > 6 and text[6] == "/":
        drive = text[5].upper()
        rest = text[6:].replace("/", "\\")
        return f"{drive}:{rest}"
    proc = subprocess.run(["wslpath", "-w", text], capture_output=True, text=True, check=False)
    if proc.returncode == 0 and proc.stdout.strip():
        return proc.stdout.strip()
    return text


def load_canon(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def measure(blend: Path, blender: Path, min_mm: float, gap_m: float) -> dict:
    if not blender.exists():
        raise FileNotFoundError(f"Blender not found at {blender}")
    if not blend.exists():
        raise FileNotFoundError(f"Blend not found at {blend}")
    with tempfile.TemporaryDirectory(dir="/mnt/c/Users/Superuser/AppData/Local/Temp") as tmp:
        tmp_dir = Path(tmp)
        script = tmp_dir / "slop_probe.py"
        output = tmp_dir / "slop_probe.json"
        script.write_text(PROBE, encoding="utf-8")
        proc = subprocess.run(
            [
                str(blender),
                "--background",
                "--factory-startup",
                "--python-exit-code",
                "1",
                wsl_to_win(blend),
                "--python",
                wsl_to_win(script),
                "--",
                wsl_to_win(output),
                str(min_mm),
                str(gap_m),
            ],
            capture_output=True,
            text=True,
            timeout=300,
            check=False,
        )
        if not output.exists():
            tail = (proc.stderr or proc.stdout or "")[-800:]
            raise RuntimeError(f"Blender probe failed (rc={proc.returncode}): {tail}")
        data = json.loads(output.read_text(encoding="utf-8"))
        data["blender_returncode"] = proc.returncode
        return data


def rule_result(entry: dict, measured: dict) -> dict:
    check = entry.get("check") or {}
    kind = check.get("kind")
    base = {
        "id": entry["id"],
        "source": entry.get("source", ""),
        "runs_before": entry.get("runs_before", ""),
        "threshold": entry.get("threshold", ""),
    }
    if check.get("applies_at") != THIS_STEP or not kind:
        base.update({
            "result": "skipped",
            "reason": f"runs_before is {entry.get('runs_before')}; not this pre-union measurement",
        })
        return base
    if kind == "min-extent-mm":
        failed = measured["below_min_count"] > 0
        base.update({
            "result": "fail" if failed else "pass",
            "count": measured["below_min_count"],
            "parts": measured["below_min"],
            "nameplate_min_mm": measured["nameplate"]["min_mm"],
        })
    elif kind == "closed-solid":
        failed = measured["open_count"] > 0 or measured["boundary_edges"] or measured["nonmanifold_edges"]
        base.update({
            "result": "fail" if failed else "pass",
            "boundary_edges": measured["boundary_edges"],
            "nonmanifold_edges": measured["nonmanifold_edges"],
            "open_count": measured["open_count"],
            "open_parts": measured["open_parts"],
        })
    elif kind == "mesh-count-min":
        count = measured["mesh_count"]
        failed = count < int(check["min_meshes"])
        base.update({"result": "fail" if failed else "pass", "mesh_count": count})
    elif kind == "bbox-gap":
        failed = len(measured["coplanar_pairs"]) > 0
        base.update({
            "result": "fail" if failed else "pass",
            "pairs": measured["coplanar_pairs"],
            "capped": measured["coplanar_capped"],
        })
    elif kind == "base-thickness-mm":
        info = measured["display_base"]
        if not info.get("present"):
            base.update({"result": "fail", "reason": "Display_Base missing"})
        else:
            delta = abs(info["z_mm"] - float(check["mm"]))
            base.update({
                "result": "fail" if delta > float(check["tolerance_mm"]) else "pass",
                "z_mm": round(info["z_mm"], 4),
                "delta_mm": round(delta, 4),
            })
    elif kind == "horizontal-extent-mm":
        info = measured["display_base"]
        if not info.get("present"):
            base.update({"result": "fail", "reason": "Display_Base missing"})
        else:
            target = float(check["mm"])
            tol = float(check["tolerance_mm"])
            best = min(abs(info["x_mm"] - target), abs(info["y_mm"] - target))
            base.update({
                "result": "fail" if best > tol else "pass",
                "x_mm": round(info["x_mm"], 4),
                "y_mm": round(info["y_mm"], 4),
                "delta_mm": round(best, 4),
            })
    elif kind == "nameplate-plain":
        plate = measured["nameplate"]
        marked = measured["ascension_names"]
        failed = (not plate["present"]) or bool(marked)
        base.update({
            "result": "fail" if failed else "pass",
            "nameplate": plate,
            "ascension_names": marked,
        })
    else:
        base.update({"result": "skipped", "reason": f"unknown check {kind}"})
    return base


def observe(canon_path: Path, canon: dict, failed_ids: list[str], attempt: str) -> None:
    if not attempt:
        return
    changed = False
    for entry in canon["entries"]:
        if entry["id"] in failed_ids:
            entry["status"] = "observed"
            evidence = list(entry.get("evidence") or [])
            if attempt not in evidence:
                evidence.append(attempt)
            entry["evidence"] = evidence
            changed = True
    if changed:
        canon_path.write_text(json.dumps(canon, indent=2) + "\n", encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("blend", type=Path)
    parser.add_argument("--canon", type=Path, default=DEFAULT_CANON)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--blender", type=Path, default=DEFAULT_BLENDER)
    parser.add_argument("--attempt", default="")
    parser.add_argument("--update-canon", action="store_true")
    args = parser.parse_args()

    canon = load_canon(args.canon)
    min_mm = 1.0
    gap_m = 1e-5
    for entry in canon["entries"]:
        check = entry.get("check") or {}
        if check.get("kind") == "min-extent-mm":
            min_mm = float(check["min_mm"])
        if check.get("kind") == "bbox-gap":
            gap_m = float(check["max_gap_m"])
    try:
        measured = measure(args.blend, args.blender, min_mm, gap_m)
    except (FileNotFoundError, RuntimeError) as exc:
        report = {
            "route": "slop.pregate",
            "verdict": "ERROR",
            "passed": False,
            "reason": str(exc),
            "canon": str(args.canon),
            "blend": str(args.blend),
        }
        text = json.dumps(report, indent=2)
        if args.out:
            args.out.write_text(text + "\n", encoding="utf-8")
        print(text)
        return 2

    rules = [rule_result(entry, measured) for entry in canon["entries"]]
    executed = [rule for rule in rules if rule["result"] in ("pass", "fail")]
    failed = [rule for rule in executed if rule["result"] == "fail"]
    verdict = "FAIL" if failed else "PASS"
    report = {
        "route": "slop.pregate",
        "verdict": verdict,
        "passed": verdict == "PASS",
        "step": THIS_STEP,
        "canon": str(args.canon.resolve()),
        "blend": str(args.blend.resolve()),
        "blender": measured.get("blender"),
        "mesh_count": measured.get("mesh_count"),
        "nameplate_min_mm": measured.get("nameplate", {}).get("min_mm"),
        "rules": rules,
        "hi3d": "not called",
        "gpu_render": False,
    }
    if args.update_canon and failed:
        observe(args.canon, canon, [rule["id"] for rule in failed], args.attempt)
        report["canon_observed"] = [rule["id"] for rule in failed]
    text = json.dumps(report, indent=2)
    if args.out:
        args.out.write_text(text + "\n", encoding="utf-8")
    print(text)
    return 0 if verdict == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())
