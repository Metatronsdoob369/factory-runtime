/**
 * Code Mode deterministic post-pass runner:
 * Raw Rodin v2.5 GLB -> Blender 5.2 weld/scale/orient/decimate ->
 * Web GLB (5.277m +Y/+Z) + UE5 FBX (+Z/+X) + Watertight Print STL (200mm) ->
 * verify_artifact_gate.py (glb + stl) -> Desktop/sarn-exports/ + SHA-256 receipt.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { receipt, sha256File } from "./factory-sdk.mjs";

const BENCH_DIR = "/home/themachinist/factory_runtime/memory/sarn_rodin_bench";
const INPUT_GLB = path.join(BENCH_DIR, "sarn_rodin_v25.glb");
const EXPORT_DIR = path.join(BENCH_DIR, "exports");
const DESKTOP_DIR = "/mnt/c/Users/Superuser/Desktop/sarn-exports";
const BLENDER_EXE = "/mnt/c/Tools/Blender 5.2/blender.exe";
const POSTPASS_PY = "/home/themachinist/factory_runtime/tools/code-mode/postpass_sarn_exports.py";

function wslToWin(p) {
  return execFileSync("wslpath", ["-w", p], { encoding: "utf8" }).trim();
}

const res = await receipt.run(
  {
    workflowId: "aigen.sarn-deterministic-export-pack",
    ticketId: "SARN-RODIN-01",
    stage: "05_deploy",
    isArmed: true,
    receiptDir: path.join(BENCH_DIR, "receipts"),
  },
  async (ctx) => {
    fs.mkdirSync(EXPORT_DIR, { recursive: true });
    fs.mkdirSync(DESKTOP_DIR, { recursive: true });

    const reportPath = path.join(EXPORT_DIR, "postpass_report.json");

    // 1. Run Blender 5.2 deterministic post-pass under GPU Guardian
    const postpass = await ctx.step("blender-postpass-3-formats", () =>
      ctx.gpu.withLock({ name: "sarn-postpass-export", vramMb: 1200, exclusive: false }, async () => {
        execFileSync(
          BLENDER_EXE,
          [
            "--background",
            "--factory-startup",
            "--python",
            wslToWin(POSTPASS_PY),
            "--",
            "--glb",
            wslToWin(INPUT_GLB),
            "--out-dir",
            wslToWin(EXPORT_DIR),
            "--report",
            wslToWin(reportPath),
            "--target-length-m",
            "5.277",
            "--target-tris",
            "100000",
            "--print-length-mm",
            "200.0",
          ],
          { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }
        );
        return JSON.parse(fs.readFileSync(reportPath, "utf8"));
      })
    , { fatal: true });

    const webGlb = path.join(EXPORT_DIR, "sarn_web_100k.glb");
    const ue5Fbx = path.join(EXPORT_DIR, "sarn_ue5_100k.fbx");
    const printStl = path.join(EXPORT_DIR, "sarn_print_200mm.stl");

    // 2. Verify Web GLB and Print STL through locked spatial-media-factory gates in parallel
    const [glbGate, stlGate] = await Promise.all([
      ctx.step("gate-web-glb", () => ctx.gate.verify("glb", [webGlb])),
      ctx.step("gate-print-stl", () => ctx.gate.verify("stl", [printStl])),
    ]);

    // 3. Copy verified triad + report to Desktop/sarn-exports/
    const copied = await ctx.step("copy-triad-to-desktop", () => {
      const files = [webGlb, ue5Fbx, printStl, reportPath];
      const out = [];
      for (const src of files) {
        const dst = path.join(DESKTOP_DIR, path.basename(src));
        fs.copyFileSync(src, dst);
        out.push({ file: dst, mb: Number((fs.statSync(dst).size / 1e6).toFixed(2)), sha256: sha256File(dst) });
      }
      return out;
    });

    const allPassed = Boolean(glbGate?.passed && stlGate?.passed);
    return {
      verdict: allPassed ? "PASS" : "FIX",
      artifacts: [webGlb, ue5Fbx, printStl, reportPath],
      summary: {
        orientation: postpass.orientation,
        beforeWeld: {
          tris: postpass.before_weld.triangles,
          verts: postpass.before_weld.vertices,
          components: postpass.before_weld.components,
        },
        webGlb: {
          tris: postpass.web_glb_100k.triangles,
          verts: postpass.web_glb_100k.vertices,
          components: postpass.web_glb_100k.components,
          extents_m: postpass.web_glb_100k.extents_xyz,
          bounds_min: postpass.web_glb_100k.bounds_min,
          mb: Number((postpass.web_glb_100k.bytes / 1e6).toFixed(2)),
          gatePassed: glbGate?.passed,
        },
        ue5Fbx: {
          tris: postpass.ue5_fbx_100k.triangles,
          extents_m: postpass.ue5_fbx_100k.extents_xyz,
          mb: Number((postpass.ue5_fbx_100k.bytes / 1e6).toFixed(2)),
        },
        printStl: {
          tris: postpass.print_stl_200mm.triangles,
          nonManifold: postpass.print_stl_200mm.non_manifold_edges,
          boundary: postpass.print_stl_200mm.boundary_edges,
          components: postpass.print_stl_200mm.components,
          extents_mm: postpass.print_stl_200mm.extents_xyz,
          mb: Number((postpass.print_stl_200mm.bytes / 1e6).toFixed(2)),
          gatePassed: stlGate?.passed,
        },
        desktopExports: copied,
      },
      nextAction: "Load Desktop/sarn-exports/sarn_web_100k.glb into your web viewer, sarn_ue5_100k.fbx into UE 5.8, or slice sarn_print_200mm.stl.",
    };
  }
);

console.log(JSON.stringify(res, null, 2));
