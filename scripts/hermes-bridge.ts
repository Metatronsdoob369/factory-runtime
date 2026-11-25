#!/usr/bin/env bun
/**
 * Thin Factory Runtime <-> Hermes Fleet Dispatcher
 * File: scripts/hermes-bridge.ts
 *
 * Bridges specs/tickets/<TKT_ID> to the dedicated Hermes Kanban board
 * (`factory-runtime`) and Hermes specialist profiles (`conductor`, `builder`,
 * `reviewer`), enforcing ALL immutable factory_runtime gates:
 *   1. preflight-ticket.ts (fail-closed spec + run_evals.sh check)
 *   2. Isolated worktree worktrees/<TKT_ID> on feat/<TKT_ID>
 *   3. hermes:builder implements code + invents a unique Live Show-Me Demonstration
 *      (factory/04_proof/<TKT_ID>/live_demo.sh + DEMO_MANIFEST.md -> demo/*)
 *   4. review-loop.ts re-executes live_demo.sh from scratch + runs run_evals.sh +
 *      00_smoke_oracle.sh + hermes:reviewer anti-theater & spec-grounded audit
 *   5. Stage 06 Risk-Tier Approval Gate:
 *      - medium/high risk tickets ALWAYS pause at AWAITING_HUMAN_APPROVAL and print
 *        the Live Inspection Packet for the operator. Never auto-merged.
 *      - Operator merges explicitly via `bun scripts/hermes-bridge.ts approve <TKT_ID>`.
 */

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { assertFactoryRoot } from "./lib/factory-root.ts";

const FACTORY_ROOT = assertFactoryRoot();
const BOARD_SLUG = process.env.HERMES_FACTORY_BOARD || "factory-runtime";

function run(
  cmd: string,
  args: string[],
  opts: { cwd?: string; input?: string; env?: Record<string, string | undefined>; timeout?: number } = {}
) {
  return spawnSync(cmd, args, {
    cwd: opts.cwd || FACTORY_ROOT,
    input: opts.input,
    env: { ...process.env, ...(opts.env || {}) },
    encoding: "utf-8",
    timeout: opts.timeout ?? 600_000,
    maxBuffer: 32 * 1024 * 1024,
  });
}

function assertValidTicketId(ticketId: string): void {
  if (!/^[A-Za-z0-9._-]+$/.test(ticketId)) {
    throw new Error(`Invalid TICKET_ID '${ticketId}'.`);
  }
}

function readRiskTier(ticketId: string): "low" | "medium" | "high" {
  const rdPath = path.join(FACTORY_ROOT, "specs", "tickets", ticketId, "rd.md");
  if (!fs.existsSync(rdPath)) return "high";
  const text = fs.readFileSync(rdPath, "utf-8");
  const m = text.match(/^risk_tier:\s*(low|medium|high)\s*$/m);
  return (m?.[1] as "low" | "medium" | "high") || "medium";
}

function ensureWorktree(ticketId: string): string {
  const wtDir = path.join(FACTORY_ROOT, "worktrees", ticketId);
  const branch = `feat/${ticketId}`;
  run("git", ["worktree", "prune"]);

  if (!fs.existsSync(wtDir)) {
    const hasBranch = run("git", ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]).status === 0;
    const args = hasBranch
      ? ["worktree", "add", wtDir, branch]
      : ["worktree", "add", "-b", branch, wtDir, "main"];
    const res = run("git", args);
    if (res.status !== 0) {
      throw new Error(`Failed to provision worktree ${wtDir}: ${res.stderr}`);
    }
    console.log(`[BRIDGE] Provisioned worktree ${wtDir} on ${branch}`);
    return wtDir;
  }

  const ahead = run("git", ["rev-list", "--count", `main..HEAD`], { cwd: wtDir }).stdout.trim();
  const dirty = run("git", ["status", "--porcelain"], { cwd: wtDir }).stdout.trim();
  if (ahead === "0" && !dirty) {
    const ff = run("git", ["merge", "--ff-only", "main"], { cwd: wtDir });
    if (ff.status === 0) {
      console.log(`[BRIDGE] Synced clean worktree ${wtDir} to current main.`);
    }
  }
  return wtDir;
}

