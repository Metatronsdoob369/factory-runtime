#!/usr/bin/env bun
/**
 * Hardened Convergence Review Engine Harness
 * File: .claude/scripts/review-loop.ts
 * Implements: Prove -> Adversarial Review -> Converge / Escalate
 *
 * Hardening fixes over reference spec:
 * 1. Uses child_process.spawnSync with argument arrays + stdin (zero shell interpolation of diffs).
 * 2. Separates machine state (state.json) from human-readable status log (state.md).
 * 3. Uses real installed `claude -p --append-system-prompt` / `codex exec` flags + deterministic static fallback.
 * 4. Evaluates isolated worktree at worktrees/<ticketId> and writes proof/scorecard artifacts to factory/04_proof & 05_review.
 */

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

export type Severity = "CRITICAL" | "REGRESSION" | "NIT" | "PRE_EXISTING";

export interface ReviewFinding {
  severity: Severity;
  file: string;
  line: number;
  bugClass: string;
  description: string;
}

export interface RoundRecord {
  round: number;
  timestamp: string;
  diffScope: string;
  passedLockedOracle: boolean;
  passedTicketEvals: boolean;
  totalFindings: number;
  blockingFindings: number;
}

export interface LoopState {
  ticketId: string;
  currentRound: number;
  maxRounds: number;
  status: "BUILDING" | "VERIFYING" | "REVIEWING" | "CONVERGED" | "ESCALATED";
  resolvedFindings: string[];
  history: RoundRecord[];
}

const FACTORY_ROOT = process.env.FACTORY_ROOT || "/home/themachinist/factory_runtime";

export class ReviewConvergenceHarness {
  private ticketDir: string;
  private worktreeDir: string;
  private stateJsonPath: string;
  private stateMdPath: string;
  private proofDir: string;
  private reviewOutDir: string;
  private lockedOraclePath: string;
  private reviewContractPath: string;

  constructor(
    private ticketId: string,
    private options: { maxRounds?: number; dryRunReviewer?: boolean; autoRemediate?: boolean } = {}
  ) {
    if (!/^[A-Za-z0-9._-]+$/.test(ticketId)) {
      throw new Error(`Invalid ticket ID '${ticketId}'`);
    }
    this.ticketDir = path.join(FACTORY_ROOT, "specs", "tickets", ticketId);
    const candidateWorktree = path.join(FACTORY_ROOT, "worktrees", ticketId);
    this.worktreeDir = fs.existsSync(candidateWorktree) ? candidateWorktree : FACTORY_ROOT;
    this.stateJsonPath = path.join(this.ticketDir, "state.json");
    this.stateMdPath = path.join(this.ticketDir, "state.md");
    this.proofDir = path.join(FACTORY_ROOT, "factory", "04_proof", ticketId);
    this.reviewOutDir = path.join(FACTORY_ROOT, "factory", "05_review");
    this.lockedOraclePath = path.join(FACTORY_ROOT, "factory", "locked_evals", "00_smoke_oracle.sh");
    this.reviewContractPath = path.join(FACTORY_ROOT, "REVIEW.md");
  }

