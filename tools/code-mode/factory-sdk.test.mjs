/**
 * Verification suite for factory-sdk.mjs, OMC v3 skill manifest, GPU Guardian lease,
 * and live multimodal contact-sheet reduction.
 *
 * Run: node /home/themachinist/factory_runtime/tools/code-mode/factory-sdk.test.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  budget,
  BudgetExceededError,
  gate,
  gpu,
  media,
  memo,
  receipt,
} from "./factory-sdk.mjs";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "factory-sdk-test-"));
const receiptDir = path.join(tmpDir, "receipts");

async function testOmcManifest() {
  const manifestPath = "/home/themachinist/.claude/skills/code-mode-orchestration/skill.omc.json";
  const schemaPath =
    "/mnt/c/Users/Superuser/iCloudDrive/open-model-contracts/spec/json-schema/omc.v3.skill.schema.json";
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const schema = JSON.parse(fs.readFileSync(schemaPath, "utf8"));
  const def = schema.definitions["omc.v3.skill"];

  for (const req of def.required) {
    assert.ok(req in manifest, `OMC manifest missing required field: ${req}`);
  }
  assert.ok(def.properties.category.enum.includes(manifest.category), "Invalid OMC category");
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/, "Invalid semver version");
  for (const key of Object.keys(manifest)) {
    assert.ok(key in def.properties, `Unexpected OMC property (additionalProperties: false): ${key}`);
  }
  console.log("PASS testOmcManifest");
}

async function testPartialFailureAndReceipts() {
  const res = await receipt.run(
    {
      workflowId: "test.partial-recovery",
      ticketId: "TKT-TEST",
      stage: "03_build",
      isArmed: false,
      receiptDir,
    },
    async (ctx) => {
      const a = await ctx.step("step-ok", async () => ({ value: 42 }));
      assert.equal(a.value, 42);
      const b = await ctx.step("step-fail", async () => {
        throw new Error("simulated transient step error");
      });
      assert.equal(b, null);
      return { verdict: "FIX", nextAction: "Retry step-fail only" };
    }
  );

  assert.equal(res.ok, false);
  assert.equal(res.verdict, "FIX");
  assert.equal(res.completed.length, 1);
  assert.equal(res.failed.length, 1);
  assert.equal(res.failed[0].retryable, true);
  assert.ok(fs.existsSync(res.receiptPath), "Per-run receipt JSON written");
  const jsonl = fs.readFileSync(path.join(receiptDir, "code_mode_runs.jsonl"), "utf8").trim().split("\n");
  assert.equal(jsonl.length, 1);
  console.log("PASS testPartialFailureAndReceipts");
}

async function testBudgetGuardBlocksBeforeSpend() {
  const g = budget.createGuard({ maxCredits: 100, maxUsd: 2.0, maxCalls: 5 });
  g.assertCanSpend({ credits: 60, usd: 1.0, label: "job-1" });
  g.record({ credits: 60, usd: 1.0, label: "job-1" });

  assert.throws(
    () => g.assertCanSpend({ credits: 50, usd: 0.5, label: "job-2" }),
    BudgetExceededError,
    "Should block overspend before dispatch"
  );
  assert.equal(g.snapshot().creditsUsed, 60, "Blocked call must not increment spend");
  console.log("PASS testBudgetGuardBlocksBeforeSpend");
}

async function testMemoAndGraduation() {
  const artifact = path.join(tmpDir, "memo-artifact.txt");
  let computeCount = 0;

  const runOnce = () =>
    receipt.run(
      {
        workflowId: "test.graduating-workflow",
        ticketId: "TKT-TEST",
        stage: "04_proof",
        isArmed: true,
        receiptDir,
      },
      async (ctx) => {
        const m = await ctx.step("memo-build", () =>
          ctx.memo.cached({ key: { v: 1, site: "st-vincents" }, artifactPath: artifact }, async () => {
            computeCount += 1;
            fs.writeFileSync(artifact, "verified-output");
            return { computed: true };
          })
        );
        return { verdict: "PASS", summary: { cacheHit: m.cacheHit } };
      }
    );

  const r1 = await runOnce();
  assert.equal(r1.ok, true);
  assert.equal(r1.graduationReady, false, "First pass should not trigger graduation yet");
  assert.equal(r1.summary.cacheHit, false);

  const r2 = await runOnce();
  assert.equal(r2.ok, true);
  assert.equal(r2.graduationReady, true, "Second verified pass must flag graduationReady");
  assert.equal(r2.summary.cacheHit, true, "Second run must hit content-hash memo");
  assert.equal(computeCount, 1, "Memoized step should compute exactly once");
  console.log("PASS testMemoAndGraduation");
}

async function testLiveGpuGuardianLease() {
  const st = await gpu.status();
  assert.equal(st.reachable, true, "GPU Guardian should be reachable on 127.0.0.1:8790");
  let sawLeaseId = null;
  await gpu.withLock({ name: "factory-sdk-selftest", vramMb: 128, exclusive: false }, async (lease) => {
    sawLeaseId = lease.leaseId;
    assert.ok(lease.leaseId, "Expected a real Guardian lease ID");
  });
  const after = await gpu.status();
  const leaked = (after.leases || []).some((l) => l.id === sawLeaseId);
  assert.equal(leaked, false, "Lease must be cleanly released in finally");
  console.log(`PASS testLiveGpuGuardianLease (lease ${sawLeaseId} acquired & released, level=${st.level?.name})`);
}

async function testLiveGateAndContactSheet() {
  const vram = gate.verify("vram", []);
  assert.equal(typeof vram.passed, "boolean");

  const proofSheet = "/home/themachinist/factory_runtime/memory/code_mode_receipts/st-vincents-proof-sheet.png";
  fs.mkdirSync(path.dirname(proofSheet), { recursive: true });

  const sheet = media.contactSheet(
    [
      {
        path: "/mnt/f/Hi3D/.sparc3d-runtime/environments/prod/workspaces/asset_40a3d5e9/exports/st-vincents-preview/hi3d-campus-overview.png",
        label: "Raw Photogrammetry Capture",
        badge: "538k tris",
      },
      {
        path: "/mnt/f/Hi3D/.sparc3d-runtime/environments/prod/workspaces/asset_40a3d5e9/exports/st-vincents-mini/hi3d-stvincents-miniature.png",
        label: "Hi3D v6 Display Ref",
        badge: "145 MB GLB",
      },
      {
        path: "/mnt/c/Users/Superuser/Desktop/TKT-004-A07-preview/three-quarter.png",
        label: "TKT-004 A07 Preview",
        badge: "OSM Boxes",
      },
      {
        path: "/home/themachinist/factory_runtime/worktrees/TKT-004/icm_stages/TKT-004/02_still_or_mesh/rerun_v1/hi3d-stvincents-miniature.png",
        label: "Hi3D v1 Watertight Relief",
        badge: "0 non-manifold",
      },
    ],
    proofSheet,
    { title: "Code Mode Contact-Sheet Reduction — St. Vincent's 4-Way Audit", cols: 2, tileWidth: 640, tileHeight: 400 }
  );

  assert.equal(sheet.tilesLoaded, 4);
  assert.ok(sheet.bytes > 20000);
  assert.ok(fs.existsSync(proofSheet));
  console.log(`PASS testLiveGateAndContactSheet (${sheet.width}x${sheet.height}, ${(sheet.bytes / 1024).toFixed(1)} KB -> ${proofSheet})`);
}

await testOmcManifest();
await testPartialFailureAndReceipts();
await testBudgetGuardBlocksBeforeSpend();
await testMemoAndGraduation();
await testLiveGpuGuardianLease();
await testLiveGateAndContactSheet();

fs.rmSync(tmpDir, { recursive: true, force: true });
console.log("ALL FACTORY-SDK TESTS PASSED");
