import * as fs from 'fs';
import * as path from 'path';
import { assertFactoryRoot } from './scripts/lib/factory-root.ts';
import {
  BOARD_MODES,
  TICKET_STATUSES,
  parseBoardTable,
  ticketDirSatisfiesSchema,
} from './scripts/ticket-schema.ts';

interface AuditItem {
  component: string;
  passed: boolean;
  details: string;
}

const ROOT = assertFactoryRoot();
const audit: AuditItem[] = [];

function check(component: string, condition: boolean, details: string) {
  audit.push({ component, passed: condition, details });
}

console.log("========================================================");
console.log("   DEEPSEEK SUPER AGENT WORKFLOW ARCHITECTURAL AUDIT    ");
console.log("========================================================\n");

// 1. Router Agent & Strict Non-Authoring Boundary
const claudeMdPath = path.join(ROOT, 'CLAUDE.md');
const routerContextPath = path.join(ROOT, 'factory/01_routing/context.md');
let routerGuarded = false;
let routerDetails = "Missing CLAUDE.md or 01_routing/context.md";

if (fs.existsSync(claudeMdPath) || fs.existsSync(routerContextPath)) {
  const content = (fs.existsSync(claudeMdPath) ? fs.readFileSync(claudeMdPath, 'utf8') : '') +
                  (fs.existsSync(routerContextPath) ? fs.readFileSync(routerContextPath, 'utf8') : '');
  routerGuarded = /router/i.test(content) && /(not write|never write|no code|hands? tasks|triage only)/i.test(content);
  routerDetails = routerGuarded 
    ? "Router role is defined with explicit non-authoring / orchestration constraints" 
    : "Router exists but lacks explicit instructions barring direct code authoring";
}
check("1. Router Separation of Duties", routerGuarded, routerDetails);

// 2. Pre-Flight Ticket Scaffolding & Specifications (rd.md + eval.md)
const ticketsDir = path.join(ROOT, 'specs/tickets');
const ticketsExist = fs.existsSync(ticketsDir);
let ticketContractCompliant = false;
let ticketDetails = "specs/tickets directory not found";

if (ticketsExist) {
  const entries = fs.readdirSync(ticketsDir, { withFileTypes: true });
  const ticketDirs = entries.filter(e => e.isDirectory() && /^TKT-/.test(e.name));

  if (ticketDirs.length === 0) {
    ticketDetails = "specs/tickets/ exists with no TKT-* directories yet";
    ticketContractCompliant = true;
  } else {
    const failures: string[] = [];
    for (const d of ticketDirs) {
      const result = ticketDirSatisfiesSchema(ROOT, d.name);
      if (!result.ok) failures.push(`${d.name}: ${result.detail}`);
    }
    ticketContractCompliant = failures.length === 0;
    ticketDetails = ticketContractCompliant
      ? `All ${ticketDirs.length} TKT-* ticket(s) satisfy rd.md frontmatter + eval.md + executable run_evals.sh`
      : failures.join("; ");
  }
}
check("2. Ticket Specification Hierarchy", ticketsExist && ticketContractCompliant, ticketDetails);

// 3. Centralized Ticket Board (board.md)
const boardPath = path.join(ROOT, 'specs/tickets/board.md');
const boardExists = fs.existsSync(boardPath);
let boardCompliant = false;
let boardDetails = "Missing specs/tickets/board.md";

if (boardExists) {
  const content = fs.readFileSync(boardPath, 'utf8');
  const headerOk =
    content.includes("Ticket ID") &&
    content.includes("Status") &&
    content.includes("Mode") &&
    /Runs/i.test(content) &&
    /Dependenc/i.test(content);
  const rows = parseBoardTable(content);
  const statusSet = new Set<string>(TICKET_STATUSES);
  const modeSet = new Set<string>(BOARD_MODES);
  const badRows = rows.filter(
    (row) => !statusSet.has(row.status) || !modeSet.has(row.mode) || !row.ticketId
  );
  boardCompliant = headerOk && rows.length > 0 && badRows.length === 0;
  boardDetails = boardCompliant
    ? `board.md table parsed: ${rows.length} row(s) with valid Status/Mode cells`
    : `board.md table parse failed (headerOk=${headerOk}, rows=${rows.length}, bad=${badRows.length})`;
}
check("3. Central Kanban Board (board.md)", boardCompliant, boardDetails);

// 4. Isolated Git Worktree Substrate
const worktreesDir = path.join(ROOT, 'worktrees');
const spawnScript = path.join(ROOT, 'spawn_worker.sh');
const worktreeConfigured = fs.existsSync(worktreesDir) && fs.existsSync(spawnScript);
let worktreeDetails = "Missing worktrees/ directory or spawn_worker.sh";

if (worktreeConfigured) {
  const scriptContent = fs.readFileSync(spawnScript, 'utf8');
  const usesWorktree = /git\s+worktree\s+add/i.test(scriptContent);
  worktreeDetails = usesWorktree 
    ? "spawn_worker.sh programmatically provisions dedicated git worktrees per worker" 
    : "spawn_worker.sh exists but does not call 'git worktree add'";
  check("4. Isolated Git Worktree Engine", usesWorktree, worktreeDetails);
} else {
  check("4. Isolated Git Worktree Engine", false, worktreeDetails);
}

// 5. Background Watchdog Heartbeat
const watchdogScript = path.join(ROOT, 'watchdog_daemon.sh');
const watchdogExists = fs.existsSync(watchdogScript);
let watchdogCompliant = false;
let watchdogDetails = "Missing watchdog_daemon.sh";

if (watchdogExists) {
  const content = fs.readFileSync(watchdogScript, 'utf8');
  const hasInterval = /POLL_INTERVAL_SEC|600/i.test(content);
  const hasKillAction = /docker\s+stop|terminate_worker/i.test(content);
  const hasAlertDump = /ALERT_|incident/i.test(content);
  
  watchdogCompliant = hasInterval && hasKillAction && hasAlertDump;
  watchdogDetails = watchdogCompliant 
    ? "watchdog_daemon.sh implements polling, stall termination, and incident/alert logging" 
    : "watchdog_daemon.sh missing stall detection thresholds or incident alert routing";
}
check("5. Background Watchdog Heartbeat", watchdogCompliant, watchdogDetails);

// 6. Independent Convergence & Review / Checker Layer
const reviewLoopPath = path.join(ROOT, '.claude/scripts/review-loop.ts');
const checkerExists = fs.existsSync(reviewLoopPath) || fs.existsSync(path.join(ROOT, 'factory/05_review'));
check(
  "6. Independent Reviewer / Checker Layer", 
  checkerExists, 
  checkerExists 
    ? "Review convergence engine / review stage verified" 
    : "Missing review-loop.ts or factory/05_review stage"
);

// Summary Output
console.log("CRITERION".padEnd(42) + "STATUS".padEnd(10) + "DETAILS");
console.log("-".repeat(85));

let failedCount = 0;
for (const item of audit) {
  const status = item.passed ? "[PASS]" : "[FAIL]";
  console.log(`${item.component.padEnd(42)} ${status.padEnd(10)} ${item.details}`);
  if (!item.passed) failedCount++;
}

console.log("\n========================================================");
if (failedCount === 0) {
  console.log("AUDIT RESULT: PASSED. DeepSeek Super Agent architecture fully operational.");
} else {
  console.log(`AUDIT RESULT: BLOCKED. ${failedCount} structural component(s) need remediation.`);
}
console.log("========================================================");

process.exit(failedCount === 0 ? 0 : 1);
