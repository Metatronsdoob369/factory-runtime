import * as fs from 'fs';
import * as path from 'path';

interface AuditItem {
  check: string;
  passed: boolean;
  details: string;
}

const ROOT = process.cwd();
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
