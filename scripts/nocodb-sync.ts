#!/usr/bin/env bun
/**
 * Bidirectional sync between factory_runtime and Factory Runtime NocoDB (http://127.0.0.1:8091).
 *
 * Commands:
 *   bun scripts/nocodb-sync.ts push <TKT_ID> [--status Queued|Active|"Waiting on me"|Done]
 *   bun scripts/nocodb-sync.ts sync-all
 *   bun scripts/nocodb-sync.ts pull          # list Queued jobs dropped into NocoDB by Preston/Partner
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { assertFactoryRoot } from "./lib/factory-root.ts";

const FACTORY_ROOT = assertFactoryRoot();
const NOCODB_URL = process.env.NOCODB_URL || "http://127.0.0.1:8091";
const TABLE_ID = process.env.NOCODB_JOBS_TABLE_ID || "milzskrkp0tomu2";
const SHOWROOM_URL = process.env.SHOWROOM_URL || "http://127.0.0.1:8795";
const CREDS_PATH = process.env.NOCODB_CREDS_FILE || "/home/themachinist/apps/bot-teams-nocodb/admin-credentials.txt";

function loadApiToken(): string {
  if (process.env.NOCODB_API_TOKEN) return process.env.NOCODB_API_TOKEN;
  if (!fs.existsSync(CREDS_PATH)) {
    throw new Error(`Missing NocoDB credentials file at ${CREDS_PATH}`);
  }
  const text = fs.readFileSync(CREDS_PATH, "utf-8");
  const m = text.match(/^API_TOKEN=(.+)$/m);
  if (!m) throw new Error(`API_TOKEN= not found in ${CREDS_PATH}`);
  return m[1].trim();
}

async function nocoFetch(apiPath: string, init: RequestInit = {}): Promise<any> {
  const token = loadApiToken();
  const headers = new Headers(init.headers || {});
  headers.set("xc-token", token);
  if (!(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(`${NOCODB_URL}${apiPath}`, { ...init, headers });
  const raw = await res.text();
  if (!res.ok) {
    throw new Error(`NocoDB ${init.method || "GET"} ${apiPath} failed (${res.status}): ${raw.slice(0, 300)}`);
  }
  return raw ? JSON.parse(raw) : null;
}

async function uploadAttachment(filePath: string): Promise<any[]> {
  const buf = fs.readFileSync(filePath);
  const name = path.basename(filePath);
  const mime = name.endsWith(".png")
    ? "image/png"
    : name.endsWith(".jpg") || name.endsWith(".jpeg")
      ? "image/jpeg"
      : name.endsWith(".webp")
        ? "image/webp"
        : "application/octet-stream";
  const form = new FormData();
  form.append("file", new Blob([buf], { type: mime }), name);
  const uploaded = await nocoFetch("/api/v2/storage/upload", { method: "POST", body: form });
  return Array.isArray(uploaded) ? uploaded : [uploaded];
}

function mapTrack(raw: string): string {
  const t = raw.toLowerCase();
  if (t.includes("spatial") || t.includes("3d") || t.includes("blender") || t.includes("ue")) return "3D / Spatial";
  if (t.includes("cad")) return "CAD";
  if (t.includes("media") || t.includes("video")) return "Media / Video";
  if (t.includes("ops") || t.includes("infra")) return "Ops";
  return "Software";
}

function mapRisk(raw: string): string {
  const r = raw.toLowerCase();
  if (r === "high") return "High";
  if (r === "low") return "Low";
  return "Medium";
}

function mapBoardStatusToNoco(boardStatus: string): string {
  const s = boardStatus.toLowerCase();
  if (s === "done" || s === "shipped") return "Done";
  if (s === "awaiting_approval" || s === "review") return "Waiting on me";
  if (s === "building" || s === "in_progress" || s === "active") return "Active";
  return "Queued";
}

function parseRd(ticketId: string) {
  const rdPath = path.join(FACTORY_ROOT, "specs", "tickets", ticketId, "rd.md");
  if (!fs.existsSync(rdPath)) return null;
  const text = fs.readFileSync(rdPath, "utf-8");
  const titleLine = text.match(/^#\s+(.+)$/m)?.[1]?.trim() || ticketId;
  const objective = text.match(/^objective:\s*(.+)$/m)?.[1]?.trim() || "";
  const track = text.match(/^track:\s*(.+)$/m)?.[1]?.trim() || "software";
  const risk = text.match(/^risk_tier:\s*(low|medium|high)/m)?.[1]?.trim() || "medium";
  const inScopeMatch = text.match(/^in_scope:\s*\n((?:\s+-\s+.+\n?)+)/m);
  const inScope = inScopeMatch
    ? inScopeMatch[1]
        .split("\n")
        .map((l) => l.replace(/^\s*-\s*/, "").trim())
        .filter(Boolean)
    : [];
  const showMeMatch = text.match(/##\s*(?:\d+\.\s*)?Show-Me Proof Plan[\s\S]*?(?=\n##\s|$)/i);
  const showMePlan = showMeMatch
    ? showMeMatch[0]
        .replace(/^##.*$/m, "")
        .trim()
        .slice(0, 800)
    : "";
  return { titleLine, objective, track, risk, inScope, showMePlan };
}

function parseBoardRow(ticketId: string): { status: string; feature: string; track: string; risk: string } | null {
  const boardPath = path.join(FACTORY_ROOT, "specs", "tickets", "board.md");
  if (!fs.existsSync(boardPath)) return null;
  const lines = fs.readFileSync(boardPath, "utf-8").split("\n");
  for (const ln of lines) {
    if (!ln.trim().startsWith(`| ${ticketId} |`)) continue;
    const cols = ln
      .split("|")
      .map((c) => c.trim())
      .filter(Boolean);
    if (cols.length >= 5) {
      return { track: cols[1], risk: cols[2], feature: cols[3], status: cols[4] };
    }
  }
  return null;
}

function formatJobTitle(ticketId: string, raw: string): string {
  let clean = raw
    .replace(/^#+\s*/, "")
    .replace(/^Requirements\s+Document\s*(?:\(RD\))?\s*[—–:-]*\s*/i, "")
    .replace(/^RD\s*[—–:-]+\s*/i, "")
    .replace(new RegExp(`^${ticketId}\\s*[—–:·|-]*\\s*`, "i"), "")
    .replace(/^TKT-\d+\s*[—–:·|-]*\s*/i, "")
    .trim();
  if (!clean) clean = ticketId;
  return clean.length > 52 ? `${clean.slice(0, 49).trimEnd()}...` : clean;
}

function findShowmeImage(ticketId: string): string | null {
  const demoDir = path.join(FACTORY_ROOT, "factory", "04_proof", ticketId, "demo");
  if (!fs.existsSync(demoDir)) return null;
  for (const name of ["showme.png", "after.png", "screenshot.png", "render.png", "preview.png"]) {
    const p = path.join(demoDir, name);
    if (fs.existsSync(p) && fs.statSync(p).size > 0) return p;
  }
  return null;
}

function findShippedCommit(ticketId: string): string {
  const res = spawnSync("git", ["log", "--grep", ticketId, "--format=%h", "-n", "1"], {
    cwd: FACTORY_ROOT,
    encoding: "utf-8",
  });
  return (res.stdout || "").trim();
}

async function pushTicket(ticketId: string, statusOverride?: string): Promise<void> {
  const rd = parseRd(ticketId);
  const board = parseBoardRow(ticketId);
  const proofPath = path.join(FACTORY_ROOT, "factory", "04_proof", ticketId, "proof.json");
  const manifestPath = path.join(FACTORY_ROOT, "factory", "04_proof", ticketId, "DEMO_MANIFEST.md");
  const scorecardPath = path.join(FACTORY_ROOT, "factory", "05_review", `${ticketId}_scorecard.json`);

  const proof = fs.existsSync(proofPath) ? JSON.parse(fs.readFileSync(proofPath, "utf-8")) : null;
  const scorecard = fs.existsSync(scorecardPath) ? JSON.parse(fs.readFileSync(scorecardPath, "utf-8")) : null;
  const manifest = fs.existsSync(manifestPath) ? fs.readFileSync(manifestPath, "utf-8").trim() : "";

  const status = statusOverride || (board ? mapBoardStatusToNoco(board.status) : "Active");
  const jobTitle = formatJobTitle(ticketId, rd?.titleLine || board?.feature || ticketId);
  const commit = proof?.headCommit ? String(proof.headCommit).slice(0, 10) : findShippedCommit(ticketId);
  const today = new Date().toISOString().slice(0, 10);

  const stateParts: string[] = [];
  if (status === "Done") stateParts.push(`Shipped to main (${commit || "verified"}).`);
  else if (status === "Waiting on me") stateParts.push(`Converged & paused for operator OK — review visual proof here or at ${SHOWROOM_URL}.`);
  else if (status === "Active") stateParts.push("Hermes builder + reviewer actively executing in isolated worktree.");
  else stateParts.push("Queued for factory execution.");

  if (scorecard?.confidenceScore) stateParts.push(`Review scorecard: ${scorecard.status} (${scorecard.confidenceScore}, ${scorecard.roundsUsed} round(s)).`);
  if (proof?.liveDemoPassed) stateParts.push("Live Show-Me Demo verified fresh from scratch.");
  if (manifest) {
    const firstLine = manifest.split("\n").find((l) => l.trim() && !l.startsWith("#"))?.trim();
    if (firstLine) stateParts.push(firstLine);
  }

  const record: Record<string, any> = {
    "Ticket ID": ticketId,
    Job: jobTitle,
    Bot: "Hermes (builder + reviewer)",
    Owner: "Preston",
    Status: status,
    Track: mapTrack(rd?.track || board?.track || "software"),
    Risk: mapRisk(rd?.risk || board?.risk || "medium"),
    Goal: rd?.objective || board?.feature || jobTitle,
    "Current state": stateParts.join(" "),
    Rules: "REVIEW.md + locked oracle + live_demo.sh",
    Files: rd?.inScope?.length ? rd.inScope.join("\n") : `specs/tickets/${ticketId}/`,
    "Done when": "run_evals.sh + locked oracle + live_demo.sh + Hermes reviewer CONVERGED + operator OK",
    "Show-Me Plan": rd?.showMePlan || "Visual proof card (real screenshot/render if visual, Before->After card if CLI/rules).",
    "Showroom URL": SHOWROOM_URL,
    Commit: commit || "",
    "Last touched": today,
    "Chat size": "Small",
  };

  const imgPath = findShowmeImage(ticketId);
  if (imgPath) {
    const uploaded = await uploadAttachment(imgPath);
    record["Proof"] = uploaded;
  }

  // Upsert by Ticket ID
  const existing = await nocoFetch(`/api/v2/tables/${TABLE_ID}/records?where=(Ticket ID,eq,${encodeURIComponent(ticketId)})&limit=5`);
  const rows = existing?.list || [];
  if (rows.length > 0) {
    const id = rows[0].Id;
    await nocoFetch(`/api/v2/tables/${TABLE_ID}/records`, {
      method: "PATCH",
      body: JSON.stringify([{ Id: id, ...record }]),
    });
    console.log(`[NOCODB] Updated ${ticketId} (Id=${id}, Status=${status}${imgPath ? `, Proof=${path.basename(imgPath)}` : ""})`);
  } else {
    const created = await nocoFetch(`/api/v2/tables/${TABLE_ID}/records`, {
      method: "POST",
      body: JSON.stringify([record]),
    });
    const newId = Array.isArray(created) ? created[0]?.Id : created?.Id;
    console.log(`[NOCODB] Created ${ticketId} (Id=${newId}, Status=${status}${imgPath ? `, Proof=${path.basename(imgPath)}` : ""})`);
  }
}

async function syncAll(): Promise<void> {
  const boardPath = path.join(FACTORY_ROOT, "specs", "tickets", "board.md");
  const lines = fs.readFileSync(boardPath, "utf-8").split("\n");
  const ids: string[] = [];
  for (const ln of lines) {
    const m = ln.match(/^\|\s*(TKT-\d+)\s*\|/);
    if (m) ids.push(m[1]);
  }
  for (const id of ids) {
    await pushTicket(id);
  }
  console.log(`[NOCODB] Synced ${ids.length} board ticket(s) to Factory Runtime / Tickets (${NOCODB_URL}).`);
}

async function pullQueued(): Promise<void> {
  const res = await nocoFetch(`/api/v2/tables/${TABLE_ID}/records?where=(Status,eq,Queued)&limit=50`);
  const rows = res?.list || [];
  if (rows.length === 0) {
    console.log("[NOCODB] No 'Queued' tickets in Factory Runtime / Tickets right now.");
    return;
  }
  console.log(`[NOCODB] Found ${rows.length} Queued job(s):`);
  for (const r of rows) {
    console.log(`  - [Id=${r.Id}] ${r["Ticket ID"] || "(new)"} | ${r.Job} | Track=${r.Track || "?"} | Risk=${r.Risk || "?"} | Owner=${r.Owner || "?"}`);
    if (r.Goal) console.log(`      Goal: ${String(r.Goal).slice(0, 160)}`);
    if (r["Show-Me Plan"]) console.log(`      Show-Me: ${String(r["Show-Me Plan"]).slice(0, 160)}`);
  }
}

async function main() {
  const [, , cmd, arg1, ...rest] = process.argv;
  if (cmd === "push" && arg1) {
    const sIdx = rest.indexOf("--status");
    const statusOverride = sIdx !== -1 ? rest[sIdx + 1] : undefined;
    await pushTicket(arg1, statusOverride);
    return;
  }
  if (cmd === "sync-all") {
    await syncAll();
    return;
  }
  if (cmd === "pull") {
    await pullQueued();
    return;
  }
  console.log("Usage:");
  console.log('  bun scripts/nocodb-sync.ts push <TKT_ID> [--status Queued|Active|"Waiting on me"|Done]');
  console.log("  bun scripts/nocodb-sync.ts sync-all");
  console.log("  bun scripts/nocodb-sync.ts pull");
}

main().catch((err) => {
  console.error(`[NOCODB ERROR] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