function buildWorkerPrompt(ticketId: string, wtDir: string): string {
  const rdPath = path.join(FACTORY_ROOT, "specs", "tickets", ticketId, "rd.md");
  const evalPath = path.join(FACTORY_ROOT, "specs", "tickets", ticketId, "eval.md");
  const proofDir = path.join(FACTORY_ROOT, "factory", "04_proof", ticketId);
  const rd = fs.readFileSync(rdPath, "utf-8");
  const ev = fs.readFileSync(evalPath, "utf-8");

  return [
    `You are executing Factory Runtime ticket ${ticketId} inside isolated git worktree: ${wtDir} (branch feat/${ticketId}).`,
    "",
    "HARD FACTORY RULES:",
    "1. Read and follow CLAUDE.md and the RD/Eval below strictly.",
    "2. Inside the git worktree, modify ONLY files listed in the RD's `in_scope` / Allowed Paths.",
    "3. NEVER touch specs/tickets/*, factory/locked_evals/*, CLAUDE.md, REVIEW.md, or .claude/scripts/*.",
    "",
    "4. MANDATORY LIVE SHOW-ME DEMONSTRATION (DO NOT SKIP — UNIT TESTS ALONE ARE REJECTED):",
    "   Follow the `## Show-Me Proof Plan` section in RD.md (or, if none is specified, pick the",
    "   simplest clear live proof for this task type: Before->After card for CLI/backend,",
    "   live browser screenshot for UI, live render/proof sheet for 3D/CAD).",
    "   The goal is a clean, obvious 'here it is working live' visual card — NOT a raw log wall:",
    `   a) Write an executable script at: ${proofDir}/live_demo.sh (chmod +x).`,
    "      - The harness will WIPE $DEMO_OUT_DIR and re-run live_demo.sh itself from scratch.",
    "      - It MUST execute your real built deliverable live (NOT run unit tests, NOT echo 'OK')",
    "        and write >= 1 human-inspectable artifact into \"$DEMO_OUT_DIR\".",
    "        VISUAL-FIRST RULE: if the deliverable has ANY visual surface (UI/web app, 3D/Blender/CAD,",
    "        chart, media/video), you MUST capture a REAL visual image into \"$DEMO_OUT_DIR\" (e.g.,",
    "        screenshot.png, render.png, preview.png, or before.png + after.png) — Showroom frames it",
    "        automatically. For CLI/backend/enforceable-rules tickets with no visual surface, write",
    "        real before.txt + after.txt (+ optional showme.json) so Showroom renders a crisp Before->After card.",
    `   b) Write ${proofDir}/DEMO_MANIFEST.md explaining:`,
    "      - What unique live demonstration you invented and why it proves real live behavior",
    "      - What exact inputs and commands it runs",
    "      - Exactly which artifact(s) inside demo/ the human should look at",
    `   c) NOTE: ${proofDir}/ lives outside the git worktree (do NOT commit it into feat/${ticketId}).`,
    "",
    `5. Before finishing, run all verification checks from ${wtDir}:`,
    `   - bun test`,
    `   - bash ${FACTORY_ROOT}/specs/tickets/${ticketId}/run_evals.sh`,
    `   - bash ${FACTORY_ROOT}/factory/locked_evals/00_smoke_oracle.sh`,
    `   - DEMO_OUT_DIR=${proofDir}/demo bash ${proofDir}/live_demo.sh`,
    `6. Stage and commit ONLY your in_scope files on branch feat/${ticketId} with a conventional commit message.`,
    "7. Report the commit hash, files changed, test/eval results, and what your Live Show-Me Demonstration proves.",
    "",
    "=== RD.MD ===",
    rd,
    "",
    "=== EVAL.MD ===",
    ev,
  ].join("\n");
}

