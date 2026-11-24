# Code & Artifact Review Standards & Convergence Directives

## 1. Core Purpose & Philosophy
Automated review protects production integrity and eliminates human review bottlenecks without debating subjective style preferences. Automated linters and formatters own formatting. Every review pass answers one question:
> *"What will break in production or fail visual/geometric truth, and what concrete evidence in `04_proof` proves this change works?"*

## 2. Review Classification & Severities
Every finding must cite an exact `file` and `line` (or artifact stage path), name a specific `bugClass`, and carry one of four severities:

- **`CRITICAL` (`[BLOCKING: CRITICAL BUG]`)**: Logic defects, data corruption/loss, race conditions, command/SQL/XSS injection, secret exposure, broken error handling, unverified geometry/scale drift, or any unmet assertion in `eval.md`. Blocks merge.
- **`REGRESSION` (`[BLOCKING: REGRESSION]`)**: Breaks existing behavior, violates the `src/ui -> src/services -> src/repositories` boundary in `CLAUDE.md`, mutates upstream immutable inputs, or degrades verified baseline visual/frame metrics. Blocks merge.
- **`NIT` (`[NON-BLOCKING: NIT]`)**: Minor naming or readability suggestions. Capped at **maximum 2 per pass**. Automated remediation rounds **ignore** nits completely.
- **`PRE_EXISTING` (`[PRE-EXISTING]`)**: Defects present prior to the branch base commit. Logged to `memory/ledger.md` for separate triage, **never** used to block the active ticket.

## 3. Review Convergence Protocol
To eliminate author-reviewer oscillation:
1. **Round Hard Cap**: Maximum **3** automated review rounds (`5` only when explicitly configured on multi-stage spatial assemblies). Reaching the cap without convergence sets ticket status to `ESCALATED` and writes `specs/tickets/<TKT_ID>/escalation_report.md` for human review.
2. **Diff-Only Scope (Round 2+)**: Round 1 reviews the branch diff against `main` (`main...HEAD`). Rounds 2 and 3 evaluate **only** the incremental remediation diff (`HEAD~1..HEAD`) plus current `eval.md` proof status—re-litigating untouched files is forbidden.
3. **Bug-Class Aggregation**: Group repeated instances of the same defect pattern into one systemic finding (`bugClass:file`) rather than emitting line-by-line noise.
4. **Zero Finding Repeats**: Once a `bugClass:file` pair has been remediated and verified or explicitly marked intentional, it cannot be re-raised in later rounds.

## 4. Paths & Operations Requiring Human Sign-Off (Elevated Scrutiny)
Automated convergence alone (`Tier 1`) cannot auto-merge changes touching:
- `src/services/auth/` or `src/services/billing/`
- `.github/workflows/`, `01_bootstrap_factory.sh`, `spawn_worker.sh`, `watchdog_daemon.sh`, or `factory/locked_evals/`
- Paid external cloud submissions (`hi3d` paid `create_generation`, `World Labs` paid world runs, `FAL`, `RunPod` pod launches) exceeding the ticket's pre-approved credit ceiling.

## 5. Rules Learned Over Time (Dynamic Append Section)
*Maintained by `.claude/scripts/auto-loop.ts` from `factory/incidents/` and `memory/ledger.md`. Never edit `factory/locked_evals/` from automated loops.*
- Rule 2026-11-12: Never interpolate raw `git diff` strings inside shell command strings; pass diffs via files or `spawnSync` stdin/argument arrays to prevent shell metacharacter breakage.
- Rule 2026-11-12: Separate machine-parsed convergence state (`state.json`) from human-readable status summaries (`state.md`).
- Rule 2026-11-12: For Blender, GLB, STL, and MP4 deliverables, an exit code of 0 from a build script is insufficient—require a fresh-process `verify_artifact_gate.py` JSON receipt with `passed: true`.
- Rule 2026-11-14 (Exit Code Integrity) — CLI/health probes MUST exit 1 when status !== 'healthy' or circuitOpen; hardcoding process.exit(0) on degraded is [BLOCKING: CRITICAL BUG].
- Rule 2026-11-23 (Spec-Grounded Review) — Adversarial review passes MUST receive the ticket's `rd.md` alongside the diff; never demand behavioral changes that contradict explicit `rd.md` requirements or passing `run_evals.sh` fixtures.
- Rule 2026-11-23 (Live Show-Me Verification) — Unit tests alone never prove live functionality. Every live ticket MUST include an executable `live_demo.sh` + `DEMO_MANIFEST.md` re-executed by the harness into a fresh `demo/` directory producing human-inspectable proof of the deliverable functioning live right now; mocked or test-only demos are `[BLOCKING: CRITICAL BUG] fake_or_missing_live_demo`.
- Rule 2026-11-23 (No Silent Medium/High Merges) — Tickets with `risk_tier: medium` or `high` MUST pause at `AWAITING_HUMAN_APPROVAL` with the live demo packet displayed to the operator; `hermes-bridge.ts` must never auto-merge them without explicit `approve <TKT_ID>`.
