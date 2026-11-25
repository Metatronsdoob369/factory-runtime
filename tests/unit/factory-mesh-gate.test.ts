/**
 * tests/unit/factory-mesh-gate.test.ts
 *
 * End-to-end integration tests for Factory_Mesh_Pipeline:
 *   - tools/factory_mesh_pipeline/tools/blender_part_tools.py
 *   - tools/factory_mesh_pipeline/tools/library_gate.py
 *
 * Run with: bun test tests/unit/factory-mesh-gate.test.ts
 */

import { describe, test, expect } from "bun:test";
import { spawnSync } from "child_process";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  copyFileSync,
  readdirSync,
  rmSync,
  appendFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";

const ROOT = join(import.meta.dir, "../..");
const TOOLS_DIR = join(ROOT, "tools/factory_mesh_pipeline/tools");
const ADDON = join(TOOLS_DIR, "blender_part_tools.py");
const GATE = join(TOOLS_DIR, "library_gate.py");
const CONTRACT_DIR = join(ROOT, "tools/factory_mesh_pipeline/contract");
const VALIDATOR = join(CONTRACT_DIR, "part_validator.py");
const GOOD_GLB = join(CONTRACT_DIR, "examples/parts/SM_RearWing.glb");
const GOOD_SPEC = join(CONTRACT_DIR, "examples/parts/SM_RearWing.part.json");
const BAD_GLB = join(CONTRACT_DIR, "tests/bad_parts/SM_RearWing.glb");
const BAD_SPEC = join(CONTRACT_DIR, "tests/bad_parts/SM_RearWing.part.json");

const BLENDER_BIN = process.env.BLENDER_BIN ?? "/mnt/c/Tools/Blender 5.2/blender.exe";
const BLENDER_OK = existsSync(BLENDER_BIN);

function toWinPath(p: string): string {
  if (BLENDER_BIN.toLowerCase().endsWith(".exe") && process.platform === "linux") {
    const r = spawnSync("wslpath", ["-w", p], { encoding: "utf-8" });
    if (r.status !== 0) throw new Error(`wslpath failed for ${p}: ${r.stderr}`);
    return r.stdout.trim();
  }
  return p;
}

function exportViaAddon(outDir: string, scaleFactor = 1.0): void {
  mkdirSync(outDir, { recursive: true });
  const scriptPath = join(outDir, "_export_probe.py");
  writeFileSync(
    scriptPath,
    `
import sys, os, json, importlib.util, bpy
argv = sys.argv[sys.argv.index("--") + 1:]
addon_path, glb_path, spec_path, out_dir, scale_s = argv
scale = float(scale_s)

spec = importlib.util.spec_from_file_location("blender_part_tools", addon_path)
mod = importlib.util.module_from_spec(spec)
sys.modules["blender_part_tools"] = mod
spec.loader.exec_module(mod)
mod.register()

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=glb_path)
root = bpy.data.objects["SM_RearWing"]
bpy.context.view_layer.objects.active = root
root.select_set(True)
if scale != 1.0:
    root.scale = (scale, scale, scale)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

spec_doc = json.load(open(spec_path, encoding="utf-8"))
s = root.factory_mesh_part
s.part_id = spec_doc["part_id"]
s.version = spec_doc["version"]
s.category = spec_doc["category"]
s.mass_kg = spec_doc["mass_kg"]
mod.sync_slots(s, root)
for slot_item in s.slots:
    for m in spec_doc["materials"]:
        if m["slot"] == slot_item.name:
            slot_item.paintable = m["paintable"]
            if m.get("mask_channel"):
                slot_item.mask_channel = m["mask_channel"]
if len(root.data.uv_layers) > 1:
    s.livery_uv = root.data.uv_layers[1].name

objs = [root] + mod.lods_of(root) + mod.sockets_of(root)
bpy.ops.object.select_all(action="DESELECT")
for o in objs:
    o.hide_set(False)
    o.select_set(True)
bpy.context.view_layer.objects.active = root

glb_out = os.path.join(out_dir, "SM_RearWing.glb")
bpy.ops.export_scene.gltf(filepath=glb_out, export_format="GLB", use_selection=True,
                          export_extras=True, export_apply=True)
sidecar = mod.build_sidecar(root, s, spec_doc=spec_doc)
mod.write_json(os.path.join(out_dir, "SM_RearWing.part.json"), sidecar)
man = mod.build_manifest(sidecar["part_id"], sidecar["version"],
                         [{"path": "SM_RearWing.glb", "sha256": mod.sha256(glb_out)}])
mod.write_json(os.path.join(out_dir, "SM_RearWing.manifest.json"), man)
`
  );
  const res = spawnSync(
    BLENDER_BIN,
    [
      "--background",
      "--factory-startup",
      "--python-exit-code",
      "1",
      "--python",
      toWinPath(scriptPath),
      "--",
      toWinPath(ADDON),
      toWinPath(GOOD_GLB),
      toWinPath(GOOD_SPEC),
      toWinPath(outDir),
      String(scaleFactor),
    ],
    { encoding: "utf-8", timeout: 60_000 }
  );
  rmSync(scriptPath, { force: true });
  if (res.status !== 0) {
    throw new Error(`Blender export failed (${res.status}):\n${res.stdout}\n${res.stderr}`);
  }
}

