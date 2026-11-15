import * as fs from 'fs';
import * as path from 'path';
import { assertFactoryRoot } from './scripts/lib/factory-root.ts';
import { parseBoardTable, upsertBoardReadyRow, type TicketContract } from './scripts/ticket-schema.ts';

interface AuditItem {
  check: string;
  passed: boolean;
  details: string;
}

const ROOT = assertFactoryRoot();
const audit: AuditItem[] = [];

function check(name: string, condition: boolean, details: string) {
  audit.push({ check: name, passed: condition, details });
}

console.log("=================================================");
console.log("   ANTHROPIC CLAUDE CODE PIPELINE AUDIT HARNESS   ");
console.log("=================================================\n");

// 1. Root CLAUDE.md & REVIEW.md Linkage
const claudeMdPath = path.join(ROOT, 'CLAUDE.md');
const reviewMdPath = path.join(ROOT, 'REVIEW.md');
const claudeExists = fs.existsSync(claudeMdPath);
const reviewExists = fs.existsSync(reviewMdPath);

check("1. Root CLAUDE.md Anchor", claudeExists, claudeExists ? "Found root CLAUDE.md" : "Missing CLAUDE.md");
check("2. Root REVIEW.md Contract", reviewExists, reviewExists ? "Found root REVIEW.md" : "Missing REVIEW.md");

if (claudeExists && reviewExists) {
  const claudeContent = fs.readFileSync(claudeMdPath, 'utf8');
  const reviewContent = fs.readFileSync(reviewMdPath, 'utf8');

  // Verify that every session automatically loads the review contract
  const linksReview = claudeContent.toLowerCase().includes('review.md');
  check(
    "3. CLAUDE.md -> REVIEW.md Linkage",
    linksReview,
    linksReview ? "CLAUDE.md references REVIEW.md directly" : "CLAUDE.md does not reference REVIEW.md"
  );

  // Four-Tier Severity Schema
  const hasSeverities = /CRITICAL/i.test(reviewContent) && 
                        /REGRESSION/i.test(reviewContent) && 
                        /NIT/i.test(reviewContent) && 
                        /PRE[-_]EXISTING/i.test(reviewContent);
  check(
    "4. Four-Tier Severity Schema",
    hasSeverities,
    hasSeverities ? "CRITICAL, REGRESSION, NIT, and PRE_EXISTING defined" : "Missing required severity tiers in REVIEW.md"
  );

  // Karpathy Memory Recursion: Rules Learned Over Time
  const hasLearnedRules = /rules learned over time|anti[- ]patterns learned/i.test(reviewContent);
  check(
    "5. Rules Learned Over Time Anchor",
    hasLearnedRules,
    hasLearnedRules ? "Found 'Rules Learned Over Time' memory sink in REVIEW.md" : "Missing memory recursion section in REVIEW.md"
  );
} else {
  check("3. CLAUDE.md -> REVIEW.md Linkage", false, "Prerequisite files missing");
  check("4. Four-Tier Severity Schema", false, "Prerequisite files missing");
  check("5. Rules Learned Over Time Anchor", false, "Prerequisite files missing");
}

// 2. Hardened Convergence Review Loop Engine (.claude/scripts/review-loop.ts)
const reviewLoopPath = path.join(ROOT, '.claude/scripts/review-loop.ts');
const loopExists = fs.existsSync(reviewLoopPath);
check("6. Review Loop Script Exists", loopExists, loopExists ? "Found .claude/scripts/review-loop.ts" : "Missing review loop engine");

