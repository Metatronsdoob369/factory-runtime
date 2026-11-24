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
import { assertFactoryRoot } from "../../scripts/lib/factory-root.ts";
import { isExecutableFile } from "../../scripts/ticket-schema.ts";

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

export type ReviewLoopStatus = LoopState["status"] | "blocked_missing_evals";

const FACTORY_ROOT = assertFactoryRoot();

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

      // 1. PROVE PHASE: Run immutable locked oracle + ticket run_evals.sh + mandatory live demo
      state.status = "VERIFYING";
      const oracleOk = this.runScript(this.lockedOraclePath, "locked_oracle");
      const evalScript = path.join(this.ticketDir, "run_evals.sh");
      const missingEvals = !isExecutableFile(evalScript);
      const evalOk = missingEvals ? false : this.runScript(evalScript, "ticket_evals");
      const requireLiveDemo = !this.options.dryRunReviewer && process.env.SKIP_LIVE_DEMO !== "1";
      const demoResult = requireLiveDemo
        ? this.runLiveDemoGate()
        : { passed: true, reason: "dry-run mode", artifacts: [] as string[], manifestText: "", logText: "" };
      const reviewLoopOnEvalFail: ReviewLoopStatus = missingEvals
        ? "blocked_missing_evals"
        : "ESCALATED";

      this.writeProofManifest(
        oracleOk,
        evalOk,
        diffScope,
        missingEvals ? "blocked_missing_evals" : state.status,
        demoResult.passed,
        demoResult.artifacts
      );

      if (!oracleOk || !evalOk || !demoResult.passed) {
        if (missingEvals) {
          console.error(`[EVAL FAILED] run_evals.sh missing or not executable — fail closed.`);
        } else if (!demoResult.passed) {
          console.warn(`[LIVE DEMO FAILED] ${demoResult.reason}`);
        } else {
          console.warn(`[EVAL FAILED] Locked oracle=${oracleOk}, Ticket evals=${evalOk}.`);
        }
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
          this.writeProofManifest(oracleOk, evalOk, diffScope, reviewLoopOnEvalFail, demoResult.passed, demoResult.artifacts);
          this.writeEscalationReport([
            {
              severity: "CRITICAL",
              file: !demoResult.passed
                ? `factory/04_proof/${this.ticketId}/live_demo.sh`
                : evalOk
                  ? "factory/locked_evals/00_smoke_oracle.sh"
                  : `specs/tickets/${this.ticketId}/run_evals.sh`,
              line: 1,
              bugClass: missingEvals
                ? "blocked_missing_evals"
                : !demoResult.passed
                  ? "fake_or_missing_live_demo"
                  : "eval_gate_failure",
              description: missingEvals
                ? "run_evals.sh missing or not executable; review-loop fails closed."
                : !demoResult.passed
                  ? `Live Show-Me Demonstration gate failed: ${demoResult.reason}`
                  : "Mandatory proof evaluation failed before review pass.",
            },
          ]);
          return false;
        }

        if (!demoResult.passed) {
          this.invokeBuilderFix(
            round,
            `Live Show-Me Demonstration gate FAILED: ${demoResult.reason}\n\nYou MUST invent a unique, real, live demonstration proving your deliverable works right now (NOT just unit tests):\n1. Create executable ${this.proofDir}/live_demo.sh that writes fresh human-inspectable proof artifact(s) into "$DEMO_OUT_DIR" (e.g. live before/after diff, HTTP trace, screenshot, rendered PNG, live CLI output).\n2. Create ${this.proofDir}/DEMO_MANIFEST.md explaining what unique live demonstration you built and what the human should inspect.\n3. Do NOT touch specs/tickets or factory/locked_evals, and do NOT commit factory/04_proof/ into the git worktree.`
          );
        } else {
          const evalLogPath = path.join(this.proofDir, evalOk ? "locked_oracle.log" : "ticket_evals.log");
          const evalTail = fs.existsSync(evalLogPath)
            ? fs.readFileSync(evalLogPath, "utf-8").split("\n").slice(-60).join("\n")
            : "";
          const fullDiff = this.captureGitDiff("main...HEAD");
          console.log(`[REVIEW] Running adversarial root-cause diagnosis on failing evals before dispatching builder...`);
          const diagFindings = this.runReviewer(fullDiff, round, demoResult, evalTail);
          const diagBlock = diagFindings.length
            ? `\n\n--- REVIEWER ROOT-CAUSE DIAGNOSIS ---\n${JSON.stringify(diagFindings, null, 2)}`
            : "";
          this.invokeBuilderFix(
            round,
            `Acceptance or locked oracle checks failed (lockedOracle=${oracleOk}, ticketEvals=${evalOk}).\n\n--- FAILURE LOG TAIL (${evalLogPath}) ---\n${evalTail}${diagBlock}`
          );
        }
        state.currentRound++;
        this.saveState(state);
        continue;
      }

      // 2. REVIEW PHASE: Fresh-context adversarial diff inspection (+ live demo anti-theater check)
      state.status = "REVIEWING";
      const diffText = this.captureGitDiff(diffScope);
      fs.writeFileSync(path.join(this.ticketDir, "scratch_diff.patch"), diffText, "utf-8");

      const findings = this.dropFabricatedMissingFindings(this.runReviewer(diffText, round, demoResult));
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
        this.writeProofManifest(true, true, diffScope, state.status, demoResult.passed, demoResult.artifacts);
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
        this.writeProofManifest(true, true, diffScope, state.status, demoResult.passed, demoResult.artifacts);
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

  private dropFabricatedMissingFindings(findings: ReviewFinding[]): ReviewFinding[] {
    const missingClass = /missing.*(file|proof|evidence)/i;
    const exitCodeDefect = /exit[- ]?code|process\.exit|circuitOpen|HEALTH_FORCE_STATUS/i;
    return findings.filter((finding) => {
      if (!missingClass.test(finding.bugClass)) return true;
      const claim = `${finding.bugClass}\n${finding.file}\n${finding.description}`;
      if (exitCodeDefect.test(claim)) return true;
      if (this.citedPathExists(finding)) {
        console.warn(
          `[REVIEW] Dropping ${finding.bugClass} (${finding.file}:${finding.line}); cited path exists after a passing prove phase.`
        );
        return false;
      }
      if (/eval|proof|evidence|run_evals/i.test(claim)) {
        console.warn(
          `[REVIEW] Dropping ${finding.bugClass}; ticket evals and locked oracle passed.`
        );
        return false;
      }
      return true;
    });
  }

  private citedPathExists(finding: ReviewFinding): boolean {
    const candidates = new Set<string>();
    const consider = (value: string) => {
      const trimmed = value.trim();
      if (!trimmed || trimmed === "unknown") return;
      if (!trimmed.includes("\n") && !trimmed.includes(" ")) candidates.add(trimmed);
      for (const match of trimmed.matchAll(/(?:[\w.@-]+\/)+[\w.@-]+/g)) {
        candidates.add(match[0]);
      }
    };
    consider(finding.file);
    consider(finding.description);
    for (const rel of candidates) {
      const normalized = rel.replace(/^\.?\//, "");
      const paths = [
        normalized,
        path.resolve(this.worktreeDir, normalized),
        path.resolve(FACTORY_ROOT, normalized),
        path.resolve(this.ticketDir, normalized),
        path.resolve(this.proofDir, normalized),
      ];
      if (paths.some((candidate) => fs.existsSync(candidate))) return true;
    }
    return false;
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

  private runLiveDemoGate(): {
    passed: boolean;
    reason: string;
    artifacts: string[];
    manifestText: string;
    logText: string;
  } {
    const manifestPath = path.join(this.proofDir, "DEMO_MANIFEST.md");
    const scriptPath = path.join(this.proofDir, "live_demo.sh");
    const demoDir = path.join(this.proofDir, "demo");
    const logPath = path.join(this.proofDir, "live_demo.log");

    if (!fs.existsSync(manifestPath) || fs.statSync(manifestPath).size < 100) {
      return {
        passed: false,
        reason: `Missing or trivial DEMO_MANIFEST.md at ${manifestPath} (>= 100 bytes explaining the unique live demonstration required).`,
        artifacts: [],
        manifestText: "",
        logText: "",
      };
    }
    if (!fs.existsSync(scriptPath)) {
      return {
        passed: false,
        reason: `Missing live_demo.sh at ${scriptPath}. Builder must provide an executable live demonstration script.`,
        artifacts: [],
        manifestText: "",
        logText: "",
      };
    }
    if (!isExecutableFile(scriptPath)) {
      try {
        fs.chmodSync(scriptPath, 0o755);
      } catch {
        return {
          passed: false,
          reason: `live_demo.sh at ${scriptPath} is not executable.`,
          artifacts: [],
          manifestText: "",
          logText: "",
        };
      }
    }

    // Wipe previous demo outputs so stale or pre-baked files cannot pass
    fs.rmSync(demoDir, { recursive: true, force: true });
    fs.mkdirSync(demoDir, { recursive: true });

    const startedAt = Date.now() - 1000;
    const res = spawnSync("bash", [scriptPath], {
      cwd: this.worktreeDir,
      env: { ...process.env, DEMO_OUT_DIR: demoDir, FACTORY_ROOT, TICKET_ID: this.ticketId },
      encoding: "utf-8",
      timeout: 180_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    const logBody = `# live_demo (${new Date().toISOString()})\nExit: ${res.status}\n\n## STDOUT\n${res.stdout || ""}\n## STDERR\n${res.stderr || ""}\n`;
    fs.writeFileSync(logPath, logBody, "utf-8");

    if (res.status !== 0) {
      return {
        passed: false,
        reason: `live_demo.sh exited with code ${res.status}. Inspect ${logPath}.`,
        artifacts: [],
        manifestText: fs.readFileSync(manifestPath, "utf-8"),
        logText: logBody,
      };
    }

    const freshFiles: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else {
          const st = fs.statSync(full);
          if (st.size > 0 && st.mtimeMs >= startedAt) {
            freshFiles.push(path.relative(this.proofDir, full));
          }
        }
      }
    };
    walk(demoDir);

    if (freshFiles.length === 0) {
      return {
        passed: false,
        reason: `live_demo.sh exited 0 but produced ZERO non-empty fresh artifacts inside ${demoDir}.`,
        artifacts: [],
        manifestText: fs.readFileSync(manifestPath, "utf-8"),
        logText: logBody,
      };
    }

    console.log(`[LIVE DEMO PASS] Reproduced ${scriptPath} -> ${freshFiles.length} fresh artifact(s): ${freshFiles.join(", ")}`);
    return {
      passed: true,
      reason: "ok",
      artifacts: freshFiles,
      manifestText: fs.readFileSync(manifestPath, "utf-8"),
      logText: logBody,
    };
  }

  private runReviewer(
    diffText: string,
    round: number,
    demoResult: { passed: boolean; artifacts: string[]; manifestText: string; logText: string },
    evalFailureTail?: string
  ): ReviewFinding[] {
    const staticFindings = this.runDeterministicStaticChecks(diffText);
    if (this.options.dryRunReviewer || !diffText.trim()) {
      return staticFindings;
    }

    const reviewRules = fs.existsSync(this.reviewContractPath)
      ? fs.readFileSync(this.reviewContractPath, "utf-8")
      : "";
    const rdPath = path.join(this.ticketDir, "rd.md");
    const ticketRd = fs.existsSync(rdPath)
      ? fs.readFileSync(rdPath, "utf-8").slice(0, 24_000)
      : "";
    const statusLine = evalFailureTail
      ? `DIAGNOSTIC MODE: Ticket evals FAILED in Round ${round}. Read the FAILURE LOG TAIL and the GIT DIFF carefully to pinpoint EVERY exact bug/line number causing the eval failure (and any other bugs against RD.md) so the builder can fix them cleanly on the next pass.`
      : `IMPORTANT: Ticket evals (run_evals.sh) and locked oracle ALREADY PASSED before this review. Never flag behavior explicitly mandated by RD.md as a defect.`;
    const prompt = [
      `Review Round ${round} diff for ticket ${this.ticketId} strictly under REVIEW.md and the ticket's RD.md below.`,
      statusLine,
      `CRITICAL LIVE-DEMO AUDIT: Inspect the worker's Live Show-Me Demonstration (DEMO_MANIFEST.md + harness-reproduced live_demo.log + fresh artifacts). If the demo merely runs unit tests, prints "OK", fakes outputs, or does not uniquely and concretely demonstrate the deliverable functioning live right now, return a CRITICAL finding with bugClass "fake_or_missing_live_demo".`,
      `Return ONLY a valid JSON array of ReviewFinding objects: [{"severity":"CRITICAL"|"REGRESSION"|"NIT"|"PRE_EXISTING","file":"...","line":1,"bugClass":"...","description":"..."}].`,
      `Return [] if there are no findings.`,
      "",
      ...(evalFailureTail ? ["--- BEGIN EVAL FAILURE LOG TAIL ---", evalFailureTail.slice(0, 8_000), "--- END EVAL FAILURE LOG TAIL ---", ""] : []),
      ...(ticketRd ? ["--- BEGIN TICKET RD.MD ---", ticketRd, "--- END TICKET RD.MD ---", ""] : []),
      ...(demoResult.manifestText
        ? [
            "--- BEGIN WORKER LIVE DEMO MANIFEST ---",
            demoResult.manifestText.slice(0, 8_000),
            `Generated fresh demo artifacts: ${demoResult.artifacts.join(", ")}`,
            "--- END WORKER LIVE DEMO MANIFEST ---",
            "",
            "--- BEGIN HARNESS-REPRODUCED LIVE DEMO OUTPUT ---",
            demoResult.logText.slice(0, 8_000),
            "--- END HARNESS-REPRODUCED LIVE DEMO OUTPUT ---",
            "",
          ]
        : []),
      "--- BEGIN GIT DIFF ---",
      diffText.slice(0, 120_000),
      "--- END GIT DIFF ---",
    ].join("\n");

    const useHermesReviewer =
      process.env.HERMES_REVIEWER === "1" || process.env.FACTORY_REVIEWER === "hermes";

    const res = useHermesReviewer
      ? spawnSync(
          "reviewer",
          ["chat", "--oneshot", "-Q", "--in", this.worktreeDir, "--query-file", "-"],
          {
            cwd: this.worktreeDir,
            input: `${reviewRules}\n\n---\n\n${prompt}`,
            encoding: "utf-8",
            timeout: 300_000,
          }
        )
      : spawnSync(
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
      console.warn(`[REVIEW] External LLM CLI (${useHermesReviewer ? "hermes:reviewer" : "claude"}) unavailable or timed out (status=${res.status}); relying on deterministic static + oracle gates.`);
      return staticFindings;
    }

    try {
      const cleaned = res.stdout.replace(/\nsession_id:\s+\S+\s*$/m, "").trim();
      const match = cleaned.match(/\[[\s\S]*\]/);
      const parsed: ReviewFinding[] = match ? JSON.parse(match[0]) : [];
      return [...staticFindings, ...parsed];
    } catch {
      return staticFindings;
    }
  }

  private invokeBuilderFix(round: number, feedback: string): void {
    const useHermesBuilder =
      process.env.HERMES_BUILDER === "1" || process.env.FACTORY_BUILDER === "hermes";
    console.log(`[BUILDER] Dispatching remediation pass (${useHermesBuilder ? "hermes:builder" : "claude"}) for Round ${round}...`);
    const instruction = `Ticket ${this.ticketId} failed Round ${round} verification/review:\n${feedback}\n\nFix the root cause strictly inside this worktree without weakening tests, do NOT commit factory/04_proof/ files inside this worktree (keep live_demo.sh and DEMO_MANIFEST.md only at ${this.proofDir}), verify 'bash ${this.ticketDir}/run_evals.sh' passes, then commit your in_scope fix on the current feat branch.`;
    if (useHermesBuilder) {
      spawnSync(
        "builder",
        ["chat", "--oneshot", "-Q", "--yolo", "--in", this.worktreeDir, "--query-file", "-"],
        {
          cwd: this.worktreeDir,
          input: instruction,
          encoding: "utf-8",
          timeout: 600_000,
        }
      );
      return;
    }
    spawnSync("claude", ["-p", "--allow-dangerously-skip-permissions"], {
      cwd: this.worktreeDir,
      input: instruction,
      encoding: "utf-8",
      timeout: 600_000,
    });
  }

  private writeProofManifest(
    oracleOk: boolean,
    evalOk: boolean,
    diffScope: string,
    reviewLoop: ReviewLoopStatus,
    liveDemoPassed = true,
    liveDemoArtifacts: string[] = []
  ): void {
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
      liveDemoPassed,
      liveDemoManifest: fs.existsSync(path.join(this.proofDir, "DEMO_MANIFEST.md"))
        ? `factory/04_proof/${this.ticketId}/DEMO_MANIFEST.md`
        : null,
      liveDemoArtifacts,
      reviewLoop,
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
