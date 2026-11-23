import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { spawnSync } from "child_process";

const REMEDIATE = join(process.cwd(), "tools/hive-roster/remediate.ts");

function makeHive(): string {
  const dir = mkdtempSync(join(tmpdir(), "hive-test-"));
  mkdirSync(join(dir, "00-Director"), { recursive: true });
  mkdirSync(join(dir, "10-Projects"), { recursive: true });
  writeFileSync(
    join(dir, "00-Director", "Project-Roster.md"),
    "# Project Roster\n\n- **existing** — Already listed. Hub: `10-Projects/existing/`.\n\n",
    "utf8"
  );
  return dir;
}

function cleanup(dir: string) {
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
}

function run(args: string[]): { code: number; stdout: string; stderr: string } {
  const r = spawnSync("bun", ["run", REMEDIATE, ...args], { encoding: "utf8" });
  return { code: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

describe("remediate.ts", () => {
  let hive: string;

  beforeEach(() => { hive = makeHive(); });
  afterEach(() => { cleanup(hive); });

  it("exits 2 with usage on missing arg", () => {
    const r = run([]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("Usage");
  });

  it("exits 2 with usage on extra arg", () => {
    const r = run([hive, "extra"]);
    expect(r.code).toBe(2);
  });

  it("exits 2 when Project-Roster.md missing", () => {
    rmSync(join(hive, "00-Director", "Project-Roster.md"));
    const r = run([hive]);
    expect(r.code).toBe(2);
  });

  it("appends a missing project in exact format", () => {
    const proj = join(hive, "10-Projects", "cartographer");
    mkdirSync(proj);
    writeFileSync(
      join(proj, "_cartographer-Hub.md"),
      "# Cartographer\n\nRule-tiered AST and `sqlite-vec` capability oracle for autonomous agent workflows.\n\nMore text.",
      "utf8"
    );

    const r = run([hive]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("appended: cartographer");

    const roster = readFileSync(join(hive, "00-Director", "Project-Roster.md"), "utf8");
    expect(roster).toContain("- **cartographer** — Rule-tiered AST and `sqlite-vec` capability oracle for autonomous agent workflows. Hub: `10-Projects/cartographer/`.");
    // Existing line unchanged
    expect(roster).toContain("- **existing** — Already listed.");
  });

  it("skips project already listed by path", () => {
    const proj = join(hive, "10-Projects", "existing");
    mkdirSync(proj);
    writeFileSync(join(proj, "_existing-Hub.md"), "Hub content.", "utf8");

    const before = readFileSync(join(hive, "00-Director", "Project-Roster.md"), "utf8");
    const r = run([hive]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("nothing to append");
    const after = readFileSync(join(hive, "00-Director", "Project-Roster.md"), "utf8");
    expect(after).toBe(before);
  });

  it("skips project already listed by bare name", () => {
    const proj = join(hive, "10-Projects", "existing");
    mkdirSync(proj);
    writeFileSync(join(proj, "_existing-Hub.md"), "Hub content.", "utf8");

    // Remove path token but keep bare name
    writeFileSync(
      join(hive, "00-Director", "Project-Roster.md"),
      "# Roster\n\n- **existing** — Listed by name only.\n\n",
      "utf8"
    );

    const r = run([hive]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("nothing to append");
  });

  it("skips project already listed with parenthetical qualifier", () => {
    const proj = join(hive, "10-Projects", "existing");
    mkdirSync(proj);
    writeFileSync(join(proj, "_existing-Hub.md"), "Hub content.", "utf8");

    // Roster lists project with parenthetical suffix (real Hive format: **name (qualifier)**)
    writeFileSync(
      join(hive, "00-Director", "Project-Roster.md"),
      "# Roster\n\n- **existing (qualifier)** — Listed with parenthetical.\n\n",
      "utf8"
    );

    const r = run([hive]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("nothing to append");
  });

  it("skips folder without _<name>-Hub.md", () => {
    const proj = join(hive, "10-Projects", "nohub");
    mkdirSync(proj);
    // No hub file

    const r = run([hive]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("nothing to append");
  });

  it("skips _-prefixed folder", () => {
    const proj = join(hive, "10-Projects", "_internal");
    mkdirSync(proj);
    writeFileSync(join(proj, "__internal-Hub.md"), "Internal.", "utf8");

    const r = run([hive]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("nothing to append");
  });

  it("extracts summary: skips heading, takes first sentence", () => {
    const proj = join(hive, "10-Projects", "summtest");
    mkdirSync(proj);
    writeFileSync(
      join(proj, "_summtest-Hub.md"),
      "# Title\n\n\n- list item\n| table |\n```code```\n> quote\n<!-- comment -->\nActual summary here. More text after.",
      "utf8"
    );

    const r = run([hive]);
    expect(r.code).toBe(0);
    const roster = readFileSync(join(hive, "00-Director", "Project-Roster.md"), "utf8");
    expect(roster).toContain("Actual summary here. Hub:");
  });

  it("caps summary at 200 chars at word boundary, ends with …", () => {
    const proj = join(hive, "10-Projects", "longsum");
    mkdirSync(proj);
    const long = "a".repeat(50) + " " + "b".repeat(50) + " " + "c".repeat(50) + " " + "d".repeat(50) + " " + "e".repeat(50) + ". Extra.";
    writeFileSync(join(proj, "_longsum-Hub.md"), long, "utf8");

    const r = run([hive]);
    expect(r.code).toBe(0);
    const roster = readFileSync(join(hive, "00-Director", "Project-Roster.md"), "utf8");
    const line = roster.split("\n").find(l => l.includes("longsum"))!;
    expect(line.length).toBeLessThanOrEqual(250); // line overhead
    expect(line).toContain("… Hub:");
  });

  it("falls back to 'See hub.' when no valid summary line", () => {
    const proj = join(hive, "10-Projects", "emptyhub");
    mkdirSync(proj);
    writeFileSync(join(proj, "_emptyhub-Hub.md"), "# Only\n\n- list\n| table |", "utf8");

    const r = run([hive]);
    expect(r.code).toBe(0);
    const roster = readFileSync(join(hive, "00-Director", "Project-Roster.md"), "utf8");
    expect(roster).toContain("- **emptyhub** — See hub. Hub:");
  });

  it("second run is idempotent (writes nothing)", () => {
    const proj = join(hive, "10-Projects", "once");
    mkdirSync(proj);
    writeFileSync(join(proj, "_once-Hub.md"), "Once only.", "utf8");

    const r1 = run([hive]);
    expect(r1.code).toBe(0);
    expect(r1.stdout).toContain("appended: once");

    const r2 = run([hive]);
    expect(r2.code).toBe(0);
    expect(r2.stdout).toContain("nothing to append");
  });

  it("existing lines remain byte-identical after append", () => {
    const proj = join(hive, "10-Projects", "newone");
    mkdirSync(proj);
    writeFileSync(join(proj, "_newone-Hub.md"), "New project summary.", "utf8");

    const before = readFileSync(join(hive, "00-Director", "Project-Roster.md"), "utf8");
    run([hive]);
    const after = readFileSync(join(hive, "00-Director", "Project-Roster.md"), "utf8");

    // Strip trailing empty line from split for comparison
    const beforeLines = before.replace(/\n$/, "").split("\n");
    const afterLines = after.replace(/\n$/, "").split("\n");
    for (let i = 0; i < beforeLines.length; i++) {
      expect(afterLines[i]).toBe(beforeLines[i]);
    }
    // Verify we appended exactly one line
    expect(afterLines.length).toBe(beforeLines.length + 1);
  });
});