if (loopExists) {
  const loopContent = fs.readFileSync(reviewLoopPath, 'utf8');

  // Hard Round Ceiling (Anti-oscillation)
  const hasRoundCap = /maxRounds|MAX_ROUNDS/i.test(loopContent) && /3/.test(loopContent);
  check(
    "7. Hard 3-Round Oscillation Ceiling",
    hasRoundCap,
    hasRoundCap ? "Max review rounds capped at 3" : "Missing or improper max rounds cap in review-loop.ts"
  );

  // Round 2+ Diff Scoping
  const hasDiffScoping = /git\s+diff/i.test(loopContent) && (/HEAD@\{1\}\.\.HEAD/i.test(loopContent) || /diff-only/i.test(loopContent));
  check(
    "8. Round 2+ Diff-Only Inspection",
    hasDiffScoping,
    hasDiffScoping ? "Diff-only scoping detected for subsequent review passes" : "Reviewer does not restrict scope to git diff on rounds 2+"
  );

  // Decoupling Machine State from Human Audit Trail
  const hasDualState = loopContent.includes('state.json') && loopContent.includes('state.md');
  check(
    "9. Machine/Human State Decoupling",
    hasDualState,
    hasDualState ? "state.json (machine) and state.md (human) separated" : "State tracking is not properly decoupled"
  );
} else {
  check("7. Hard 3-Round Oscillation Ceiling", false, "review-loop.ts missing");
  check("8. Round 2+ Diff-Only Inspection", false, "review-loop.ts missing");
  check("9. Machine/Human State Decoupling", false, "review-loop.ts missing");
}

// 3. Stage 05 Review Contract & Skills
const stage05Path = path.join(ROOT, 'factory/05_review/context.md');
const skillPath = path.join(ROOT, 'factory/skills/review-loop.md');
check(
  "10. Stage 05 Review Context",
  fs.existsSync(stage05Path),
  fs.existsSync(stage05Path) ? "factory/05_review/context.md present" : "Missing Stage 05 context"
);
check(
  "11. Review Skill Manifest",
  fs.existsSync(skillPath),
  fs.existsSync(skillPath) ? "factory/skills/review-loop.md present" : "Missing review skill manifest"
);

