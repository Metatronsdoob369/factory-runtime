import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { parseLedger } from "../../scripts/coverage/model.ts";

const FACTORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const GATE_PY = "/home/themachinist/.venvs/flyover/bin/python";
const GATE_SCRIPT = "/home/themachinist/.claude/skills/spatial-media-factory/scripts/verify_artifact_gate.py";
const LIMITS = path.join(FACTORY_ROOT, "factory", "locked_evals", "mesh_gate_limits.json");
const BLENDER = "/mnt/c/Tools/Blender 5.2/blender.exe";

const available = fs.existsSync(GATE_PY) && fs.existsSync(GATE_SCRIPT);

interface Finding {
  readonly check: string;
  readonly verdict?: string;
}

interface MeshReport {
  readonly gate?: string;
  readonly gate_version?: number;
  readonly verdict: string;
  readonly passed: boolean;
  readonly profile?: string;
  readonly sha256?: string;
  readonly reasons: readonly Finding[];
  readonly warnings: readonly Finding[];
  readonly metrics: Readonly<Record<string, unknown>>;
  readonly error?: string;
}

function makeFixtures(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mesh-gate-"));
  const res = spawnSync(GATE_PY, [path.join(FACTORY_ROOT, "tests/fixtures/mesh_gate/make_fixtures.py"), dir], {
    encoding: "utf8",
  });
  assert.equal(res.status, 0, res.stderr);
  return dir;
}

function runMesh(args: readonly string[], env: Readonly<Record<string, string>> = {}) {
  const res = spawnSync(GATE_PY, [GATE_SCRIPT, "mesh", ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
    timeout: 300_000,
  });
  return { status: res.status, stderr: res.stderr, report: JSON.parse(res.stdout) as MeshReport };
}

function checks(findings: readonly Finding[]): string[] {
  return findings.map((f) => f.check);
}

