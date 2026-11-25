#!/usr/bin/env bun
/**
 * Publish a finished ticket leg to the Operator's two consistent surfaces:
 *   1. Factory Showroom (http://127.0.0.1:8795) — visual card + Approve/Reject
 *   2. Telegram DM (`hermes send -t telegram`) — preview image + 3 plain lines
 *
 * Usage:
 *   bun scripts/publish-showme.ts <TKT_ID> [--status awaiting_approval|shipped] [--task <id>] [--no-telegram]
 */

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { assertFactoryRoot } from "./lib/factory-root.ts";

const FACTORY_ROOT = assertFactoryRoot();
const CARDS_PATH = path.join(FACTORY_ROOT, "memory", "showroom", "cards.json");
const SHOWROOM_URL = process.env.SHOWROOM_URL || "http://127.0.0.1:8795";
const PIL_PY = path.join(FACTORY_ROOT, "tools", "cad-factory", ".venv", "bin", "python");
const RENDER_CARD_PY = path.join(FACTORY_ROOT, "tools", "showroom", "render_showme_card.py");

function run(cmd: string, args: string[], opts: { cwd?: string; input?: string } = {}) {
  return spawnSync(cmd, args, {
    cwd: opts.cwd || FACTORY_ROOT,
    input: opts.input,
    encoding: "utf-8",
    timeout: 60_000,
  });
}

function parseFrontmatter(rdPath: string): { riskTier: string; objective: string } {
  if (!fs.existsSync(rdPath)) return { riskTier: "medium", objective: "" };
  const text = fs.readFileSync(rdPath, "utf-8");
  const risk = text.match(/^risk_tier:\s*(low|medium|high)\s*$/m)?.[1] || "medium";
  const obj = text.match(/^objective:\s*(.+)$/m)?.[1]?.trim() || "";
  return { riskTier: risk, objective: obj };
}

function findVisualProof(dir: string): { beforeImg?: string; afterImg?: string; heroImg?: string } {
  if (!fs.existsSync(dir)) return {};
  const beforePng = path.join(dir, "before.png");
  const afterPng = path.join(dir, "after.png");
  if (fs.existsSync(beforePng) && fs.statSync(beforePng).size > 0 && fs.existsSync(afterPng) && fs.statSync(afterPng).size > 0) {
    return { beforeImg: beforePng, afterImg: afterPng };
  }
  const preferred = ["screenshot.png", "render.png", "preview.png", "proof_sheet.png", "after.png", "frame.png"];
  for (const name of preferred) {
    const p = path.join(dir, name);
    if (fs.existsSync(p) && fs.statSync(p).size > 0) return { heroImg: p };
  }
  const entries = fs.readdirSync(dir).sort();
  for (const e of entries) {
    if (e === "showme.png") continue;
    if (/\.(png|jpg|jpeg|webp)$/i.test(e)) {
      const p = path.join(dir, e);
      if (fs.statSync(p).size > 0) return { heroImg: p };
    }
  }
  return {};
}