function isExec(p: string): boolean {
  try {
    const st = fs.statSync(p);
    return st.isFile() && (st.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

const loopSrc = loopExists ? fs.readFileSync(reviewLoopPath, 'utf8') : '';
const spawnSrc = fs.existsSync(path.join(ROOT, 'spawn_worker.sh'))
  ? fs.readFileSync(path.join(ROOT, 'spawn_worker.sh'), 'utf8')
  : '';
const watchdogSrc = fs.existsSync(path.join(ROOT, 'watchdog_daemon.sh'))
  ? fs.readFileSync(path.join(ROOT, 'watchdog_daemon.sh'), 'utf8')
  : '';
const shipPath = path.join(ROOT, 'scripts/ship-ticket.sh');
const recyclePath = path.join(ROOT, 'recycle_ticket.sh');
const preflightPath = path.join(ROOT, 'scripts/preflight-ticket.ts');
const promotePath = path.join(ROOT, 'scripts/promote-ticket.ts');
const workerEntryPath = path.join(ROOT, 'scripts/worker-entry.sh');
const preMergeHook = path.join(ROOT, '.git/hooks/pre-merge-commit');
const updateHook = path.join(ROOT, '.git/hooks/update');

const missingEvalsFailClosed =
  /blocked_missing_evals/.test(loopSrc) &&
  !/existsSync\(evalScript\) \? this\.runScript\(evalScript, "ticket_evals"\) : true/.test(loopSrc) &&
  !/: true;\s*$/m.test(loopSrc.split('evalScript')[1]?.slice(0, 200) ?? ': true;');

check(
  "12. Missing run_evals.sh fails closed",
  missingEvalsFailClosed,
  missingEvalsFailClosed
    ? "review-loop.ts fail-closed on missing/non-executable run_evals.sh"
    : "review-loop.ts still treats missing run_evals.sh as success"
);

const spawnNoIdle =
  spawnSrc.length > 0 &&
  !/tail -f \/dev\/null/.test(spawnSrc) &&
  /preflight-ticket\.ts/.test(spawnSrc) &&
  /worker command required/.test(spawnSrc);

check(
  "13. spawn_worker.sh refuses idle",
  spawnNoIdle,
  spawnNoIdle
    ? "spawn_worker.sh has no tail -f /dev/null, requires worker command, calls preflight"
    : "spawn_worker.sh still contains idle default or skips preflight"
);

const shipOk = isExec(shipPath) && /reviewLoop/.test(fs.readFileSync(shipPath, 'utf8')) && /CONVERGED/.test(fs.readFileSync(shipPath, 'utf8'));
const hooksOk = isExec(preMergeHook) && isExec(updateHook) && /FACTORY_SHIP_OK/.test(fs.readFileSync(preMergeHook, 'utf8'));
check(
  "14. ship-ticket.sh + merge hooks",
  shipOk && hooksOk,
  shipOk && hooksOk
    ? "scripts/ship-ticket.sh exists; pre-merge-commit and update hooks executable"
    : "ship path or git merge hooks missing/not executable"
);

const recycleOk =
  isExec(recyclePath) &&
  /ALERT/.test(fs.readFileSync(recyclePath, 'utf8')) &&
  /force-quarantine/.test(fs.readFileSync(recyclePath, 'utf8')) &&
  !/git merge/.test(fs.readFileSync(recyclePath, 'utf8'));
const workerOk = isExec(workerEntryPath) && /heartbeat/.test(fs.readFileSync(workerEntryPath, 'utf8'));
const promoteOk = fs.existsSync(promotePath) && fs.existsSync(preflightPath);
const watchdogIdle =
  /heartbeat/.test(watchdogSrc) &&
  /tail -f \/dev\/null/.test(watchdogSrc) &&
  /No \/workspace\/\.factory\/heartbeat after one poll/.test(watchdogSrc);

check(
  "15. Recycle / promote / heartbeat entry",
  recycleOk && workerOk && promoteOk && watchdogIdle,
  recycleOk && workerOk && promoteOk && watchdogIdle
    ? "recycle_ticket.sh (ALERT/--force-quarantine, never merge), worker-entry heartbeat, promote+preflight, watchdog idle kill"
    : "recycle/promote/worker-entry/watchdog idle-kill incomplete"
);

const rootPin =
  fs.readFileSync(path.join(ROOT, 'scripts/lib/factory-root.sh'), 'utf8').includes('/Users/joewales/Factory_runtime') &&
  spawnSrc.includes('assert_factory_root');
check(
  "16. FACTORY_ROOT pin aborts Mac tree",
  rootPin,
  rootPin
    ? "factory-root.sh + spawn_worker abort /Users/joewales/Factory_runtime"
    : "FACTORY_ROOT pin missing"
);

const boardFixture = [
  "# Factory Kanban Board",
  "",
  "| Ticket ID | Track | Priority | Feature / Component | Status | Mode | Runs | Dependencies |",
  "| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |",
  "| TKT-A | software | low | Canary | done | solo | standalone | None |",
  "",
].join("\n");
const fixtureContract: TicketContract = {
  ticket_id: "TKT-B",
  track: "software",
  risk_tier: "medium",
  status: "specified",
  in_scope: ["src/x.ts"],
  non_goals: ["factory/locked_evals"],
  objective: "Fixture objective",
};
const promoted = upsertBoardReadyRow(boardFixture, fixtureContract);
const promotedLines = promoted.split("\n");
const fixtureLines = boardFixture.split("\n");
const promotedRows = parseBoardTable(promoted);
const promoterKeepsColumns =
  promotedLines[2] === fixtureLines[2] &&
  promotedLines[4] === fixtureLines[4] &&
  promotedLines[5] === "| TKT-B | software | medium | Fixture objective | ready | solo | standalone | None |" &&
  promotedRows.length === 2 &&
  promotedRows[0].status === "done" &&
  promotedRows[0].mode === "solo" &&
  upsertBoardReadyRow(promoted, fixtureContract) === promoted;
check(
  "17. Promoter keeps board columns",
  promoterKeepsColumns,
  promoterKeepsColumns
    ? "upsertBoardReadyRow follows the board's header, appends inside the table, is idempotent"
    : "upsertBoardReadyRow rewrote the header, split the table, or misaligned existing rows"
);

// Summary Scorecard Output
console.log("CHECK".padEnd(42) + "STATUS".padEnd(10) + "DETAILS");
console.log("-".repeat(85));

let failedCount = 0;
for (const item of audit) {
  const status = item.passed ? "[PASS]" : "[FAIL]";
  console.log(`${item.check.padEnd(42)} ${status.padEnd(10)} ${item.details}`);
  if (!item.passed) failedCount++;
}

console.log("\n=================================================");
if (failedCount === 0) {
  console.log("PIPELINE STATE: READY. All Anthropic convergence contracts verified.");
} else {
  console.log(`PIPELINE STATE: BLOCKED. ${failedCount} governance contract(s) need attention.`);
}
console.log("=================================================");

process.exit(failedCount === 0 ? 0 : 1);