function enqueueTicket(ticketId: string): { taskId: string; wtDir: string; prompt: string } {
  assertValidTicketId(ticketId);

  console.log(`[BRIDGE] Running fail-closed preflight for ${ticketId}...`);
  const pre = run("bun", ["scripts/preflight-ticket.ts", ticketId]);
  if (pre.status !== 0) {
    throw new Error(`Preflight failed for ${ticketId}:\n${pre.stdout}\n${pre.stderr}`);
  }
  console.log(pre.stdout.trim());

  const wtDir = ensureWorktree(ticketId);
  fs.mkdirSync(path.join(FACTORY_ROOT, "factory", "04_proof", ticketId), { recursive: true });
  const prompt = buildWorkerPrompt(ticketId, wtDir);

  const createRes = run(
    "hermes",
    [
      "kanban",
      "--board",
      BOARD_SLUG,
      "create",
      `${ticketId}: Factory Runtime Ticket`,
      "--assignee",
      "builder",
      "--workspace",
      `dir:${wtDir}`,
      "--idempotency-key",
      `factory:${ticketId}`,
      "--max-runtime",
      "20m",
      "--created-by",
      "conductor",
      "--initial-status",
      "running",
      "--body-file",
      "-",
      "--json",
    ],
    { input: prompt }
  );

  if (createRes.status !== 0) {
    throw new Error(`Hermes kanban create failed:\n${createRes.stdout}\n${createRes.stderr}`);
  }

  let taskId = "";
  try {
    const parsed = JSON.parse(createRes.stdout.trim());
    taskId = String(parsed.id || parsed.task_id || parsed.task?.id || "");
  } catch {
    const m = createRes.stdout.match(/\b(t_[a-f0-9]+|[a-f0-9-]{6,})\b/i);
    taskId = m ? m[1] : "";
  }
  console.log(`[BRIDGE] Hermes Kanban card ready on board '${BOARD_SLUG}': taskId=${taskId || "(see kanban ls)"}`);
  return { taskId, wtDir, prompt };
}

function printInspectionPacket(ticketId: string): void {
  const proofDir = path.join(FACTORY_ROOT, "factory", "04_proof", ticketId);
  const proofPath = path.join(proofDir, "proof.json");
  const manifestPath = path.join(proofDir, "DEMO_MANIFEST.md");
  const demoLogPath = path.join(proofDir, "live_demo.log");
  const wtDir = path.join(FACTORY_ROOT, "worktrees", ticketId);
  const riskTier = readRiskTier(ticketId);

  console.log("\n======================================================================");
  console.log(`   OPERATOR LIVE INSPECTION PACKET — ${ticketId} (risk_tier: ${riskTier})`);
  console.log("======================================================================");

  if (fs.existsSync(proofPath)) {
    const proof = JSON.parse(fs.readFileSync(proofPath, "utf-8"));
    console.log(`Status        : reviewLoop=${proof.reviewLoop} | lockedOracle=${proof.lockedOraclePassed} | ticketEvals=${proof.ticketEvalsPassed} | liveDemo=${proof.liveDemoPassed}`);
    console.log(`Branch / HEAD : ${proof.branch} @ ${proof.headCommit}`);
    console.log(`Demo Artifacts: ${(proof.liveDemoArtifacts || []).map((a: string) => `factory/04_proof/${ticketId}/${a}`).join(", ") || "(none)"}`);
  }

  if (fs.existsSync(wtDir)) {
    const diffStat = run("git", ["diff", "--stat", "main...HEAD"], { cwd: wtDir }).stdout.trim();
    console.log("\n--- DIFF STAT (main...HEAD) ---");
    console.log(diffStat || "(no diff vs main)");
  }

  if (fs.existsSync(manifestPath)) {
    console.log("\n--- WORKER LIVE DEMO MANIFEST ---");
    console.log(fs.readFileSync(manifestPath, "utf-8").trim());
  }

  if (fs.existsSync(demoLogPath)) {
    console.log("\n--- HARNESS-REPRODUCED LIVE DEMO OUTPUT (tail 40 lines) ---");
    const lines = fs.readFileSync(demoLogPath, "utf-8").split("\n").slice(-40);
    console.log(lines.join("\n").trim());
  }

  console.log("\n--- OPERATOR ACTIONS ---");
  console.log(`  Re-run demo yourself : DEMO_OUT_DIR=${proofDir}/demo bash ${proofDir}/live_demo.sh`);
  console.log(`  Inspect full diff    : git -C ${wtDir} diff main...HEAD`);
  console.log(`  APPROVE & MERGE      : bun scripts/hermes-bridge.ts approve ${ticketId}`);
  console.log(`  REJECT & RECYCLE     : ./recycle_ticket.sh ${ticketId} --force-quarantine`);
  console.log("======================================================================\n");
}

