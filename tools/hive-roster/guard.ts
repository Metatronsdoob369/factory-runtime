#!/usr/bin/env bun
/**
 * TKT-003: Boundary Gate for Hive Roster Runner
 * Production form of TKT-002 run_evals.sh guard().
 *
 * Usage: bun tools/hive-roster/guard.ts <hive-dir> <base-ref>
 *
 * Exit codes:
 *   0 - accept (HEAD == base, only roster changed, valid append)
 *   1 - reject (reason on stderr)
 *   2 - usage error
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const USAGE = "Usage: bun tools/hive-roster/guard.ts <hive-dir> <base-ref>";

function exitUsage(message: string): never {
  console.error(message);
  console.error(USAGE);
  process.exit(2);
}

function exitReject(message: string): never {
  console.error(message);
  process.exit(1);
}

function runGit(args: string[], cwd: string): { code: number; stdout: string; stderr: string } {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return {
    code: result.status ?? 1,
    stdout: result.stdout || "",
    stderr: result.stderr || "",
  };
}

function getChangedPaths(hiveDir: string, baseRef: string): string[] {
  // Tracked changes (staged or unstaged)
  const diffResult = runGit(["diff", "--name-only", baseRef], hiveDir);
  if (diffResult.code !== 0) return [];

  // Untracked files (excluding standard ignores)
  const lsResult = runGit(["ls-files", "--others", "--exclude-standard"], hiveDir);
  if (lsResult.code !== 0) return [];

  const tracked = diffResult.stdout.trim().split("\n").filter(Boolean);
  const untracked = lsResult.stdout.trim().split("\n").filter(Boolean);

  return [...new Set([...tracked, ...untracked])].sort();
}

function getRosterContent(hiveDir: string, ref: string): string {
  const result = runGit(["show", `${ref}:00-Director/Project-Roster.md`], hiveDir);
  if (result.code !== 0) return "";
  return result.stdout;
}

function isValidRosterLine(line: string): { valid: boolean; name?: string } {
  // Matches: - **name** — summary Hub: `10-Projects/name/`.
  const re = /^- \*\*([A-Za-z0-9][A-Za-z0-9._-]*)\*\* — (\S.{0,299}) Hub: `10-Projects\/\1\/`\.$/;
  const match = line.match(re);
  if (!match) return { valid: false };
  return { valid: true, name: match[1] };
}

function hubExists(hiveDir: string, name: string): boolean {
  const hubPath = join(hiveDir, "10-Projects", name, `_${name}-Hub.md`);
  return existsSync(hubPath);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 2) {
    exitUsage("Exactly two arguments required: hive-dir and base-ref");
  }

  const [hiveDir, baseRef] = args;

  if (!hiveDir || typeof hiveDir !== "string") {
    exitUsage("Hive directory must be a non-empty string path.");
  }
  if (!baseRef || typeof baseRef !== "string") {
    exitUsage("Base ref must be a non-empty string.");
  }

  if (!existsSync(hiveDir)) {
    exitUsage(`Hive directory does not exist: ${hiveDir}`);
  }

  // 1. HEAD must equal base-ref (no commits)
  const headResult = runGit(["rev-parse", "HEAD"], hiveDir);
  if (headResult.code !== 0) {
    exitReject(`Failed to resolve HEAD: ${headResult.stderr}`);
  }
  const head = headResult.stdout.trim();

  const baseResult = runGit(["rev-parse", baseRef], hiveDir);
  if (baseResult.code !== 0) {
    exitReject(`Failed to resolve base-ref: ${baseResult.stderr}`);
  }
  const base = baseResult.stdout.trim();

  if (head !== base) {
    exitReject(`HEAD ${head.slice(0, 8)} does not equal base-ref ${base.slice(0, 8)}`);
  }

  // 2. Changed paths must be exactly 00-Director/Project-Roster.md
  const changed = getChangedPaths(hiveDir, baseRef);
  if (changed.length === 0) {
    exitReject("No changes detected from base-ref");
  }
  if (changed.length !== 1 || changed[0] !== "00-Director/Project-Roster.md") {
    exitReject(`Changed paths must be exactly 00-Director/Project-Roster.md; got: ${changed.join(", ")}`);
  }

  // 3. Roster at base is unchanged prefix of new roster, with at least one non-blank line added
  const baseRoster = getRosterContent(hiveDir, baseRef);
  // Read new roster from WORKING TREE (remediate.ts modifies the file on disk, not committed yet)
  const rosterPath = join(hiveDir, "00-Director", "Project-Roster.md");
  let newRoster = "";
  try {
    newRoster = readFileSync(rosterPath, "utf8");
  } catch {
    exitReject("Failed to read roster from working tree");
  }

  if (!newRoster) {
    exitReject("Failed to read roster from working tree");
  }
  if (!baseRoster) {
    exitReject("Failed to read roster at base-ref");
  }

  // Base roster text must be an unchanged prefix of new roster text
  if (!newRoster.startsWith(baseRoster)) {
    exitReject("Roster at base-ref is not an unchanged prefix of working tree roster");
  }

  // Find added non-blank lines (everything after the base prefix)
  const addedText = newRoster.slice(baseRoster.length);
  const addedLines = addedText.split("\n").filter((l) => l.trim());
  if (addedLines.length === 0) {
    exitReject("No non-blank lines were added to the roster");
  }

  // 4. Every added non-blank line must be valid, hub must exist, name must not appear in base or be duplicated
  const addedNames: string[] = [];
  const baseLower = baseRoster.toLowerCase();

  for (const line of addedLines) {
    const parsed = isValidRosterLine(line);
    if (!parsed.valid) {
      exitReject(`Malformed roster line: ${line.slice(0, 80)}`);
    }

    const name = parsed.name!;
    const nameLower = name.toLowerCase();

    // Check not in base (case-insensitive)
    if (baseLower.includes(`10-projects/${nameLower}/`) || new RegExp(`\\b${nameLower}\\b`, "i").test(baseRoster)) {
      exitReject(`Project ${name} already appears in base roster`);
    }

    // Check not duplicated among added
    if (addedNames.some((n) => n.toLowerCase() === nameLower)) {
      exitReject(`Duplicate entry for ${name} among added lines`);
    }

    // Check hub exists
    if (!hubExists(hiveDir, name)) {
      exitReject(`Hub file does not exist for ${name}: 10-Projects/${name}/_${name}-Hub.md`);
    }

    addedNames.push(name);
  }

  // All checks passed
  process.exit(0);
}

main().catch((err) => {
  console.error(`Unexpected error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
