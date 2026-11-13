#!/usr/bin/env bun
/**
 * Meta-Feedback Auto-Loop
 * File: .claude/scripts/auto-loop.ts
 * Scans factory/incidents/ and memory/bookmarks.json, synthesizing preventative
 * directives into REVIEW.md without ever touching factory/locked_evals/.
 */

import * as fs from "node:fs";
import * as path from "node:path";

const FACTORY_ROOT = process.env.FACTORY_ROOT || "/home/themachinist/factory_runtime";
const INCIDENTS_DIR = path.join(FACTORY_ROOT, "factory", "incidents");
const BOOKMARKS_PATH = path.join(FACTORY_ROOT, "memory", "bookmarks.json");
const REVIEW_PATH = path.join(FACTORY_ROOT, "REVIEW.md");

interface Bookmarks {
  factoryInitializedAt: string;
  completedTicketCount: number;
  lastAutoLoopAtTicketCount: number;
  lastIncidentProcessed: string | null;
  processedIncidents?: string[];
}

function loadBookmarks(): Bookmarks {
  if (!fs.existsSync(BOOKMARKS_PATH)) {
    return {
      factoryInitializedAt: new Date().toISOString(),
      completedTicketCount: 0,
      lastAutoLoopAtTicketCount: 0,
      lastIncidentProcessed: null,
      processedIncidents: [],
    };
  }
  const parsed = JSON.parse(fs.readFileSync(BOOKMARKS_PATH, "utf-8")) as Bookmarks;
  parsed.processedIncidents = parsed.processedIncidents || [];
  return parsed;
}

function deriveRuleFromIncident(fileName: string, content: string): string {
  const date = new Date().toISOString().slice(0, 10);
  if (/Filesystem inactivity timeout/i.test(content)) {
    return `- Rule ${date} (${fileName}): Subdivide long-running worker tickets so incremental file writes or commits occur well inside the 20-minute Watchdog inactivity window.`;
  }
  if (/service_layer_bypass|src\/ui.*repositories/i.test(content)) {
    return `- Rule ${date} (${fileName}): Block direct repository imports inside src/ui; route all persistence access through src/services.`;
  }
  return `- Rule ${date} (${fileName}): Inspect prior incident log before respawning stalled worker; verify bounded timeouts on external calls.`;
}

function main(): void {
  const bookmarks = loadBookmarks();
  const files = fs.existsSync(INCIDENTS_DIR)
    ? fs.readdirSync(INCIDENTS_DIR).filter((f) => f.endsWith(".log")).sort()
    : [];

  const unprocessed = files.filter((f) => !bookmarks.processedIncidents!.includes(f));
  if (unprocessed.length === 0) {
    console.log("[AUTO-LOOP] Zero unprocessed incidents found. REVIEW.md is up to date.");
    return;
  }

  let reviewMd = fs.readFileSync(REVIEW_PATH, "utf-8");
  const appended: string[] = [];

  for (const inc of unprocessed) {
    const body = fs.readFileSync(path.join(INCIDENTS_DIR, inc), "utf-8");
    const rule = deriveRuleFromIncident(inc, body);
    if (!reviewMd.includes(rule)) {
      reviewMd = reviewMd.trimEnd() + "\n" + rule + "\n";
      appended.push(rule);
    }
    bookmarks.processedIncidents!.push(inc);
    bookmarks.lastIncidentProcessed = inc;
  }

  fs.writeFileSync(REVIEW_PATH, reviewMd, "utf-8");
  fs.writeFileSync(BOOKMARKS_PATH, JSON.stringify(bookmarks, null, 2) + "\n", "utf-8");
  console.log(`[AUTO-LOOP] Processed ${unprocessed.length} incident(s); appended ${appended.length} rule(s) to REVIEW.md.`);
}

main();