describe("Factory_Mesh_Pipeline add-on & library_gate.py", () => {
  test("Gate contracts_only mode uses --parts {contract} and passes on canonical SM_RearWing", () => {
    const tmp = mkdtempSync(join(tmpdir(), "fmp-co-"));
    try {
      const py = `
import sys, os
sys.path.insert(0, sys.argv[1])
from library_gate import Gate
g = Gate(library=os.path.join(sys.argv[4], "lib"), validator=sys.argv[2])
ok, log = g.run_validator(sys.argv[3], sys.argv[3], os.path.join(sys.argv[4], "co.json"), contracts_only=True)
assert ok is True, log
`;
      const r = spawnSync("python3", ["-c", py, TOOLS_DIR, VALIDATOR, GOOD_SPEC, tmp], {
        encoding: "utf-8",
        timeout: 20_000,
      });
      expect(r.status).toBe(0);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("anti-tamper precheck rejects modified .glb via sibling .manifest.json sha256 mismatch", () => {
    const tmp = mkdtempSync(join(tmpdir(), "fmp-tamper-"));
    try {
      const staging = join(tmp, "staging");
      const library = join(tmp, "library");
      const quarantine = join(tmp, "quarantine");
      mkdirSync(staging, { recursive: true });
      copyFileSync(GOOD_GLB, join(staging, "SM_RearWing.glb"));
      copyFileSync(GOOD_SPEC, join(staging, "SM_RearWing.part.json"));
      writeFileSync(
        join(staging, "SM_RearWing.manifest.json"),
        JSON.stringify({
          manifest_version: "1.0",
          part_id: "SM_RearWing",
          version: "1.0.0",
          files: [{ path: "SM_RearWing.glb", sha256: "0".repeat(64) }],
        })
      );
      const r = spawnSync(
        "python3",
        [GATE, "--staging", staging, "--library", library, "--quarantine", quarantine],
        { encoding: "utf-8", timeout: 20_000 }
      );
      expect(r.status).toBe(1);
      expect(r.stdout + r.stderr).toContain("sha256 mismatch");
      const qEntries = readdirSync(quarantine);
      expect(qEntries.length).toBe(1);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  const blenderTest = BLENDER_OK ? test : test.skip;

  blenderTest(
    "Add-on export + Library Gate publish, index.json paintable_slots, and immutability checks",
    () => {
      const tmp = mkdtempSync(join(tmpdir(), "fmp-pub-"));
      try {
        const staging = join(tmp, "staging");
        const library = join(tmp, "library");
        const quarantine = join(tmp, "quarantine");
        exportViaAddon(staging, 1.0);

        // Verify strict v1.0 schema sidecar has no forbidden keys
        const sidecar = JSON.parse(readFileSync(join(staging, "SM_RearWing.part.json"), "utf-8"));
        expect(sidecar.contract_version).toBe("1.0");
        expect(sidecar.frame.units).toBe("m");
        expect(typeof sidecar.pivot).toBe("object");
        expect(sidecar.materials.length).toBeGreaterThan(0);
        for (const k of ["schema", "files", "material_slots", "uv_maps", "livery_uv", "nanite", "bones", "notes"]) {
          expect(sidecar[k]).toBeUndefined();
        }
        expect(sidecar.bounds.size).toBeUndefined();

        // Save clean copy for immutability re-staging tests
        const backup = join(tmp, "backup");
        mkdirSync(backup, { recursive: true });
        for (const fn of ["SM_RearWing.glb", "SM_RearWing.part.json", "SM_RearWing.manifest.json"]) {
          copyFileSync(join(staging, fn), join(backup, fn));
        }

        // 1. Publish via headless Blender 5.2
        const r1 = spawnSync(
          "python3",
          [
            GATE,
            "--staging",
            staging,
            "--library",
            library,
            "--quarantine",
            quarantine,
            "--blender",
            BLENDER_BIN,
            "--validator",
            VALIDATOR,
          ],
          { encoding: "utf-8", timeout: 60_000 }
        );
        expect(r1.status).toBe(0);
        expect(existsSync(join(library, "SM_RearWing/1.0.0/SM_RearWing.glb"))).toBe(true);
        expect(existsSync(join(library, "SM_RearWing/1.0.0/manifest.json"))).toBe(true);

        const idx = JSON.parse(readFileSync(join(library, "index.json"), "utf-8"));
        expect(idx.parts.SM_RearWing.paintable_slots).toContain("M_RearWing_Paint");
        expect(idx.parts.SM_RearWing.sockets).toContain("mount");

        // 2. Identical re-export -> [same] no-op (exit 0)
        for (const fn of ["SM_RearWing.glb", "SM_RearWing.part.json", "SM_RearWing.manifest.json"]) {
          copyFileSync(join(backup, fn), join(staging, fn));
        }
        const r2 = spawnSync(
          "python3",
          [
            GATE,
            "--staging",
            staging,
            "--library",
            library,
            "--quarantine",
            quarantine,
            "--blender",
            BLENDER_BIN,
            "--validator",
            VALIDATOR,
          ],
          { encoding: "utf-8", timeout: 60_000 }
        );
        expect(r2.status).toBe(0);
        expect(r2.stdout).toContain("[same]");

        // 3. Modified content under same version -> rejected (bump the version)
        copyFileSync(join(backup, "SM_RearWing.glb"), join(staging, "SM_RearWing.glb"));
        appendFileSync(join(staging, "SM_RearWing.glb"), Buffer.from([0x00]));
        copyFileSync(join(backup, "SM_RearWing.part.json"), join(staging, "SM_RearWing.part.json"));
        const r3 = spawnSync(
          "python3",
          [
            GATE,
            "--staging",
            staging,
            "--library",
            library,
            "--quarantine",
            quarantine,
            "--blender",
            BLENDER_BIN,
            "--validator",
            VALIDATOR,
          ],
          { encoding: "utf-8", timeout: 60_000 }
        );
        expect(r3.status).toBe(1);
        expect(r3.stdout + r3.stderr).toContain("bump the version");
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    },
    90_000
  );

  blenderTest(
    "Spec-driven bounds trap: 100x cm-scaled export is rejected & quarantined with BOUNDS",
    () => {
      const tmp = mkdtempSync(join(tmpdir(), "fmp-cm-"));
      try {
        const staging = join(tmp, "staging");
        const library = join(tmp, "library");
        const quarantine = join(tmp, "quarantine");
        exportViaAddon(staging, 100.0);

        const r = spawnSync(
          "python3",
          [
            GATE,
            "--staging",
            staging,
            "--library",
            library,
            "--quarantine",
            quarantine,
            "--blender",
            BLENDER_BIN,
            "--validator",
            VALIDATOR,
          ],
          { encoding: "utf-8", timeout: 60_000 }
        );
        expect(r.status).toBe(1);
        const qDirs = readdirSync(quarantine);
        expect(qDirs.length).toBe(1);
        const vrep = JSON.parse(
          readFileSync(join(quarantine, qDirs[0], "validator_report.json"), "utf-8")
        );
        const codes = new Set<string>();
        for (const rep of vrep.reports ?? []) {
          for (const err of rep.errors ?? []) codes.add(err.code);
        }
        expect(codes.has("BOUNDS")).toBe(true);
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    },
    60_000
  );

  blenderTest(
    "Library Gate quarantines tests/bad_parts with all 5 defect codes in headless Blender 5.2",
    () => {
      const tmp = mkdtempSync(join(tmpdir(), "fmp-bad-"));
      try {
        const staging = join(tmp, "staging");
        const library = join(tmp, "library");
        const quarantine = join(tmp, "quarantine");
        mkdirSync(staging, { recursive: true });
        copyFileSync(BAD_GLB, join(staging, "SM_RearWing.glb"));
        copyFileSync(BAD_SPEC, join(staging, "SM_RearWing.part.json"));

        const r = spawnSync(
          "python3",
          [
            GATE,
            "--staging",
            staging,
            "--library",
            library,
            "--quarantine",
            quarantine,
            "--blender",
            BLENDER_BIN,
            "--validator",
            VALIDATOR,
          ],
          { encoding: "utf-8", timeout: 60_000 }
        );
        expect(r.status).toBe(1);
        const qDirs = readdirSync(quarantine);
        expect(qDirs.length).toBe(1);
        const vrep = JSON.parse(
          readFileSync(join(quarantine, qDirs[0], "validator_report.json"), "utf-8")
        );
        const codes = new Set<string>();
        for (const rep of vrep.reports ?? []) {
          for (const err of rep.errors ?? []) codes.add(err.code);
        }
        for (const expected of [
          "BOUNDS",
          "MISSING_SLOT",
          "EXTRA_SLOT",
          "LIVERY_UV_OVERLAP",
          "MISSING_SOCKET",
        ]) {
          expect(codes.has(expected)).toBe(true);
        }
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    },
    60_000
  );
});
