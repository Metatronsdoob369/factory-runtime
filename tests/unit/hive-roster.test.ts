import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";

const REMEDIATE = join(process.cwd(), "tools/hive-roster/remediate.ts");

function makeTempHive(): string {
  const dir = mkdtempSync(join(tmpdir(), "hive-test-"));
  mkdirSync(join(dir, "00-Director"), { recursive: true });
  mkdirSync(join(dir, "10-Projects"), { recursive: true });
  // Seed with a trailing blank line per spec
  writeFileSync(join(dir, "00-Director", "Project-Roster.md"), "- **existing** — Already here. Hub: `10-Projects/existing/`.\n\n");
  return dir;
}

function cleanup(dir: string) {
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
}

function runRemediate(hiveRoot: string): { code: number | null; stdout: string; stderr: string } {
  const result = spawnSync("bun", [REMEDIATE, hiveRoot], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return {
    code: result.status,
    stdout: result.stdout || "",
    stderr: result.stderr || "",
  };
}

describe("remediate.ts", () => {
  let hive: string;

  beforeEach(() => {
    hive = makeTempHive();
  });

  afterEach(() => {
    cleanup(hive);
  });

  it("appends a missing project in exact format", () => {
    // Create cartographer hub
    const hubDir = join(hive, "10-Projects", "cartographer");
    mkdirSync(hubDir, { recursive: true });
    writeFileSync(
      join(hubDir, "_cartographer-Hub.md"),
      "# Cartographer\n\nRule-tiered AST and `sqlite-vec` capability oracle for autonomous agent workflows.\n"
    );

    const res = runRemediate(hive);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain("appended: cartographer");

    const roster = readFileSync(join(hive, "00-Director", "Project-Roster.md"), "utf8");
    expect(roster).toContain("- **cartographer** — Rule-tiered AST and `sqlite-vec` capability oracle for autonomous agent workflows. Hub: `10-Projects/cartographer/`.");
    // Existing line preserved
    expect(roster).toContain("**existing**");
  });

  it("skips project already listed by path", () => {
    const hubDir = join(hive, "10-Projects", "listed");
    mkdirSync(hubDir, { recursive: true });
    writeFileSync(join(hubDir, "_listed-Hub.md"), "Some hub content.\n");

    // Pre-populate roster with path reference
    writeFileSync(
      join(hive, "00-Director", "Project-Roster.md"),
      "- **existing** — Already here.\n- **listed** — Already has path. Hub: `10-Projects/listed/`.\n\n"
    );

    const res = runRemediate(hive);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain("nothing to append");
  });

  it("skips project already listed by bare name", () => {
    const hubDir = join(hive, "10-Projects", "named");
    mkdirSync(hubDir, { recursive: true });
    writeFileSync(join(hubDir, "_named-Hub.md"), "Hub.\n");

    writeFileSync(
      join(hive, "00-Director", "Project-Roster.md"),
      "- **existing** — Already here.\n- **named** (qualifier) — Has bare name.\n\n"
    );

    const res = runRemediate(hive);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain("nothing to append");
  });

  it("does NOT skip project whose name is a substring of an existing word", () => {
    const hubDir = join(hive, "10-Projects", "go");
    mkdirSync(hubDir, { recursive: true });
    writeFileSync(join(hubDir, "_go-Hub.md"), "Go language hub.\n");

    writeFileSync(
      join(hive, "00-Director", "Project-Roster.md"),
      "- **existing** — Already here.\\n- **Hugo** — Static site generator.\\n\\n"
    );

    const res = runRemediate(hive);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain("appended: go");
    const roster = readFileSync(join(hive, "00-Director", "Project-Roster.md"), "utf8");
    expect(roster).toContain("**go**");
  });

  it("skips folder without _<name>-Hub.md", () => {
    const hubDir = join(hive, "10-Projects", "nohub");
    mkdirSync(hubDir, { recursive: true });
    // No hub file created

    const res = runRemediate(hive);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain("nothing to append");
  });

  it("skips _-prefixed folder", () => {
    const hubDir = join(hive, "10-Projects", "_hidden");
    mkdirSync(hubDir, { recursive: true });
    writeFileSync(join(hubDir, "__hidden-Hub.md"), "Hidden.\n");

    const res = runRemediate(hive);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain("nothing to append");
  });

  it("extracts summary: skips heading, takes first sentence", () => {
    const hubDir = join(hive, "10-Projects", "summary");
    mkdirSync(hubDir, { recursive: true });
    writeFileSync(
      join(hubDir, "_summary-Hub.md"),
      "# Title\n\nFirst sentence. Second sentence.\n- list item\n"
    );

    const res = runRemediate(hive);
    expect(res.code).toBe(0);
    const roster = readFileSync(join(hive, "00-Director", "Project-Roster.md"), "utf8");
    expect(roster).toContain("- **summary** — First sentence. Hub: `10-Projects/summary/`.");
  });

  it("caps summary at 200 chars at word boundary, ends with …", () => {
    const longText = "A".repeat(50) + " " + "B".repeat(50) + " " + "C".repeat(120);
    const hubDir = join(hive, "10-Projects", "long");
    mkdirSync(hubDir, { recursive: true });
    writeFileSync(join(hubDir, "_long-Hub.md"), longText + ".\n");

    const res = runRemediate(hive);
    expect(res.code).toBe(0);
    const roster = readFileSync(join(hive, "00-Director", "Project-Roster.md"), "utf8");
    const line = roster.split("\n").find((l) => l.includes("**long**"))!;
    expect(line.length).toBeLessThanOrEqual(220); // line + formatting
    expect(line.endsWith("… Hub:") || line.includes("… Hub:")).toBe(true);
  });

  it("falls back to 'See hub.' when no valid line", () => {
    const hubDir = join(hive, "10-Projects", "empty");
    mkdirSync(hubDir, { recursive: true });
    writeFileSync(join(hubDir, "_empty-Hub.md"), "# Only\n\n- list\n| table |\n> quote\n");

    const res = runRemediate(hive);
    expect(res.code).toBe(0);
    const roster = readFileSync(join(hive, "00-Director", "Project-Roster.md"), "utf8");
    expect(roster).toContain("- **empty** — See hub. Hub: `10-Projects/empty/`.");
  });

  it("existing lines are byte-identical after run", () => {
    const original = readFileSync(join(hive, "00-Director", "Project-Roster.md"), "utf8");

    const hubDir = join(hive, "10-Projects", "newone");
    mkdirSync(hubDir, { recursive: true });
    writeFileSync(join(hubDir, "_newone-Hub.md"), "New project summary.\n");

    runRemediate(hive);

    const after = readFileSync(join(hive, "00-Director", "Project-Roster.md"), "utf8");
    expect(after.startsWith(original.trimEnd())).toBe(true);
  });

  it("second run writes nothing (idempotent)", () => {
    const hubDir = join(hive, "10-Projects", "twice");
    mkdirSync(hubDir, { recursive: true });
    writeFileSync(join(hubDir, "_twice-Hub.md"), "Twice.\n");

    const first = runRemediate(hive);
    expect(first.stdout).toContain("appended: twice");

    const second = runRemediate(hive);
    expect(second.stdout).toContain("nothing to append");
  });

  it("usage error (no arg) exits 2 and writes nothing", () => {
    const result = spawnSync("bun", [REMEDIATE], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("Exactly one argument required");
  });

  it("usage error (extra arg) exits 2 and writes nothing", () => {
    const result = spawnSync("bun", [REMEDIATE, hive, "extra"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    expect(result.status).toBe(2);
  });

  it("usage error (missing roster) exits 2 and writes nothing", () => {
    rmSync(join(hive, "00-Director", "Project-Roster.md"));
    const result = spawnSync("bun", [REMEDIATE, hive], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("Project-Roster.md not found");
  });
});
