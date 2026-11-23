#!/usr/bin/env bun
/**
 * Thin Factory Runtime <-> Hermes Fleet Dispatcher
 * File: scripts/hermes-bridge.ts
 *
 * Bridges specs/tickets/<TKT_ID> to the dedicated Hermes Kanban board
 * (`factory-runtime`) and Hermes specialist profiles (`conductor`, `builder`,
 * `reviewer`), while enforcing all immutable factory_runtime gates:
 *   preflight-ticket -> worktrees/<TKT_ID> -> hermes:builder ->
 *   review-loop (hermes:reviewer + locked_evals + run_evals) ->
 *   ship-ticket.sh -> coverage refresh.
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

  // Ensure worktree branch is fast-forwarded / rebased onto main if it has zero commits yet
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
  const rd = fs.readFileSync(rdPath, "utf-8");
  const ev = fs.readFileSync(evalPath, "utf-8");

  return [
    `You are executing Factory Runtime ticket ${ticketId} inside isolated git worktree: ${wtDir} (branch feat/${ticketId}).`,
    "",
    "HARD FACTORY RULES:",
    "1. Read and follow CLAUDE.md and the RD/Eval below strictly.",
    "2. Modify ONLY files listed in the RD's `in_scope` / Allowed Paths.",
    "3. NEVER touch specs/tickets/*, factory/locked_evals/*, CLAUDE.md, REVIEW.md, or .claude/scripts/*.",
    `4. Before finishing, run both tests and the ticket eval script from ${wtDir}:`,
    `   - bun test`,
    `   - bash ${FACTORY_ROOT}/specs/tickets/${ticketId}/run_evals.sh`,
    `   - bash ${FACTORY_ROOT}/factory/locked_evals/00_smoke_oracle.sh`,
    `5. Stage and commit ONLY your in_scope files on branch feat/${ticketId} with a conventional commit message.`,
    "6. Report the commit hash, files created/modified, and exact test/eval exit codes.",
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
    const m = createRes.stdout.match(/\b([a-f0-9-]{6,}|T-\d+|\d+)\b/i);
    taskId = m ? m[1] : "";
  }
  console.log(`[BRIDGE] Hermes Kanban card ready on board '${BOARD_SLUG}': taskId=${taskId || "(see kanban ls)"}`);
  return { taskId, wtDir, prompt };
}

function updateBoardStatusDone(ticketId: string): void {
  const boardPath = path.join(FACTORY_ROOT, "specs", "tickets", "board.md");
  if (!fs.existsSync(boardPath)) return;
  const lines = fs.readFileSync(boardPath, "utf-8").split("\n");
  const updated = lines.map((line) => {
    if (line.trim().startsWith(`| ${ticketId} |`)) {
      return line.replace(/\|\s*(ready|building|review|todo|routed)\s*\|/i, "| done |");
    }
    return line;
  });
  fs.writeFileSync(boardPath, updated.join("\n"), "utf-8");
}

function runPipeline(ticketId: string, doShip: boolean): void {
  const { taskId, wtDir, prompt } = enqueueTicket(ticketId);

  // Step 1: Dispatch Hermes builder strictly inside the isolated worktree
  console.log(`\n[BRIDGE] [1/4] Dispatching Hermes 'builder' inside ${wtDir}...`);
  const buildRes = run(
    "builder",
    ["chat", "--oneshot", "-Q", "--yolo", "--in", wtDir, "--query-file", "-"],
    { cwd: wtDir, input: prompt, timeout: 600_000 }
  );
  console.log(buildRes.stdout.trim());
  if (buildRes.stderr?.trim()) {
    console.error(buildRes.stderr.trim());
  }
  if (buildRes.status !== 0) {
    if (taskId) {
      run("hermes", ["kanban", "--board", BOARD_SLUG, "comment", taskId, `builder exited with status ${buildRes.status}`]);
      run("hermes", ["kanban", "--board", BOARD_SLUG, "block", taskId]);
    }
    throw new Error(`Hermes builder failed with status ${buildRes.status}`);
  }

  // Step 2: Run immutable evals + locked oracle + Hermes reviewer convergence loop
  console.log(`\n[BRIDGE] [2/4] Running review-loop.ts with Hermes 'reviewer' + immutable oracles...`);
  if (taskId) {
    run("hermes", ["kanban", "--board", BOARD_SLUG, "comment", taskId, "Builder finished. Entering review-loop with hermes:reviewer + locked_evals."]);
  }
  const revRes = run(
    "bun",
    [".claude/scripts/review-loop.ts", ticketId, "--auto-remediate"],
    {
      env: { HERMES_REVIEWER: "1", HERMES_BUILDER: "1" },
      timeout: 600_000,
    }
  );
  console.log(revRes.stdout.trim());
  if (revRes.stderr?.trim()) {
    console.error(revRes.stderr.trim());
  }
  if (revRes.status !== 0) {
    if (taskId) {
      run("hermes", ["kanban", "--board", BOARD_SLUG, "comment", taskId, "review-loop did not converge; escalated."]);
      run("hermes", ["kanban", "--board", BOARD_SLUG, "block", taskId]);
    }
    throw new Error(`review-loop did not converge for ${ticketId} (exit=${revRes.status})`);
  }

  // Step 3: Optional Conductor verification & Ship
  if (!doShip) {
    console.log(`\n[BRIDGE] CONVERGED for ${ticketId}. Re-run with --ship or run bun scripts/hermes-bridge.ts ship ${ticketId}.`);
    return;
  }
  shipTicket(ticketId, taskId);
}

function shipTicket(ticketId: string, taskId = ""): void {
  assertValidTicketId(ticketId);

  // Require no modified tracked files on main before shipping (untracked proof artifacts from review-loop are expected)
  const mainDirty = run("git", ["status", "--porcelain", "--untracked-files=no"]).stdout.trim();
  if (mainDirty) {
    throw new Error(`Refusing to ship ${ticketId}: main has modified tracked files:\n${mainDirty}`);
  }

  console.log(`\n[BRIDGE] [3/4] Shipping ${ticketId} via scripts/ship-ticket.sh...`);
  const shipRes = run("bash", ["scripts/ship-ticket.sh", ticketId]);
  console.log(shipRes.stdout.trim());
  if (shipRes.stderr?.trim()) console.error(shipRes.stderr.trim());
  if (shipRes.status !== 0) {
    throw new Error(`ship-ticket.sh failed for ${ticketId}`);
  }

  updateBoardStatusDone(ticketId);
  run("git", [
    "add",
    "specs/tickets/board.md",
    `factory/04_proof/${ticketId}/proof.json`,
    `factory/05_review/${ticketId}_scorecard.json`,
    `factory/06_ship/${ticketId}_shipped.md`,
    `specs/tickets/${ticketId}/state.json`,
    `specs/tickets/${ticketId}/state.md`,
    "memory/ledger.md",
  ]);
  const staged = run("git", ["diff", "--cached", "--name-only"]).stdout.trim();
  if (staged) {
    run("git", ["commit", "-m", `docs(ship): record ${ticketId} proof, scorecard, receipt & board done`]);
  }

  // Step 4: Refresh coverage ledger & mark Hermes Kanban card complete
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
      `SHIPPED to main at ${headSha}. Proof: factory/04_proof/${ticketId}/proof.json. Ship receipt: factory/06_ship/${ticketId}_shipped.md.`,
    ]);
    run("hermes", [
      "kanban",
      "--board",
      BOARD_SLUG,
      "complete",
      taskId,
      "--summary",
      `SHIPPED ${ticketId} to main at ${headSha} with CONVERGED proof (factory/04_proof/${ticketId}/proof.json, factory/06_ship/${ticketId}_shipped.md).`,
    ]);
  }
  console.log(`\n[BRIDGE] DONE: ${ticketId} autonomously built, reviewed, and shipped by Hermes fleet (${headSha}).`);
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
    console.log("  bun scripts/hermes-bridge.ts run <TKT_ID> [--ship]");
    console.log("  bun scripts/hermes-bridge.ts ship <TKT_ID> [taskId]");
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
    runPipeline(arg1, rest.includes("--ship"));
    return;
  }
  if (cmd === "ship") {
    shipTicket(arg1, rest[0] || "");
    return;
  }
  console.error(`Unknown command '${cmd}'`);
  process.exit(2);
}

main();
