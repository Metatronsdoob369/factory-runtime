"""Build small GLB/STL fixtures for the mesh gate tests: python make_fixtures.py <out_dir>."""

import json
from pathlib import Path
import struct
import sys

import numpy as np
from PIL import Image
import trimesh


def patch_glb(data: bytes, mutate) -> bytes:
    jlen, _ = struct.unpack_from("<I4s", data, 12)
    gltf = json.loads(data[20 : 20 + jlen])
    rest = data[20 + jlen :]
    mutate(gltf)
    js = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    js += b" " * ((4 - len(js) % 4) % 4)
    body = struct.pack("<I4s", len(js), b"JSON") + js + rest
    return struct.pack("<4sII", b"glTF", 2, 12 + len(body)) + body


def tag_units(unit: str):
    def mutate(gltf: dict) -> None:
        for node in gltf.get("nodes", []):
            node.setdefault("extras", {})["sparc3dPhysicalUnits"] = {"version": 1, "unit": unit}

    return mutate


def textured(mesh: trimesh.Trimesh, px: int) -> trimesh.Trimesh:
    v = mesh.vertices
    span = np.ptp(v[:, :2], axis=0)
    uv = (v[:, :2] - v[:, :2].min(axis=0)) / np.where(span > 0, span, 1)
    image = Image.new("RGB", (px, px), (180, 120, 60))
    mesh.visual = trimesh.visual.TextureVisuals(uv=uv, image=image)
    return mesh


def box(extents=(1.0, 0.5, 0.25), offset=(0.0, 0.0, 0.0)) -> trimesh.Trimesh:
    m = trimesh.creation.box(extents=extents)
    m.apply_translation(offset)
    return m


def fin_box() -> trimesh.Trimesh:
    base = box()
    a, b = base.edges_unique[0]
    d = (base.vertices[b] - base.vertices[a]) / np.linalg.norm(base.vertices[b] - base.vertices[a])
    up = np.array([0.0, 0.0, 1.0]) if abs(d[2]) < 0.9 else np.array([1.0, 0.0, 0.0])
    perp = up - d * np.dot(up, d)
    tip = (base.vertices[a] + base.vertices[b]) / 2 + 0.2 * perp / np.linalg.norm(perp)
    vertices = np.vstack([base.vertices, tip])
    faces = np.vstack([base.faces, [a, b, len(base.vertices)]])
    return trimesh.Trimesh(vertices=vertices, faces=faces, process=False)


def glb(scene_or_mesh, unit: str | None = "meter") -> bytes:
    scene = scene_or_mesh if isinstance(scene_or_mesh, trimesh.Scene) else trimesh.Scene(scene_or_mesh)
    data = scene.export(file_type="glb")
    return patch_glb(data, tag_units(unit)) if unit else data


def main(out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    files = {
        "good.glb": glb(textured(box(), 1024)),
        "untextured.glb": glb(box()),
        "no_units.glb": glb(textured(box(), 1024), unit=None),
        "feet.glb": glb(textured(box(), 1024), unit="foot"),
        "floaters.glb": glb(
            trimesh.Scene([textured(box(), 1024), textured(box((0.1, 0.1, 0.1), (3.0, 0.0, 0.0)), 1024)])
        ),
        "fin.glb": glb(textured(fin_box(), 1024)),
        "small_texture.glb": glb(textured(box(), 256)),
        "corrupt.glb": b"glTF" + b"\x00" * 64,
        "solid.stl": box((10.0, 10.0, 10.0)).export(file_type="stl"),
    }
    for name, data in files.items():
        (out / name).write_bytes(data)
    (out / "stage-contract.json").write_text(
        json.dumps({"mesh_gate": {"profile": "hero-realtime", "expected_size_m": 1.0}}), encoding="utf-8"
    )


if __name__ == "__main__":
    main(Path(sys.argv[1]))