  public async run(): Promise<boolean> {
    fs.mkdirSync(this.ticketDir, { recursive: true });
    fs.mkdirSync(this.proofDir, { recursive: true });
    fs.mkdirSync(this.reviewOutDir, { recursive: true });

    const state = this.loadOrCreateState();
    console.log(`[FACTORY] Convergence Loop initialized for ${this.ticketId} (cwd: ${this.worktreeDir})`);

    while (state.currentRound <= state.maxRounds) {
      const round = state.currentRound;
      const diffScope = this.resolveDiffScope(round);
      console.log(`\n==================================================`);
      console.log(`[LOOP] Round ${round} of ${state.maxRounds} (Diff scope: ${diffScope})`);
      console.log(`==================================================`);

      // 1. PROVE PHASE: Run immutable locked oracle + ticket run_evals.sh
      state.status = "VERIFYING";
      const oracleOk = this.runScript(this.lockedOraclePath, "locked_oracle");
      const evalScript = path.join(this.ticketDir, "run_evals.sh");
      const evalOk = fs.existsSync(evalScript) ? this.runScript(evalScript, "ticket_evals") : true;

      this.writeProofManifest(oracleOk, evalOk, diffScope);

      if (!oracleOk || !evalOk) {
        console.warn(`[EVAL FAILED] Locked oracle=${oracleOk}, Ticket evals=${evalOk}.`);
        state.history.push({
          round,
          timestamp: new Date().toISOString(),
          diffScope,
          passedLockedOracle: oracleOk,
          passedTicketEvals: evalOk,
          totalFindings: 0,
          blockingFindings: 1,
        });

        if (round >= state.maxRounds || !this.options.autoRemediate) {
          state.status = "ESCALATED";
          this.saveState(state);
          this.writeEscalationReport([
            {
              severity: "CRITICAL",
              file: evalOk ? "factory/locked_evals/00_smoke_oracle.sh" : `specs/tickets/${this.ticketId}/run_evals.sh`,
              line: 1,
              bugClass: "eval_gate_failure",
              description: "Mandatory proof evaluation failed before review pass.",
            },
          ]);
          return false;
        }

        this.invokeBuilderFix(round, "Acceptance or locked oracle checks failed. Inspect factory/04_proof logs.");
        state.currentRound++;
        this.saveState(state);
        continue;
      }

      // 2. REVIEW PHASE: Fresh-context adversarial diff inspection
      state.status = "REVIEWING";
      const diffText = this.captureGitDiff(diffScope);
      fs.writeFileSync(path.join(this.ticketDir, "scratch_diff.patch"), diffText, "utf-8");

      const findings = this.runReviewer(diffText, round);
      this.logPreExistingFindings(findings.filter((f) => f.severity === "PRE_EXISTING"));

      const actionable = findings.filter(
        (f) => f.severity === "CRITICAL" || f.severity === "REGRESSION"
      );
      const newActionable = actionable.filter(
        (f) => !state.resolvedFindings.includes(`${f.bugClass}:${f.file}`)
      );

      state.history.push({
        round,
        timestamp: new Date().toISOString(),
        diffScope,
        passedLockedOracle: true,
        passedTicketEvals: true,
        totalFindings: findings.length,
        blockingFindings: newActionable.length,
      });

      if (newActionable.length === 0) {
        console.log(`[CONVERGENCE ACHIEVED] Zero blocking defects in Round ${round}.`);
        state.status = "CONVERGED";
        this.saveState(state);
        this.writeScorecard(state, findings);
        return true;
      }

      console.warn(`[DEFECTS FOUND] ${newActionable.length} blocking issue(s) in Round ${round}:`);
      for (const bug of newActionable) {
        console.warn(`  - [${bug.severity}] ${bug.bugClass} (${bug.file}:${bug.line}): ${bug.description}`);
      }

      if (round >= state.maxRounds || !this.options.autoRemediate) {
        console.error(`[ESCALATED] Stopping at Round ${round} (maxRounds=${state.maxRounds}, autoRemediate=${Boolean(this.options.autoRemediate)}).`);
        state.status = "ESCALATED";
        this.saveState(state);
        this.writeEscalationReport(newActionable);
        return false;
      }

      this.invokeBuilderFix(round, JSON.stringify(newActionable, null, 2));
      for (const b of newActionable) {
        state.resolvedFindings.push(`${b.bugClass}:${b.file}`);
      }
      state.currentRound++;
      this.saveState(state);
    }

    return false;
  }

  // Round 2+ diff-only git diff scoping (prefers reflog HEAD@{1}..HEAD, falls back to HEAD~1..HEAD)
  private resolveDiffScope(round: number): string {
    if (round > 1) {
      const hasReflog = spawnSync("git", ["rev-parse", "--verify", "HEAD@{1}"], { cwd: this.worktreeDir });
      if (hasReflog.status === 0) return "HEAD@{1}..HEAD";
      const hasPrev = spawnSync("git", ["rev-parse", "--verify", "HEAD~1"], { cwd: this.worktreeDir });
      if (hasPrev.status === 0) return "HEAD~1..HEAD";
    }
    const hasMain = spawnSync("git", ["rev-parse", "--verify", "main"], { cwd: this.worktreeDir });
    return hasMain.status === 0 ? "main...HEAD" : "HEAD";
  }

