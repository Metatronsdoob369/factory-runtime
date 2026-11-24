import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import {
  mkdtempSync,
  rmSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  cpSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";

const GUARD = join(process.cwd(), "tools/hive-roster/guard.ts");

function makeTempRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "guard-test-"));
  // Initialize as a git repo
  spawnSync("git", ["init", "-q"], { cwd: dir, stdio: "ignore" });
  spawnSync("git", ["config", "user.name", "test"], { cwd: dir, stdio: "ignore" });
  spawnSync("git", ["config", "user.email", "test@test"], { cwd: dir, stdio: "ignore" });

  // Create minimal Hive structure
  mkdirSync(join(dir, "00-Director"), { recursive: true });
  mkdirSync(join(dir, "10-Projects"), { recursive: true });

  // Seed roster with existing entry
  writeFileSync(
    join(dir, "00-Director", "Project-Roster.md"),
    "- **existing** — Already here. Hub: `10-Projects/existing/`.\n\n"
  );

  // Create existing hub
  mkdirSync(join(dir, "10-Projects", "existing"), { recursive: true });
  writeFileSync(join(dir, "10-Projects", "existing", "_existing-Hub.md"), "Existing hub.\n");

  // Initial commit
  spawnSync("git", ["add", "-A"], { cwd: dir, stdio: "ignore" });
  spawnSync("git", ["commit", "-qm", "initial"], { cwd: dir, stdio: "ignore" });

  return dir;
}

function cleanup(dir: string) {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {}
}