function updateBoardStatusDone(ticketId: string): void {
  const boardPath = path.join(FACTORY_ROOT, "specs", "tickets", "board.md");
  if (!fs.existsSync(boardPath)) return;
  const lines = fs.readFileSync(boardPath, "utf-8").split("\n");
  const updated = lines.map((line) => {
    if (line.trim().startsWith(`| ${ticketId} |`)) {
      return line.replace(/\|\s*(ready|building|review|todo|routed|awaiting_approval)\s*\|/i, "| done |");
    }
    return line;
  });
  fs.writeFileSync(boardPath, updated.join("\n"), "utf-8");
}

function runPipeline(ticketId: string, allowAutoShipLowRisk: boolean, resumeReview = false): void {
  const riskTier = readRiskTier(ticketId);
  const { taskId, wtDir, prompt } = enqueueTicket(ticketId);

  if (!resumeReview) {
    run("bun", ["scripts/nocodb-sync.ts", "push", ticketId, "--status", "Active"]);
    console.log(`\n[BRIDGE] [1/4] Dispatching Hermes 'builder' inside ${wtDir} (risk_tier=${riskTier})...`);
    const buildRes = run(
      "builder",
      ["chat", "--oneshot", "-Q", "--yolo", "--in", wtDir, "--query-file", "-"],
      { cwd: wtDir, input: prompt, timeout: 600_000 }
    );
    console.log(buildRes.stdout.trim());
    if (buildRes.stderr?.trim()) console.error(buildRes.stderr.trim());
    if (buildRes.status !== 0) {
      const dirty = run("git", ["status", "--porcelain"], { cwd: wtDir }).stdout.trim();
      if (dirty) {
        console.warn(`[BRIDGE] Builder exited with status ${buildRes.status}, but worktree has changes — snapshotting WIP commit and handing off to review-loop (--auto-remediate)...`);
        run("git", ["add", "-A"], { cwd: wtDir });
        run("git", ["commit", "-m", `wip(${ticketId}): checkpoint after builder exit ${buildRes.status}`], { cwd: wtDir });
      } else {
        if (taskId) {
          run("hermes", ["kanban", "--board", BOARD_SLUG, "comment", taskId, `builder exited with status ${buildRes.status} with no worktree changes`]);
          run("hermes", ["kanban", "--board", BOARD_SLUG, "block", taskId]);
        }
        throw new Error(`Hermes builder failed with status ${buildRes.status}`);
      }
    }
  } else {
    const dirty = run("git", ["status", "--porcelain"], { cwd: wtDir }).stdout.trim();
    if (dirty) {
      console.log(`[BRIDGE] --resume-review: snapshotting uncommitted worktree files on feat/${ticketId} before review-loop...`);
      run("git", ["add", "-A"], { cwd: wtDir });
      run("git", ["commit", "-m", `wip(${ticketId}): checkpoint for resumed review-loop`], { cwd: wtDir });
    }
    if (taskId) {
      run("hermes", ["kanban", "--board", BOARD_SLUG, "start", taskId]);
    }
  }

  console.log(`\n[BRIDGE] [2/4] Running review-loop.ts (re-executing live_demo.sh + immutable oracles + Hermes 'reviewer')...`);
  if (taskId) {
    run("hermes", ["kanban", "--board", BOARD_SLUG, "comment", taskId, "Builder finished. Re-executing live_demo.sh and entering review-loop with hermes:reviewer."]);
  }
  const revRes = run(
    "bun",
    [".claude/scripts/review-loop.ts", ticketId, "--auto-remediate"],
    {
      env: { HERMES_REVIEWER: "1", HERMES_BUILDER: "1" },
      timeout: 1_500_000,
    }
  );
  console.log(revRes.stdout.trim());
  if (revRes.stderr?.trim()) console.error(revRes.stderr.trim());
  if (revRes.status !== 0) {
    if (taskId) {
      run("hermes", ["kanban", "--board", BOARD_SLUG, "comment", taskId, "review-loop did not converge; escalated."]);
      run("hermes", ["kanban", "--board", BOARD_SLUG, "block", taskId]);
    }
    throw new Error(`review-loop did not converge for ${ticketId} (exit=${revRes.status})`);
  }

  // Always publish visual Show-Me card to Showroom (127.0.0.1:8795) + Telegram DM
  const pubStatus = riskTier !== "low" || !allowAutoShipLowRisk ? "awaiting_approval" : "shipped";
  const pubRes = run("bun", [
    "scripts/publish-showme.ts",
    ticketId,
    "--status",
    pubStatus,
    ...(taskId ? ["--task", taskId] : []),
  ]);
  if (pubRes.stdout?.trim()) console.log(pubRes.stdout.trim());
  if (pubRes.stderr?.trim()) console.warn(pubRes.stderr.trim());

  // Always show the human the concrete live demonstration packet
  printInspectionPacket(ticketId);

  // Stage 06 Risk-Based Approval Gateway: NEVER auto-merge medium or high risk tickets
  if (riskTier !== "low" || !allowAutoShipLowRisk) {
    if (taskId) {
      run("hermes", [
        "kanban",
        "--board",
        BOARD_SLUG,
        "comment",
        taskId,
        `CONVERGED with reproduced live_demo.sh. Paused at AWAITING_HUMAN_APPROVAL (risk_tier=${riskTier}). Operator must inspect factory/04_proof/${ticketId}/DEMO_MANIFEST.md and run 'bun scripts/hermes-bridge.ts approve ${ticketId} ${taskId}'.`,
      ]);
      run("hermes", ["kanban", "--board", BOARD_SLUG, "request-review", taskId]);
    }
    console.log(`[BRIDGE] PAUSED AT AWAITING_HUMAN_APPROVAL (risk_tier=${riskTier}).`);
    console.log(`[BRIDGE] Worktree preserved at ${wtDir}. Inspect the Live Demo above, then run:`);
    console.log(`         bun scripts/hermes-bridge.ts approve ${ticketId} ${taskId}`);
    return;
  }

  shipTicket(ticketId, taskId);
}