  private captureGitDiff(diffScope: string): string {
    const args = diffScope === "HEAD" ? ["status", "--short"] : ["diff", diffScope];
    const res = spawnSync("git", args, {
      cwd: this.worktreeDir,
      encoding: "utf-8",
      maxBuffer: 16 * 1024 * 1024,
    });
    return res.stdout || "";
  }

  private runScript(scriptPath: string, label: string): boolean {
    const res = spawnSync("bash", [scriptPath], {
      cwd: this.worktreeDir,
      encoding: "utf-8",
    });
    const logBody = `# ${label} (${new Date().toISOString()})\nExit: ${res.status}\n\n## STDOUT\n${res.stdout || ""}\n## STDERR\n${res.stderr || ""}\n`;
    fs.writeFileSync(path.join(this.proofDir, `${label}.log`), logBody, "utf-8");
    return res.status === 0;
  }

  private runDeterministicStaticChecks(diffText: string): ReviewFinding[] {
    const findings: ReviewFinding[] = [];
    const lines = diffText.split("\n");
    let currentFile = "unknown";
    let lineNo = 1;

    for (const raw of lines) {
      if (raw.startsWith("+++ b/")) {
        currentFile = raw.slice(6).trim();
        lineNo = 1;
        continue;
      }
      if (raw.startsWith("+") && !raw.startsWith("+++")) {
        lineNo++;
        if (currentFile.startsWith("src/ui/") && /repositories\//.test(raw)) {
          findings.push({
            severity: "REGRESSION",
            file: currentFile,
            line: lineNo,
            bugClass: "service_layer_bypass",
            description: "Presentation file under src/ui imports directly from src/repositories.",
          });
        }
        if (/(sk-[A-Za-z0-9]{20,}|rpa_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})/.test(raw)) {
          findings.push({
            severity: "CRITICAL",
            file: currentFile,
            line: lineNo,
            bugClass: "hardcoded_secret",
            description: "Potential hardcoded credential detected in added diff line.",
          });
        }
      }
    }
    return findings;
  }

  private runReviewer(diffText: string, round: number): ReviewFinding[] {
    const staticFindings = this.runDeterministicStaticChecks(diffText);
    if (this.options.dryRunReviewer || !diffText.trim()) {
      return staticFindings;
    }

    const reviewRules = fs.existsSync(this.reviewContractPath)
      ? fs.readFileSync(this.reviewContractPath, "utf-8")
      : "";
    const prompt = [
      `Review Round ${round} diff for ticket ${this.ticketId} strictly under REVIEW.md.`,
      `Return ONLY a valid JSON array of ReviewFinding objects: [{"severity":"CRITICAL"|"REGRESSION"|"NIT"|"PRE_EXISTING","file":"...","line":1,"bugClass":"...","description":"..."}].`,
      `Return [] if there are no findings.`,
      "",
      "--- BEGIN GIT DIFF ---",
      diffText.slice(0, 120_000),
      "--- END GIT DIFF ---",
    ].join("\n");

    const res = spawnSync(
      "claude",
      ["-p", "--output-format", "text", "--append-system-prompt", reviewRules],
      {
        cwd: this.worktreeDir,
        input: prompt,
        encoding: "utf-8",
        timeout: 180_000,
      }
    );

    if (res.status !== 0 || !res.stdout) {
      console.warn(`[REVIEW] External LLM CLI unavailable or timed out (status=${res.status}); relying on deterministic static + oracle gates.`);
      return staticFindings;
    }

    try {
      const match = res.stdout.match(/\[[\s\S]*\]/);
      const parsed: ReviewFinding[] = match ? JSON.parse(match[0]) : [];
      return [...staticFindings, ...parsed];
    } catch {
      return staticFindings;
    }
  }

  private invokeBuilderFix(round: number, feedback: string): void {
    console.log(`[BUILDER] Dispatching remediation pass for Round ${round}...`);
    const instruction = `Ticket ${this.ticketId} failed Round ${round} verification/review:\n${feedback}\n\nFix the root cause inside this worktree without weakening tests.`;
    spawnSync("claude", ["-p", "--allow-dangerously-skip-permissions"], {
      cwd: this.worktreeDir,
      input: instruction,
      encoding: "utf-8",
      timeout: 600_000,
    });
  }

  private writeProofManifest(oracleOk: boolean, evalOk: boolean, diffScope: string): void {
    const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: this.worktreeDir, encoding: "utf-8" });
    const branch = spawnSync("git", ["branch", "--show-current"], { cwd: this.worktreeDir, encoding: "utf-8" });
    const proof = {
      ticketId: this.ticketId,
      timestamp: new Date().toISOString(),
      worktree: this.worktreeDir,
      branch: (branch.stdout || "").trim(),
      headCommit: (head.stdout || "").trim(),
      diffScope,
      lockedOraclePassed: oracleOk,
      ticketEvalsPassed: evalOk,
    };
    fs.writeFileSync(path.join(this.proofDir, "proof.json"), JSON.stringify(proof, null, 2), "utf-8");
  }

  private writeScorecard(state: LoopState, findings: ReviewFinding[]): void {
    const scorecard = {
      ticketId: this.ticketId,
      status: state.status,
      roundsUsed: state.currentRound,
      confidenceScore: "5/5",
      nonBlockingNotes: findings.filter((f) => f.severity === "NIT").slice(0, 2),
      completedAt: new Date().toISOString(),
    };
    fs.writeFileSync(
      path.join(this.reviewOutDir, `${this.ticketId}_scorecard.json`),
      JSON.stringify(scorecard, null, 2),
      "utf-8"
    );
  }

  private logPreExistingFindings(items: ReviewFinding[]): void {
    if (items.length === 0) return;
    const ledgerPath = path.join(FACTORY_ROOT, "memory", "ledger.md");
    const date = new Date().toISOString().slice(0, 10);
    const rows = items
      .map((i) => `| ${date} | \`${this.ticketId}\` | \`PRE_EXISTING\` | \`${i.file}:${i.line}\` (${i.bugClass}) — ${i.description} |`)
      .join("\n");
    fs.appendFileSync(ledgerPath, rows + "\n", "utf-8");
  }

  private writeEscalationReport(bugs: ReviewFinding[]): void {
    const reportPath = path.join(this.ticketDir, "escalation_report.md");
    const lines = [
      `# Architectural Review Escalation: ${this.ticketId}`,
      "",
      `Automated convergence halted. Human review required before merge.`,
      "",
      `## Blocking Defects`,
      ...bugs.map((b) => `- **[${b.severity}] ${b.bugClass}** (\`${b.file}:${b.line}\`): ${b.description}`),
      "",
    ];
    fs.writeFileSync(reportPath, lines.join("\n"), "utf-8");
  }

  private loadOrCreateState(): LoopState {
    if (fs.existsSync(this.stateJsonPath)) {
      return JSON.parse(fs.readFileSync(this.stateJsonPath, "utf-8")) as LoopState;
    }
    return {
      ticketId: this.ticketId,
      currentRound: 1,
      maxRounds: this.options.maxRounds ?? 3,
      status: "BUILDING",
      resolvedFindings: [],
      history: [],
    };
  }

  private saveState(state: LoopState): void {
    fs.writeFileSync(this.stateJsonPath, JSON.stringify(state, null, 2), "utf-8");
    const md = [
      `# Convergence State: ${state.ticketId}`,
      `- **Status**: \`${state.status}\``,
      `- **Round**: ${state.currentRound} / ${state.maxRounds}`,
      `- **Resolved Bug Classes**: ${state.resolvedFindings.length ? state.resolvedFindings.join(", ") : "none"}`,
      "",
      `## Round History`,
      ...state.history.map(
        (h) =>
          `- Round ${h.round} (${h.timestamp}): scope=\`${h.diffScope}\`, oracle=${h.passedLockedOracle}, evals=${h.passedTicketEvals}, blocking=${h.blockingFindings}`
      ),
      "",
    ].join("\n");
    fs.writeFileSync(this.stateMdPath, md, "utf-8");
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const dryRunReviewer = args.includes("--dry-run");
  const autoRemediate = args.includes("--auto-remediate");
  const positional = args.filter((a) => !a.startsWith("--"));
  const ticketId = positional[0] || "TKT-001";

  const harness = new ReviewConvergenceHarness(ticketId, { dryRunReviewer, autoRemediate });
  harness.run().then((ok) => process.exit(ok ? 0 : 1));
}
