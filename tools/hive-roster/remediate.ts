#!/usr/bin/env bun
/**
 * TKT-002: SCRIBE Deterministic Roster Remediation
 * Appends a roster line to Hive's 00-Director/Project-Roster.md for every
 * 10-Projects hub missing from it — deterministically, append-only.
 *
 * Usage: bun tools/hive-roster/remediate.ts <hive-root>
 *
 * Exit codes:
 *   0 - success (including no-op)
 *   2 - usage / validation error (missing/extra arg, invalid root)
 *   1 - I/O or unexpected error
 */

import {
  existsSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { join, dirname } from "node:path";

const USAGE = "Usage: bun tools/hive-roster/remediate.ts <hive-root>";

function exitUsage(message: string): never {
  console.error(message);
  console.error(USAGE);
  process.exit(2);
}

function extractSummary(hubPath: string): string {
  if (!existsSync(hubPath)) return "See hub.";
  const content = readFileSync(hubPath, "utf8");
  const lines = content.split(/\r?\n/);

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#")) continue;
    if (line.startsWith("-") || line.startsWith("*")) continue;
    if (line.startsWith("|")) continue;
    if (line.startsWith("```")) continue;
    if (line.startsWith(">")) continue;
    if (line.startsWith("<!--")) continue;

    // Collapse whitespace, take up to first sentence end (. followed by space) or EOL
    let summary = line.replace(/\s+/g, " ");
    const dotIdx = summary.indexOf(". ");
    if (dotIdx !== -1) {
      summary = summary.slice(0, dotIdx + 1).trimEnd();
    }
    // Cap at 200 chars, cut at word boundary
    if (summary.length > 200) {
      summary = summary.slice(0, 197);
      const lastSpace = summary.lastIndexOf(" ");
      if (lastSpace > 0) summary = summary.slice(0, lastSpace);
      summary = summary.trimEnd() + "…";
    }
    if (!summary.endsWith(".") && !summary.endsWith("…")) {
      summary += ".";
    }
    return summary;
  }
  return "See hub.";
}

function findMissingProjects(
  hiveRoot: string,
  rosterText: string
): Array<{ name: string; hubPath: string }> {
  const projectsDir = join(hiveRoot, "10-Projects");
  if (!existsSync(projectsDir)) return [];

  const entries = readdirSync(projectsDir, { withFileTypes: true });
  const missing: Array<{ name: string; hubPath: string }> = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const name = entry.name;
    if (name.startsWith("_") || name.startsWith(".")) continue;

    const hubPath = join(projectsDir, name, `_${name}-Hub.md`);
    if (!existsSync(hubPath)) continue;

    const pathRef = `10-Projects/${name}/`;
    const pathMatch = rosterText.toLowerCase().includes(pathRef.toLowerCase());
    const nameMatch = new RegExp(`\\b${name}\\b`, "i").test(rosterText);

    if (pathMatch || nameMatch) {
      continue;
    }

    missing.push({ name, hubPath });
  }

  return missing.sort((a, b) => a.name.localeCompare(b.name));
}

function buildRosterLine(name: string, summary: string): string {
  return `- **${name}** — ${summary} Hub: \`10-Projects/${name}/\`.`;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 1) {
    exitUsage("Exactly one argument required: the Hive root path.");
  }

  const hiveRoot = args[0];
  if (!hiveRoot || typeof hiveRoot !== "string") {
    exitUsage("Hive root must be a non-empty string path.");
  }

  if (!existsSync(hiveRoot)) {
    exitUsage(`Hive root does not exist: ${hiveRoot}`);
  }

  const rosterPath = join(hiveRoot, "00-Director", "Project-Roster.md");
  if (!existsSync(rosterPath)) {
    exitUsage(`Project-Roster.md not found at: ${rosterPath}`);
  }

  let rosterText: string;
  try {
    rosterText = readFileSync(rosterPath, "utf8");
  } catch (err) {
    console.error(`Failed to read roster: ${(err as Error).message}`);
    process.exit(1);
  }

  const missing = findMissingProjects(hiveRoot, rosterText);
  if (missing.length === 0) {
    console.log("nothing to append");
    process.exit(0);
  }

  // Build new lines
  const newLines: string[] = [];
  for (const { name, hubPath } of missing) {
    const summary = extractSummary(hubPath);
    const line = buildRosterLine(name, summary);
    newLines.push(line);
    console.log(`appended: ${name}`);
  }

  // Ensure roster ends with a trailing newline, then append
  let newContent = rosterText;
  if (!newContent.endsWith("\n")) {
    newContent += "\n";
  }
  newContent += newLines.join("\n") + "\n";

  // Atomic write via temp file in same directory, then rename
  const dir = dirname(rosterPath);
  let tmpDir: string;
  let tmpFile: string;
  try {
    tmpDir = mkdtempSync(join(dir, ".remediate-"));
    tmpFile = join(tmpDir, "Project-Roster.md");
    writeFileSync(tmpFile, newContent, "utf8");
    renameSync(tmpFile, rosterPath);
    rmSync(tmpDir, { recursive: true, force: true });
  } catch (err) {
    console.error(`Failed to write roster: ${(err as Error).message}`);
    // Best-effort cleanup
    try {
      if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
    process.exit(1);
  }

  process.exit(0);
}

main().catch((err) => {
  console.error(`Unexpected error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
