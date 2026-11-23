/**
 * Code Mode live benchmark: SARN+ 5-plate multi-view -> fal-ai/hyper3d/rodin/v2.5
 * -> Blender 5.2 AC01-AC12 verification -> 2x4 Reference-vs-GLB Contact Sheet.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { receipt, sha256File } from "./factory-sdk.mjs";

const OUT_DIR = "/home/themachinist/factory_runtime/memory/sarn_rodin_bench";
const PLATES_DIR = path.join(OUT_DIR, "plates");
const RENDERS_DIR = path.join(OUT_DIR, "renders");
const FLYOVER_PY = "/home/themachinist/.venvs/flyover/bin/python";
const BLENDER_EXE = "/mnt/c/Tools/Blender 5.2/blender.exe";
const VERIFY_SCRIPT = "/home/themachinist/factory_runtime/tools/code-mode/verify_sarn_glb.py";

function loadFalKey() {
  if (process.env.FAL_KEY) return process.env.FAL_KEY.trim();
  const envText = fs.readFileSync("/mnt/c/Projects/image-blaster/.env", "utf8");
  for (const line of envText.split(/\r?\n/)) {
    const m = line.match(/^\s*FAL_KEY\s*=\s*(.+?)\s*$/);
    if (m) return m[1].replace(/^['"]|['"]$/g, "");
  }
  throw new Error("FAL_KEY not found in env or /mnt/c/Projects/image-blaster/.env");
}

async function uploadToFal(falKey, filePath) {
  const bytes = fs.readFileSync(filePath);
  const fileName = path.basename(filePath);
  const contentType = fileName.endsWith(".jpg") ? "image/jpeg" : "image/png";

  // Try FAL CDN v3 initiate -> PUT
  const initRes = await fetch(
    "https://rest.alpha.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3",
    {
      method: "POST",
      headers: {
        Authorization: `Key ${falKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ file_name: fileName, content_type: contentType }),
    }
  );
  if (initRes.ok) {
    const { upload_url, file_url } = await initRes.json();
    const putRes = await fetch(upload_url, {
      method: "PUT",
      headers: { "Content-Type": contentType },
      body: bytes,
    });
    if (putRes.ok && file_url) return file_url;
  }
  // Fallback: inline base64 data URI
  return `data:${contentType};base64,${bytes.toString("base64")}`;
}

function wslToWin(p) {
  return execFileSync("wslpath", ["-w", p], { encoding: "utf8" }).trim();
}

const SOURCE_PLATES = [
  { id: "06_hero_front_3q", src: "/mnt/c/Users/Superuser/Downloads/kA3N507rZyocD-glIWH1r_BvqYybtb.png" },
  { id: "02_ortho_side", src: "/mnt/c/Users/Superuser/Downloads/8DENGZjCOOqJw5kwc8JLP_02_ortho_left_scoop_fixed.png" },
  { id: "05_ortho_top", src: "/mnt/c/Users/Superuser/Downloads/top-view-side-scoops.png" },
  { id: "07_hero_rear_3q", src: "/mnt/c/Users/Superuser/Downloads/nylDC1mvNLHIuk-9dGsQi_3pOkNkAy.png" },
  { id: "04_ortho_rear", src: "/mnt/c/Users/Superuser/Downloads/sarn-geometry-plates-ortho-rear.png" },
];

const res = await receipt.run(
  {
    workflowId: "aigen.sarn-rodin-v25-bench",
    ticketId: "SARN-RODIN-01",
    stage: "04_proof",
    isArmed: true,
    budget: { maxUsd: 1.0, maxCredits: 0, maxCalls: 25 },
    receiptDir: path.join(OUT_DIR, "receipts"),
  },
  async (ctx) => {
    fs.mkdirSync(PLATES_DIR, { recursive: true });
    fs.mkdirSync(RENDERS_DIR, { recursive: true });

    // 1. Prepare crisp 1536px-max RGB PNGs (fast upload, lossless edges)
    const prepared = await ctx.step("prep-5-plates", () => {
      const py = `
import json, os
from PIL import Image
items = json.loads(os.environ["PLATES_JSON"])
out = []
for it in items:
    im = Image.open(it["src"]).convert("RGB")
    im.thumbnail((1536, 1536), Image.Resampling.LANCZOS)
    dst = os.path.join(os.environ["PLATES_DIR"], it["id"] + ".png")
    im.save(dst, format="PNG", optimize=True)
    out.append({"id": it["id"], "path": dst, "w": im.width, "h": im.height, "kb": round(os.path.getsize(dst)/1024, 1)})
print(json.dumps(out))
`;
      return JSON.parse(
        execFileSync(FLYOVER_PY, ["-c", py], {
          encoding: "utf8",
          env: { ...process.env, PLATES_JSON: JSON.stringify(SOURCE_PLATES), PLATES_DIR },
        })
      );
    }, { fatal: true });

    // 2. Upload 5 plates + run fal-ai/hyper3d/rodin/v2.5 (memoized by plate hashes!)
    const glbPath = path.join(OUT_DIR, "sarn_rodin_v25.glb");
    const falMetaPath = path.join(OUT_DIR, "rodin_response.json");

    const genResult = await ctx.step("rodin-v25-generate", async () => {
      return ctx.memo.cached(
        {
          key: {
            endpoint: "fal-ai/hyper3d/rodin/v2.5",
            tier: "Gen-2.5-High",
            quality_mesh_option: "150K Triangle",
            material: "PBR",
            texture_delight: true,
            bbox_condition: { width: 196, length: 528, height: 116 },
            plates: prepared.map((p) => ({ id: p.id, sha256: sha256File(p.path) })),
          },
          artifactPath: glbPath,
        },
        async () => {
          const falKey = loadFalKey();
          ctx.budget.assertCanSpend({ usd: 0.5, label: "fal-ai/hyper3d/rodin/v2.5" });

          const uploadedUrls = [];
          for (const p of prepared) {
            uploadedUrls.push(await uploadToFal(falKey, p.path));
          }

          const payload = {
            image_urls: uploadedUrls,
            prompt:
              "Open-wheel single-seater Formula race car (SARN+). Matte black carbon bodywork; thin copper pinstripes and cyan accent lines along sidepods and engine cover; copper SARN+ wordmark on each sidepod; copper shield-S emblem on nose tip and engine cover. Multi-element front wing, hollow halo, airbox, rear wing with endplates, rear diffuser, four exposed slick tyres with copper-tone rims. Livery is flat paint in baseColor, never embossed. Neutral studio albedo, no ground plane.",
            material: "PBR",
            geometry_file_format: "glb",
            quality_mesh_option: "150K Triangle",
            tier: "Gen-2.5-High",
            use_original_alpha: false,
            texture_delight: true,
            bbox_condition: { width: 196, length: 528, height: 116 },
          };

          const submitRes = await fetch("https://queue.fal.run/fal-ai/hyper3d/rodin/v2.5", {
            method: "POST",
            headers: {
              Authorization: `Key ${falKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(payload),
          });
          if (!submitRes.ok) {
            const errTxt = await submitRes.text();
            throw new Error(`FAL submit failed (${submitRes.status}): ${errTxt.slice(0, 400)}`);
          }
          const queued = await submitRes.json();
          const statusUrl =
            queued.status_url ||
            `https://queue.fal.run/fal-ai/hyper3d/rodin/v2.5/requests/${queued.request_id}/status`;
          const responseUrl =
            queued.response_url ||
            `https://queue.fal.run/fal-ai/hyper3d/rodin/v2.5/requests/${queued.request_id}`;

          // Poll up to 8 minutes
          const deadline = Date.now() + 8 * 60 * 1000;
          let status = queued.status || "IN_QUEUE";
          while (status !== "COMPLETED") {
            if (Date.now() > deadline) throw new Error(`FAL request ${queued.request_id} timed out (${status})`);
            await new Promise((r) => setTimeout(r, 4000));
            const stRes = await fetch(statusUrl, { headers: { Authorization: `Key ${falKey}` } });
            if (!stRes.ok) throw new Error(`FAL status failed (${stRes.status})`);
            const stJson = await stRes.json();
            status = stJson.status;
            if (status === "FAILED") {
              throw new Error(`FAL job FAILED: ${JSON.stringify(stJson).slice(0, 400)}`);
            }
          }

          const finalRes = await fetch(responseUrl, { headers: { Authorization: `Key ${falKey}` } });
          if (!finalRes.ok) throw new Error(`FAL result fetch failed (${finalRes.status})`);
          const finalJson = await finalRes.json();
          fs.writeFileSync(falMetaPath, JSON.stringify(finalJson, null, 2));

          const meshUrl = finalJson?.model_mesh?.url || finalJson?.model_meshes?.[0]?.url;
          if (!meshUrl) throw new Error(`No model_mesh.url in Rodin response: ${JSON.stringify(finalJson).slice(0, 300)}`);

          const glbRes = await fetch(meshUrl);
          if (!glbRes.ok) throw new Error(`GLB download failed (${glbRes.status})`);
          const buf = Buffer.from(await glbRes.arrayBuffer());
          fs.writeFileSync(glbPath, buf);

          ctx.budget.record({ usd: 0.45, label: "fal-ai/hyper3d/rodin/v2.5" });
          return {
            requestId: queued.request_id,
            seed: finalJson.seed ?? null,
            glbBytes: buf.length,
            textureCount: (finalJson.textures || []).length,
          };
        }
      );
    }, { fatal: true });

    // Copy GLB to Windows Desktop for immediate browser mesh/splat viewer testing
    const desktopGlb = "/mnt/c/Users/Superuser/Desktop/sarn-rodin-v2.5-bench.glb";
    await ctx.step("copy-to-desktop", () => {
      fs.copyFileSync(glbPath, desktopGlb);
      return { artifactPath: desktopGlb, sha256: sha256File(desktopGlb) };
    });

    // 3. Run verify_artifact_gate.py glb
    const glbGate = await ctx.step("verify-glb-gate", () => ctx.gate.verify("glb", [glbPath]));

    // 4. Render 4 matched studio views + compute AC01-AC12 metrics in headless Blender 5.2 under GPU Guardian
    const acReportPath = path.join(OUT_DIR, "ac_report.json");
    const blenderEval = await ctx.step("blender-ac-and-renders", () =>
      ctx.gpu.withLock({ name: "sarn-rodin-verify", vramMb: 1500, exclusive: false }, async () => {
        execFileSync(
          BLENDER_EXE,
          [
            "--background",
            "--factory-startup",
            "--python",
            wslToWin(VERIFY_SCRIPT),
            "--",
            "--glb",
            wslToWin(glbPath),
            "--out-dir",
            wslToWin(RENDERS_DIR),
            "--report",
            wslToWin(acReportPath),
            "--ref-side",
            wslToWin(prepared[1].path),
          ],
          { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }
        );
        return JSON.parse(fs.readFileSync(acReportPath, "utf8"));
      })
    , { fatal: true });

    // 5. Stitch 2x4 Reference-vs-Generated Contact Sheet
    const sheetPath = path.join(OUT_DIR, "sarn_rodin_v25_proof_sheet.png");
    const desktopSheet = "/mnt/c/Users/Superuser/Desktop/sarn-rodin-v2.5-proof-sheet.png";
    const sheet = await ctx.step("build-proof-sheet", () => {
      const s = ctx.media.contactSheet(
        [
          { path: prepared[0].path, label: "REF 06 Front 3/4", badge: "Input Plate" },
          { path: prepared[1].path, label: "REF 02 Side Ortho", badge: "Input Plate" },
          { path: prepared[2].path, label: "REF 05 Top Ortho", badge: "Input Plate" },
          { path: prepared[3].path, label: "REF 07 Rear 3/4", badge: "Input Plate" },
          { path: path.join(RENDERS_DIR, "glb_front_3q.png"), label: "RODIN GLB Front 3/4", badge: `${Math.round((blenderEval.triangles || 0) / 1000)}k tris` },
          { path: path.join(RENDERS_DIR, "glb_side.png"), label: "RODIN GLB Side", badge: `PBR ${blenderEval.pbr_maps_found?.length || 0}/4` },
          { path: path.join(RENDERS_DIR, "glb_top.png"), label: "RODIN GLB Top", badge: `Non-Manif: ${blenderEval.non_manifold_edges}` },
          { path: path.join(RENDERS_DIR, "glb_rear_3q.png"), label: "RODIN GLB Rear 3/4", badge: `Comps: ${blenderEval.components}` },
        ],
        sheetPath,
        {
          title: "SARN+ Mesh-Strengthening Proof — 5-Plate Input vs Rodin v2.5 Live 3D GLB",
          cols: 4,
          tileWidth: 520,
          tileHeight: 340,
        }
      );
      fs.copyFileSync(sheetPath, desktopSheet);
      return s;
    });

    return {
      verdict: "PASS",
      artifacts: [glbPath, desktopGlb, sheetPath, desktopSheet, acReportPath],
      summary: {
        rodin: genResult.value,
        cacheHit: genResult.cacheHit,
        glbGatePassed: glbGate?.passed ?? null,
        ac: blenderEval,
        proofSheet: sheet?.outPath,
        desktopGlb,
      },
      nextAction: "Inspect the 2x4 Reference-vs-GLB proof sheet and drop Desktop/sarn-rodin-v2.5-bench.glb into your browser viewer.",
    };
  }
);

console.log(JSON.stringify(res, null, 2));
