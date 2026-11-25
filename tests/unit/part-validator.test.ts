/**
 * tests/unit/part-validator.test.ts
 *
 * Integration tests for tools/factory_mesh_pipeline/validate-parts.sh
 *
 * Test matrix:
 *   1. Usage error exits 2 when no --parts / --assembly given.
 *   2. --contracts-only PASS on examples/parts + ASM_OpenWheel_Base.json
 *      (exit 0, JSON report written, failed == 0, passed >= 4).
 *   3. Headless Blender 5.2 PASS on examples/parts + ASM_OpenWheel_Base.json
 *      (exit 0, mesh_checks true, failed 0, passed >= 4).
 *   4. Headless Blender 5.2 FAIL-CLOSED on tests/bad_parts
 *      (exit 1, mesh_checks true, all 5 error codes present).
 *
 * Tests 3 & 4 are skipped automatically when BLENDER_BIN is unavailable.
 * Run with: bun test tests/unit/part-validator.test.ts
 */

import { describe, test, expect } from "bun:test";
import { spawnSync }              from "child_process";
import { existsSync, readFileSync, mkdirSync } from "fs";
import { tmpdir }                 from "os";
import { join }                   from "path";

// ── Paths ────────────────────────────────────────────────────────────────────

const ROOT         = join(import.meta.dir, "../..");
const WRAPPER      = join(ROOT, "tools/factory_mesh_pipeline/validate-parts.sh");
const CONTRACT_DIR = join(ROOT, "tools/factory_mesh_pipeline/contract");
const EXAMPLES_PARTS = join(CONTRACT_DIR, "examples/parts");
const EXAMPLES_ASM   = join(CONTRACT_DIR, "examples/ASM_OpenWheel_Base.json");
const BAD_PARTS      = join(CONTRACT_DIR, "tests/bad_parts");

const BLENDER_BIN = process.env.BLENDER_BIN ?? "/mnt/c/Tools/Blender 5.2/blender.exe";
const BLENDER_OK  = existsSync(BLENDER_BIN);

// ── Helper ───────────────────────────────────────────────────────────────────

interface RunResult {
  exitCode: number;
  stdout:   string;
  stderr:   string;
}

function run(extraArgs: string[], timeoutMs = 30_000): RunResult {
  const result = spawnSync("bash", [WRAPPER, ...extraArgs], {
    timeout: timeoutMs,
    cwd:     ROOT,
    env:     { ...process.env, BLENDER_BIN },
  });
  return {
    exitCode: result.status ?? -1,
    stdout:   result.stdout?.toString("utf-8") ?? "",
    stderr:   result.stderr?.toString("utf-8") ?? "",
  };
}

function tmpReport(label: string): string {
  const dir = join(tmpdir(), `tkt005-${label}-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  return join(dir, "report.json");
}

function readReport(path: string): Record<string, any> {
  return JSON.parse(readFileSync(path, "utf-8"));
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe("validate-parts.sh", () => {
  // 1. Usage error
  test("exits 2 when no --parts or --assembly provided", () => {
    const r = run([], 10_000);
    expect(r.exitCode).toBe(2);
  });

  // 2. contracts-only mode (no Blender required)
  test("--contracts-only PASS: examples/parts + ASM_OpenWheel_Base (exit 0, failed=0, passed≥4)", () => {
    const report = tmpReport("contracts-only");
    const r = run([
      "--contracts-only",
      "--parts",    EXAMPLES_PARTS,
      "--assembly", EXAMPLES_ASM,
      "--report",   report,
    ], 60_000);

    expect(r.exitCode).toBe(0);
    expect(existsSync(report)).toBe(true);

    const data = readReport(report);
    expect(data.failed).toBe(0);
    expect(data.passed).toBeGreaterThanOrEqual(4);
  }, 60_000);

  // 3. Headless Blender PASS
  const blenderPassTest = BLENDER_OK ? test : test.skip;
  blenderPassTest(
    "headless Blender PASS: examples/parts + ASM_OpenWheel_Base (exit 0, mesh_checks=true, failed=0, passed≥4)",
    () => {
      const report = tmpReport("blender-pass");
      const r = run([
        "--parts",    EXAMPLES_PARTS,
        "--assembly", EXAMPLES_ASM,
        "--report",   report,
      ], 300_000);

      expect(r.exitCode).toBe(0);
      expect(existsSync(report)).toBe(true);

      const data = readReport(report);
      expect(data.mesh_checks).toBe(true);
      expect(data.failed).toBe(0);
      expect(data.passed).toBeGreaterThanOrEqual(4);
    },
    300_000,
  );

  // 4. Headless Blender FAIL-CLOSED on bad_parts
  const blenderFailTest = BLENDER_OK ? test : test.skip;
  blenderFailTest(
    "headless Blender FAIL-CLOSED: bad_parts exit 1 + all 5 error codes (BOUNDS, MISSING_SLOT, EXTRA_SLOT, LIVERY_UV_OVERLAP, MISSING_SOCKET)",
    () => {
      const report = tmpReport("blender-fail");
      const r = run([
        "--parts",  BAD_PARTS,
        "--report", report,
      ], 300_000);

      // Must exit 1 (--python-exit-code 1 propagates through Blender)
      expect(r.exitCode).toBe(1);
      expect(existsSync(report)).toBe(true);

      const data = readReport(report);
      expect(data.mesh_checks).toBe(true);
      expect(data.failed).toBeGreaterThanOrEqual(1);

      const codes = new Set<string>(
        (data.reports as any[]).flatMap((rep: any) =>
          (rep.errors as any[]).map((e: any) => e.code as string)
        )
      );

      const required = ["BOUNDS", "MISSING_SLOT", "EXTRA_SLOT", "LIVERY_UV_OVERLAP", "MISSING_SOCKET"];
      for (const code of required) {
        expect(codes.has(code)).toBe(true);
      }
    },
    300_000,
  );
});