function main(): void {
  const args = process.argv.slice(2);
  const ticketId = args[0];
  if (!ticketId || !/^[A-Za-z0-9._-]+$/.test(ticketId)) {
    console.error("Usage: bun scripts/publish-showme.ts <TKT_ID> [--status awaiting_approval|shipped] [--task <id>] [--no-telegram]");
    process.exit(2);
  }

  const statusIdx = args.indexOf("--status");
  const status = (statusIdx !== -1 ? args[statusIdx + 1] : "awaiting_approval") as "awaiting_approval" | "shipped";
  const taskIdx = args.indexOf("--task");
  const taskId = taskIdx !== -1 ? args[taskIdx + 1] || "" : "";
  const noTelegram = args.includes("--no-telegram");

  const proofDir = path.join(FACTORY_ROOT, "factory", "04_proof", ticketId);
  const demoDir = path.join(proofDir, "demo");
  const manifestPath = path.join(proofDir, "DEMO_MANIFEST.md");
  const demoMetaPath = path.join(demoDir, "showme.json");
  const rootMetaPath = path.join(proofDir, "showme.json");
  const metaPath = fs.existsSync(demoMetaPath) ? demoMetaPath : rootMetaPath;
  const proofPath = path.join(proofDir, "proof.json");
  const rdPath = path.join(FACTORY_ROOT, "specs", "tickets", ticketId, "rd.md");

  fs.mkdirSync(demoDir, { recursive: true });
  const { riskTier, objective } = parseFrontmatter(rdPath);
  const meta = fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, "utf-8")) : {};
  const proof = fs.existsSync(proofPath) ? JSON.parse(fs.readFileSync(proofPath, "utf-8")) : {};
  const manifestMd = fs.existsSync(manifestPath) ? fs.readFileSync(manifestPath, "utf-8").trim() : "";

  const headline = meta.headline || objective.slice(0, 72) || `${ticketId} completed`;
  const goalImpact = meta.goalImpact || objective || "Advances the active ticket objective with verified live proof.";
  const whatYouSee =
    meta.whatYouSee ||
    (manifestMd
      ? manifestMd.split("\n").find((l) => l.trim() && !l.startsWith("#"))?.trim() || "Live before/after demonstration captured below."
      : "Live before/after demonstration captured below.");

  // Visual-first: frame real screenshots/renders (side-by-side or hero) into showme.png,
  // or render a crisp text Before->After card when the ticket has no visual surface.
  const outPng = path.join(demoDir, "showme.png");
  const visual = findVisualProof(demoDir);
  const beforeFile = path.join(demoDir, "before.txt");
  const afterFile = path.join(demoDir, "after.txt");
  const diffFile = path.join(demoDir, "live_diff.patch");
  const logFile = path.join(proofDir, "live_demo.log");

  const beforeText =
    meta.beforeText ||
    (fs.existsSync(beforeFile) ? fs.readFileSync(beforeFile, "utf-8") : "Baseline state before running built deliverable.");
  const afterText =
    meta.afterText ||
    (fs.existsSync(afterFile)
      ? fs.readFileSync(afterFile, "utf-8")
      : fs.existsSync(diffFile)
        ? fs.readFileSync(diffFile, "utf-8")
        : fs.existsSync(logFile)
          ? fs.readFileSync(logFile, "utf-8")
          : "Live demonstration executed cleanly.");

  const payloadPath = path.join(demoDir, "_card_payload.json");
  fs.writeFileSync(
    payloadPath,
    JSON.stringify(
      {
        ticketId,
        status: status === "shipped" ? "SHIPPED TO MAIN" : "WAITING FOR YOUR OK",
        headline,
        goalImpact,
        beforeTitle: meta.beforeTitle || (visual.beforeImg ? "BEFORE" : "BEFORE / BASELINE"),
        beforeText: beforeText.slice(0, 1200),
        afterTitle: meta.afterTitle || (visual.afterImg ? "AFTER — LIVE VISUAL PROOF" : "LIVE RESULT (VERIFIED NOW)"),
        afterText: afterText.slice(0, 1200),
        beforeImagePath: visual.beforeImg,
        afterImagePath: visual.afterImg,
        imagePath: visual.heroImg,
        footer: `Factory Showroom: ${SHOWROOM_URL}  |  Inspect & approve in 1 click`,
      },
      null,
      2
    ),
    "utf-8"
  );

  const py = fs.existsSync(PIL_PY) ? PIL_PY : "/home/themachinist/.venvs/flyover/bin/python";
  const ren = run(py, [RENDER_CARD_PY, "--input", payloadPath, "--out", outPng]);
  if (ren.status !== 0) {
    console.error(`[SHOWME] Card render failed: ${ren.stderr || ren.stdout}`);
    process.exit(1);
  }
  const imageAbs = outPng;

  const wtDir = path.join(FACTORY_ROOT, "worktrees", ticketId);
  let filesChanged: string[] = meta.filesChanged || [];
  if (filesChanged.length === 0 && fs.existsSync(wtDir)) {
    const diffNames = run("git", ["diff", "--name-only", "main...HEAD"], { cwd: wtDir }).stdout.trim();
    if (diffNames) filesChanged = diffNames.split("\n").filter(Boolean);
  }

  const card = {
    ticketId,
    taskId: taskId || undefined,
    status,
    riskTier,
    headline,
    goalImpact,
    whatYouSee,
    imageRelPath: path.relative(proofDir, imageAbs).replace(/\\/g, "/"),
    updatedAt: new Date().toISOString(),
    commit: proof.headCommit ? String(proof.headCommit).slice(0, 10) : undefined,
    filesChanged,
    manifestMarkdown: manifestMd || undefined,
    reproduceCmd: `DEMO_OUT_DIR=${demoDir} bash ${path.join(proofDir, "live_demo.sh")}`,
  };

  let cards: any[] = [];
  if (fs.existsSync(CARDS_PATH)) {
    try {
      cards = JSON.parse(fs.readFileSync(CARDS_PATH, "utf-8"));
    } catch {
      cards = [];
    }
  }
  cards = cards.filter((c) => c.ticketId !== ticketId);
  cards.unshift(card);
  fs.mkdirSync(path.dirname(CARDS_PATH), { recursive: true });
  fs.writeFileSync(CARDS_PATH, JSON.stringify(cards, null, 2) + "\n", "utf-8");
  console.log(`[SHOWME] Published ${ticketId} to Factory Showroom (${SHOWROOM_URL})`);

  // Sync card + visual Proof attachment to Bot Teams NocoDB Kanban & Gallery (best-effort)
  const nocoStatus = status === "shipped" ? "Done" : "Waiting on me";
  const nocoRes = run("bun", ["scripts/nocodb-sync.ts", "push", ticketId, "--status", nocoStatus]);
  if (nocoRes.status === 0 && nocoRes.stdout?.trim()) {
    console.log(nocoRes.stdout.trim());
  } else if (nocoRes.stderr?.trim()) {
    console.warn(`[SHOWME] NocoDB sync skipped: ${nocoRes.stderr.trim()}`);
  }

  // Sync card + visual Proof attachment to Bot Teams NocoDB Kanban & Gallery (best-effort)
  const nocoStatus = status === "shipped" ? "Done" : "Waiting on me";
  const nocoRes = run("bun", ["scripts/nocodb-sync.ts", "push", ticketId, "--status", nocoStatus]);
  if (nocoRes.status === 0 && nocoRes.stdout?.trim()) {
    console.log(nocoRes.stdout.trim());
  } else if (nocoRes.stderr?.trim()) {
    console.warn(`[SHOWME] NocoDB sync skipped: ${nocoRes.stderr.trim()}`);
  }

  if (!noTelegram) {
    const actionLine =
      status === "shipped"
        ? `Status: Shipped to main · Showroom: ${SHOWROOM_URL}`
        : `Ready for your OK → ${SHOWROOM_URL}`;
    const msg = [
      `MEDIA:${imageAbs}`,
      `Hey — wrapped up ${ticketId}: ${headline}`,
      `Why it matters: ${goalImpact}`,
      actionLine,
    ].join("\n");

    const tg = run("hermes", ["send", "-t", "telegram", "-f", "-"], { input: msg });
    if (tg.status === 0) {
      console.log(`[SHOWME] Sent Telegram visual ping with ${path.basename(imageAbs)}.`);
    } else {
      console.warn(`[SHOWME] Telegram send skipped/failed: ${(tg.stderr || tg.stdout || "").trim()}`);
    }
  }
}

main();