function runGuard(hiveDir: string, baseRef: string): { code: number | null; stdout: string; stderr: string } {
  const result = spawnSync("bun", [GUARD, hiveDir, baseRef], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return {
    code: result.status,
    stdout: result.stdout || "",
    stderr: result.stderr || "",
  };
}

describe("guard.ts", () => {
  let repo: string;
  let baseRef: string;

  beforeEach(() => {
    repo = makeTempRepo();
    // Create cartographer hub BEFORE baseRef so it exists in base commit
    // (simulates real Hive where hubs pre-exist and only roster is missing the line)
    const cartoDir = join(repo, "10-Projects", "cartographer");
    mkdirSync(cartoDir, { recursive: true });
    writeFileSync(join(cartoDir, "_cartographer-Hub.md"), "Capability oracle.\n");

    const alphaDir = join(repo, "10-Projects", "alpha");
    mkdirSync(alphaDir, { recursive: true });
    writeFileSync(join(alphaDir, "_alpha-Hub.md"), "Alpha hub.\n");

    const bravoDir = join(repo, "10-Projects", "bravo");
    mkdirSync(bravoDir, { recursive: true });
    writeFileSync(join(bravoDir, "_bravo-Hub.md"), "Bravo hub.\n");

    const dupDir = join(repo, "10-Projects", "dup");
    mkdirSync(dupDir, { recursive: true });
    writeFileSync(join(dupDir, "_dup-Hub.md"), "Dup.\n");

    const existingCaseDir = join(repo, "10-Projects", "Existing");
    mkdirSync(existingCaseDir, { recursive: true });
    writeFileSync(join(existingCaseDir, "_Existing-Hub.md"), "Case variant.\n");

    const ghostDir = join(repo, "10-Projects", "ghost");
    mkdirSync(ghostDir, { recursive: true });
    writeFileSync(join(ghostDir, "_ghost-Hub.md"), "Ghost hub exists.\n");

    // Re-commit with all hubs present
    spawnSync("git", ["add", "-A"], { cwd: repo, stdio: "ignore" });
    spawnSync("git", ["commit", "--amend", "-qm", "initial with hubs"], { cwd: repo, stdio: "ignore" });

    baseRef = spawnSync("git", ["rev-parse", "HEAD"], {
      cwd: repo,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).stdout.trim();
  });

  afterEach(() => {
    cleanup(repo);
  });

  it("accepts one valid appended line", () => {
    // Create cartographer hub
    const hubDir = join(repo, "10-Projects", "cartographer");
    mkdirSync(hubDir, { recursive: true });
    writeFileSync(join(hubDir, "_cartographer-Hub.md"), "Capability oracle.\n");

    // Append to roster (unstaged change, as remediate.ts produces)
    const rosterPath = join(repo, "00-Director", "Project-Roster.md");
    writeFileSync(
      rosterPath,
      readFileSync(rosterPath, "utf8") + "- **cartographer** — Capability oracle. Hub: `10-Projects/cartographer/`.\n"
    );

    const res = runGuard(repo, baseRef);
    expect(res.code).toBe(0);
  });

  it("accepts two valid appended lines", () => {
    // alpha/bravo hubs already exist in base (created in beforeEach)
    const rosterPath = join(repo, "00-Director", "Project-Roster.md");
    let content = readFileSync(rosterPath, "utf8");
    content += "- **alpha** — Alpha hub. Hub: `10-Projects/alpha/`.\n";
    content += "- **bravo** — Bravo hub. Hub: `10-Projects/bravo/`.\n";
    writeFileSync(rosterPath, content);

    const res = runGuard(repo, baseRef);
    expect(res.code).toBe(0);
  });

  it("rejects no change (nothing added)", () => {
    const res = runGuard(repo, baseRef);
    expect(res.code).toBe(1);
    expect(res.stderr).toContain("No changes detected");
  });

  it("rejects hub edit (non-roster change)", () => {
    // Edit a hub file (unstaged change)
    const hubPath = join(repo, "10-Projects", "existing", "_existing-Hub.md");
    writeFileSync(hubPath, "Edited content.\n");

    const res = runGuard(repo, baseRef);
    expect(res.code).toBe(1);
    expect(res.stderr).toContain("Changed paths must be exactly");
  });

  it("rejects existing roster line changed", () => {
    const rosterPath = join(repo, "00-Director", "Project-Roster.md");
    writeFileSync(rosterPath, "- **existing** — MODIFIED. Hub: `10-Projects/existing/`.\n\n");

    const res = runGuard(repo, baseRef);
    expect(res.code).toBe(1);
    expect(res.stderr).toContain("not an unchanged prefix");
  });

  it("rejects line for project with no hub", () => {
    // "ghost" hub exists in base, so use "nohub" which has no hub
    const rosterPath = join(repo, "00-Director", "Project-Roster.md");
    writeFileSync(
      rosterPath,
      readFileSync(rosterPath, "utf8") + "- **nohub** — No hub exists. Hub: `10-Projects/nohub/`.\n"
    );

    const res = runGuard(repo, baseRef);
    expect(res.code).toBe(1);
    expect(res.stderr).toContain("Hub file does not exist");
  });

  it("rejects free-form line (not matching pattern)", () => {
    const rosterPath = join(repo, "00-Director", "Project-Roster.md");
    writeFileSync(rosterPath, readFileSync(rosterPath, "utf8") + "cartographer is great\n");

    const res = runGuard(repo, baseRef);
    expect(res.code).toBe(1);
    expect(res.stderr).toContain("Malformed roster line");
  });

  it("rejects the same line twice (duplicate)", () => {
    // dup hub already exists in base (created in beforeEach)
    const rosterPath = join(repo, "00-Director", "Project-Roster.md");
    let content = readFileSync(rosterPath, "utf8");
    content += "- **dup** — Dup. Hub: `10-Projects/dup/`.\n";
    content += "- **dup** — Dup. Hub: `10-Projects/dup/`.\n";
    writeFileSync(rosterPath, content);

    const res = runGuard(repo, baseRef);
    expect(res.code).toBe(1);
    expect(res.stderr).toContain("Duplicate entry");
  });

  it("rejects project already on roster under different case", () => {
    // "existing" already appears in base roster via path; try to add "Existing" (different case)
    // This tests case-insensitive duplicate detection
    const rosterPath = join(repo, "00-Director", "Project-Roster.md");
    writeFileSync(
      rosterPath,
      readFileSync(rosterPath, "utf8") + "- **Existing** — Case variant. Hub: `10-Projects/Existing/`.\n"
    );

    const res = runGuard(repo, baseRef);
    expect(res.code).toBe(1);
    expect(res.stderr).toContain("already appears in base roster");
  });

  it("rejects new untracked file", () => {
    writeFileSync(join(repo, "random.txt"), "untracked\n");

    const res = runGuard(repo, baseRef);
    expect(res.code).toBe(1);
    expect(res.stderr).toContain("Changed paths must be exactly");
  });

  it("rejects a commit on top of base", () => {
    // Create valid append first
    const hubDir = join(repo, "10-Projects", "extra");
    mkdirSync(hubDir, { recursive: true });
    writeFileSync(join(hubDir, "_extra-Hub.md"), "Extra.\n");

    const rosterPath = join(repo, "00-Director", "Project-Roster.md");
    writeFileSync(
      rosterPath,
      readFileSync(rosterPath, "utf8") + "- **extra** — Extra. Hub: `10-Projects/extra/`.\n"
    );

    spawnSync("git", ["add", rosterPath], { cwd: repo, stdio: "ignore" });
    spawnSync("git", ["commit", "-qm", "extra"], { cwd: repo, stdio: "ignore" });

    // Now commit something else on top
    writeFileSync(join(repo, "extra.txt"), "more\n");
    spawnSync("git", ["add", "extra.txt"], { cwd: repo, stdio: "ignore" });
    spawnSync("git", ["commit", "-qm", "more"], { cwd: repo, stdio: "ignore" });

    const res = runGuard(repo, baseRef);
    expect(res.code).toBe(1);
    expect(res.stderr).toContain("does not equal base-ref");
  });

  it("rejects staged change to another file", () => {
    const otherPath = join(repo, "10-Projects", "existing", "_existing-Hub.md");
    writeFileSync(otherPath, "changed\n");

    spawnSync("git", ["add", otherPath], { cwd: repo, stdio: "ignore" });

    const res = runGuard(repo, baseRef);
    expect(res.code).toBe(1);
    expect(res.stderr).toContain("Changed paths must be exactly");
  });

  it("usage error (no args) exits 2", () => {
    const result = spawnSync("bun", [GUARD], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("Exactly two arguments required");
  });

  it("usage error (one arg) exits 2", () => {
    const result = spawnSync("bun", [GUARD, repo], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    expect(result.status).toBe(2);
  });

  it("usage error (nonexistent hive dir) exits 2", () => {
    const result = spawnSync("bun", [GUARD, "/nonexistent", baseRef], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("does not exist");
  });
});