describe("mesh gate", { skip: !available && "spatial gate not installed", timeout: 600_000 }, () => {
  const dir = available ? makeFixtures() : "";
  const f = (name: string) => path.join(dir, name);
  const base = ["--limits", LIMITS, "--skip-reopen"];

  it("passes a textured, tagged, closed box at the expected size", () => {
    const { status, report } = runMesh([f("good.glb"), "--profile", "hero-realtime", "--expected-size-m", "1.0", ...base]);
    assert.equal(report.verdict, "PASS", JSON.stringify(report.reasons));
    assert.equal(status, 0);
    assert.equal(report.passed, true);
    assert.equal(report.gate, "mesh");
    assert.equal(report.gate_version, 1);
    assert.match(report.sha256 ?? "", /^[0-9a-f]{64}$/);
    assert.equal(report.metrics.triangles, 12);
    assert.deepEqual(report.reasons, []);
    assert.ok(checks(report.warnings).includes("normal_maps"));
    assert.ok(checks(report.warnings).includes("reopen_skipped"));
  });

  it("reads profile and size from the stage brief", () => {
    const { status, report } = runMesh([f("good.glb"), "--brief", f("stage-contract.json"), ...base]);
    assert.equal(status, 0, JSON.stringify(report.reasons));
    assert.equal(report.profile, "hero-realtime");
  });

  it("sends a mesh with no UVs and no base color texture to FIX", () => {
    const { status, report } = runMesh([f("untextured.glb"), "--profile", "environment", "--expected-size-m", "1.0", ...base]);
    assert.equal(status, 1);
    assert.equal(report.verdict, "FIX");
    assert.equal(report.passed, false);
    assert.ok(checks(report.reasons).includes("uv_coverage"));
    assert.ok(checks(report.reasons).includes("base_color_texture"));
  });

  it("sends textures below the profile minimum to FIX", () => {
    const { report } = runMesh([f("small_texture.glb"), "--profile", "hero-render", "--expected-size-m", "1.0", ...base]);
    assert.equal(report.verdict, "FIX");
    assert.ok(checks(report.reasons).includes("texture_size"));
  });

  it("fails a mesh with no unit tag or a unit other than meters", () => {
    for (const name of ["no_units.glb", "feet.glb"]) {
      const { status, report } = runMesh([f(name), "--profile", "hero-render", "--expected-size-m", "1.0", ...base]);
      assert.equal(status, 1);
      assert.equal(report.verdict, "FAIL", name);
      assert.ok(checks(report.reasons).includes("unit_tag"), name);
    }
  });

  it("fails a corrupt file", () => {
    const { status, report } = runMesh([f("corrupt.glb"), "--profile", "hero-render", "--expected-size-m", "1.0", ...base]);
    assert.equal(status, 1);
    assert.equal(report.verdict, "FAIL");
    assert.ok(checks(report.reasons).includes("file_integrity"));
  });

  it("sends an unverified or wrong scale to FIX", () => {
    const unverified = runMesh([f("good.glb"), "--profile", "hero-render", ...base]).report;
    assert.equal(unverified.verdict, "FIX");
    assert.ok(checks(unverified.reasons).includes("scale_unverified"));

    const wrong = runMesh([f("good.glb"), "--profile", "hero-render", "--expected-size-m", "2.0", ...base]).report;
    assert.equal(wrong.verdict, "FIX");
    assert.ok(checks(wrong.reasons).includes("scale"));
  });

  it("sends a mesh over its triangle budget to FIX", () => {
    const { report } = runMesh([
      f("good.glb"), "--profile", "hero-realtime", "--expected-size-m", "1.0", "--max-triangles", "6", ...base,
    ]);
    assert.equal(report.verdict, "FIX");
    assert.ok(checks(report.reasons).includes("triangle_budget"));
  });

  it("requires one dominant piece for hero profiles but not for environments", () => {
    const hero = runMesh([f("floaters.glb"), "--profile", "hero-render", "--expected-size-m", "3.55", ...base]).report;
    assert.equal(hero.verdict, "FIX");
    assert.ok(checks(hero.reasons).includes("largest_piece"));

    const env = runMesh([f("floaters.glb"), "--profile", "environment", "--expected-size-m", "3.55", ...base]).report;
    assert.equal(env.verdict, "PASS", JSON.stringify(env.reasons));
  });

  it("sends edges shared by three faces to FIX", () => {
    const { report } = runMesh([f("fin.glb"), "--profile", "hero-realtime", "--expected-size-m", "1.0", ...base]);
    assert.equal(report.verdict, "FIX");
    assert.ok(checks(report.reasons).includes("nonmanifold_edges"));
  });

  it("lets environments through with small tiles and seam edges, reported as warnings", () => {
    const fin = runMesh([f("fin.glb"), "--profile", "environment", "--expected-size-m", "1.0", ...base]).report;
    assert.equal(fin.verdict, "PASS", JSON.stringify(fin.reasons));
    assert.ok(checks(fin.warnings).includes("nonmanifold_edges"));

    const small = runMesh([f("small_texture.glb"), "--profile", "environment", "--expected-size-m", "1.0", ...base]).report;
    assert.equal(small.verdict, "PASS", JSON.stringify(small.reasons));
  });

  it("refuses a limits file that downgrades UVs or textures to warnings", () => {
    const limits = JSON.parse(fs.readFileSync(LIMITS, "utf8")) as {
      profiles: Record<string, { warn_only?: string[] }>;
    };
    limits.profiles.environment.warn_only = ["nonmanifold_edges", "uv_coverage"];
    const tampered = f("tampered_limits.json");
    fs.writeFileSync(tampered, JSON.stringify(limits));
    const { status, report } = runMesh([f("good.glb"), "--profile", "environment", "--limits", tampered, "--skip-reopen"]);
    assert.equal(status, 2);
    assert.equal(report.verdict, "ERROR");
    assert.match(report.error ?? "", /uv_coverage/);
  });

  it("hands print-solid to the STL solid check", () => {
    const { status, report } = runMesh([f("solid.stl"), "--profile", "print-solid", ...base]);
    assert.equal(status, 0);
    assert.equal(report.passed, true);
  });

  it("exits 2 with ERROR when the gate cannot run", () => {
    const noLimits = runMesh([f("good.glb"), "--profile", "hero-render", "--limits", f("absent.json"), "--skip-reopen"]);
    assert.equal(noLimits.status, 2);
    assert.equal(noLimits.report.verdict, "ERROR");

    const badProfile = runMesh([f("good.glb"), "--profile", "hero-imaginary", ...base]);
    assert.equal(badProfile.status, 2);
    assert.equal(badProfile.report.verdict, "ERROR");
  });

  it("records FIX in the coverage ledger", () => {
    const ledger = f("ledger.jsonl");
    runMesh(
      [f("untextured.glb"), "--profile", "hero-render", "--expected-size-m", "1.0", ...base, "--ticket", "tkt-test", "--route", "mesh.gate"],
      { FACTORY_COVERAGE_LEDGER: ledger },
    );
    const entries = parseLedger(fs.readFileSync(ledger, "utf8")).entries;
    assert.equal(entries.length, 1);
    assert.equal(entries[0].verdict, "FIX");
    assert.equal(entries[0].route, "mesh.gate");
  });

  it("reopens the file in a fresh Blender", { skip: !fs.existsSync(BLENDER) && "Blender 5.2 not installed", timeout: 600_000 }, () => {
    const { status, report } = runMesh([f("good.glb"), "--profile", "hero-realtime", "--expected-size-m", "1.0", "--limits", LIMITS]);
    assert.equal(report.verdict, "PASS", JSON.stringify(report.reasons));
    assert.equal(status, 0);
    assert.equal(report.metrics.reopen_mesh_objects, 1);
    assert.ok(!checks(report.warnings).includes("reopen_skipped"));
  });
});