function shipTicket(ticketId: string, taskId = ""): void {
  assertValidTicketId(ticketId);

  const proofPath = path.join(FACTORY_ROOT, "factory", "04_proof", ticketId, "proof.json");
  if (!fs.existsSync(proofPath)) {
    throw new Error(`Cannot approve/ship ${ticketId}: missing ${proofPath}`);
  }
  const proof = JSON.parse(fs.readFileSync(proofPath, "utf-8"));
  if (proof.liveDemoPassed !== true) {
    throw new Error(`Refusing to ship ${ticketId}: liveDemoPassed is ${proof.liveDemoPassed} (Live Show-Me Demonstration required).`);
  }

  const mainDirty = run("git", ["status", "--porcelain", "--untracked-files=no"]).stdout.trim();
  if (mainDirty) {
    throw new Error(`Refusing to ship ${ticketId}: main has modified tracked files:\n${mainDirty}`);
  }

  console.log(`\n[BRIDGE] [3/4] Operator approved — shipping ${ticketId} via scripts/ship-ticket.sh...`);
  const shipRes = run("bash", ["scripts/ship-ticket.sh", ticketId]);
  console.log(shipRes.stdout.trim());
  if (shipRes.stderr?.trim()) console.error(shipRes.stderr.trim());
  if (shipRes.status !== 0) {
    throw new Error(`ship-ticket.sh failed for ${ticketId}`);
  }

  updateBoardStatusDone(ticketId);
  const toStage = [
    "specs/tickets/board.md",
    `factory/04_proof/${ticketId}/proof.json`,
    `factory/04_proof/${ticketId}/DEMO_MANIFEST.md`,
    `factory/04_proof/${ticketId}/live_demo.sh`,
    `factory/05_review/${ticketId}_scorecard.json`,
    `factory/06_ship/${ticketId}_shipped.md`,
    `specs/tickets/${ticketId}/state.json`,
    `specs/tickets/${ticketId}/state.md`,
    "memory/ledger.md",
  ].filter((rel) => fs.existsSync(path.join(FACTORY_ROOT, rel)));
  run("git", ["add", ...toStage]);
  const staged = run("git", ["diff", "--cached", "--name-only"]).stdout.trim();
  if (staged) {
    run("git", ["commit", "-m", `docs(ship): record ${ticketId} live demo, proof, scorecard, receipt & board done`]);
  }

  console.log(`\n[BRIDGE] [4/4] Refreshing coverage report & completing Hermes Kanban card...`);
  const covRes = run("bun", ["scripts/coverage.ts", "report"]);
  console.log(covRes.stdout.trim());

  const headSha = run("git", ["rev-parse", "--short", "HEAD"]).stdout.trim();
  if (taskId) {
    run("hermes", [
      "kanban",
      "--board",
      BOARD_SLUG,
      "comment",
      taskId,
      `OPERATOR APPROVED & SHIPPED to main at ${headSha}. Live demo: factory/04_proof/${ticketId}/DEMO_MANIFEST.md. Receipt: factory/06_ship/${ticketId}_shipped.md.`,
    ]);
    run("hermes", [
      "kanban",
      "--board",
      BOARD_SLUG,
      "complete",
      taskId,
      "--summary",
      `OPERATOR APPROVED & SHIPPED ${ticketId} to main at ${headSha} with reproduced live_demo.sh + CONVERGED proof.`,
    ]);
  }
  console.log(`\n[BRIDGE] DONE: ${ticketId} verified, operator-approved, and shipped (${headSha}).`);
}

