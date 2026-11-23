#!/usr/bin/env bun
/**
 * TKT-002: SCRIBE Deterministic Roster Remediation
 * Appends missing 10-Projects hub lines to 00-Director/Project-Roster.md
 * Usage: bun tools/hive-roster/remediate.ts <hive-root>
 */

import { readFileSync, writeFileSync, renameSync, existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const USAGE = "Usage: bun tools/hive-roster/remediate.ts <hive-root>";

interface ProjectInfo {
  name: string;
  hubPath: string;
}

function exitUsage(message: string): never {
  console.error(message);
  console.error(USAGE);
  process.exit(2);
}

function isValidHiveRoot(root: string): boolean {
  return existsSync(join(root, "00-Director", "Project-Roster.md"));
}

function findProjectsWithHubs(root: string): ProjectInfo[] {
  const projectsDir = join(root, "10-Projects");
  if (!existsSync(projectsDir)) return [];

  const entries = readdirSync(projectsDir);
  const projects: ProjectInfo[] = [];

  for (const entry of entries) {
    // Skip names starting with _ or .
    if (entry.startsWith("_") || entry.startsWith(".")) continue;

    const projectPath = join(projectsDir, entry);
    try {
      if (!statSync(projectPath).isDirectory()) continue;
    } catch {
      continue;
    }

    const hubFile = `_${entry}-Hub.md`;
    const hubPath = join(projectPath, hubFile);
    if (existsSync(hubPath)) {
      projects.push({ name: entry, hubPath });
    }
  }

  return projects.sort((a, b) => a.name.localeCompare(b.name));
}

function isAlreadyOnRoster(rosterText: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Match **name** or **name<anything until closing **> — roster uses (qualifier), / TGIL, etc.
  const re = new RegExp(`\\*\\*${escaped}[^*]*\\*\\*`, "i");
  return re.test(rosterText) || rosterText.toLowerCase().includes(`10-projects/${name.toLowerCase()}/`);
}

function extractSummary(hubPath: string): string {
  const content = readFileSync(hubPath, "utf-8");
  const lines = content.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();

    // Skip blank lines
    if (!trimmed) continue;

    // Skip headings (#)
    if (trimmed.startsWith("#")) continue;

    // Skip list items (-, *, +)
    if (/^[-*+]\s/.test(trimmed)) continue;

    // Skip table rows (|)
    if (trimmed.startsWith("|")) continue;

    // Skip code fences (```)
    if (trimmed.startsWith("```")) continue;

    // Skip blockquotes (>)
    if (trimmed.startsWith(">")) continue;

    // Skip HTML comments (<!--)
    if (trimmed.startsWith("<!--")) continue;

    // This is a candidate line - extract first sentence
    let summary = trimmed;

    // Find first sentence end (. followed by space, or end of line)
    const sentenceMatch = summary.match(/^[^.]*\.(\s|$)/);
    if (sentenceMatch) {
      summary = summary.substring(0, sentenceMatch.index! + sentenceMatch[0].length - (sentenceMatch[1] ? 0 : 1));
    }

    // Collapse whitespace
    summary = summary.replace(/\s+/g, " ").trim();

    // Cap at 200 characters, cut at word boundary
    if (summary.length > 200) {
      summary = summary.substring(0, 197);
      // Cut at last space to get word boundary
      const lastSpace = summary.lastIndexOf(" ");
      if (lastSpace > 0) {
        summary = summary.substring(0, lastSpace);
      }
      summary = summary.trimEnd() + "…";
    }

    // Ensure it ends with . or …
    if (!summary.endsWith(".") && !summary.endsWith("…")) {
      summary += ".";
    }

    return summary;
  }

  return "See hub.";
}

function buildRosterLine(name: string, summary: string): string {
  return `- **${name}** — ${summary} Hub: \`10-Projects/${name}/\`.`;
}

function remediate(hiveRoot: string): number {
  const rosterPath = join(hiveRoot, "00-Director", "Project-Roster.md");

  if (!existsSync(rosterPath)) {
    exitUsage(`Project-Roster.md not found at ${rosterPath}`);
  }

  const rosterContent = readFileSync(rosterPath, "utf-8");
  const projects = findProjectsWithHubs(hiveRoot);

  const toAppend: string[] = [];

  for (const project of projects) {
    if (isAlreadyOnRoster(rosterContent, project.name)) continue;

    const summary = extractSummary(project.hubPath);
    const line = buildRosterLine(project.name, summary);
    toAppend.push(line);
  }

  if (toAppend.length === 0) {
    console.log("nothing to append");
    return 0;
  }

  // Append lines after existing content
  // The roster currently ends with a blank line; preserve it
  let newContent = rosterContent;
  if (!newContent.endsWith("\n")) {
    newContent += "\n";
  }

  for (const line of toAppend) {
    newContent += line + "\n";
    console.log(`appended: ${line.split("**")[1].split("**")[0]}`);
  }

  // Write to temp file in 00-Director/, then rename
  const directorDir = join(hiveRoot, "00-Director");
  const tmpFile = join(directorDir, `.roster-${Date.now()}-${Math.random().toString(36).slice(2)}.tmp`);

  try {
    writeFileSync(tmpFile, newContent, "utf-8");
    renameSync(tmpFile, rosterPath);
  } catch (err) {
    // Clean up temp file on error
    try {
      if (existsSync(tmpFile)) {
        require("node:fs").unlinkSync(tmpFile);
      }
    } catch {}
    throw err;
  }

  return 0;
}

function main() {
  const args = process.argv.slice(2);

  if (args.length !== 1) {
    exitUsage("Exactly one argument required: the Hive root path");
  }

  const hiveRoot = resolve(args[0]);

  if (!existsSync(hiveRoot)) {
    exitUsage(`Hive root does not exist: ${hiveRoot}`);
  }

  if (!isValidHiveRoot(hiveRoot)) {
    exitUsage(`Not a valid Hive root (missing 00-Director/Project-Roster.md): ${hiveRoot}`);
  }

  try {
    const exitCode = remediate(hiveRoot);
    process.exit(exitCode);
  } catch (err) {
    console.error(`Error: ${(err as Error).message}`);
    process.exit(1);
  }
}

main();