function showStatus(): void {
  console.log("=== HERMES KANBAN (factory-runtime) ===");
  console.log(run("hermes", ["kanban", "--board", BOARD_SLUG, "ls"]).stdout.trim());
  console.log("\n=== FACTORY BOARD ===");
  console.log(fs.readFileSync(path.join(FACTORY_ROOT, "specs", "tickets", "board.md"), "utf-8").trim());
  console.log("\n=== WATCHDOG ===");
  console.log(run("systemctl", ["--user", "is-active", "factory-watchdog.service"]).stdout.trim());
}

function main(): void {
  const [, , cmd, arg1, ...rest] = process.argv;
  if (!cmd || cmd === "--help" || cmd === "-h") {
    console.log("Usage:");
    console.log("  bun scripts/hermes-bridge.ts enqueue <TKT_ID>");
    console.log("  bun scripts/hermes-bridge.ts run <TKT_ID> [--ship] [--resume-review]  # medium/high ALWAYS pause for human approval");
    console.log("  bun scripts/hermes-bridge.ts inspect <TKT_ID>          # print Live Show-Me Demo packet + diff");
    console.log("  bun scripts/hermes-bridge.ts approve <TKT_ID> [taskId] # operator sign-off -> merge to main");
    console.log("  bun scripts/hermes-bridge.ts status");
    process.exit(0);
  }

  if (cmd === "status") {
    showStatus();
    return;
  }
  if (!arg1) {
    console.error(`Missing <TKT_ID> for '${cmd}'`);
    process.exit(2);
  }
  if (cmd === "enqueue") {
    enqueueTicket(arg1);
    return;
  }
  if (cmd === "run") {
    runPipeline(arg1, rest.includes("--ship"), rest.includes("--resume-review"));
    return;
  }
  if (cmd === "inspect") {
    printInspectionPacket(arg1);
    return;
  }
  if (cmd === "approve" || cmd === "ship") {
    shipTicket(arg1, rest[0] || "");
    return;
  }
  console.error(`Unknown command '${cmd}'`);
  process.exit(2);
}

main();
