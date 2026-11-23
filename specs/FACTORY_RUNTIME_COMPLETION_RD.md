---
doc_id: FACTORY-COMPLETION-RD
status: draft
owner: operator
target_root: /home/themachinist/factory_runtime
agent_fleet: hermes (~/.hermes/profiles + hermes-gateway.service)
updated: 2026-11-23
---

# Factory Runtime — To-Completion Requirements Document (`RD.md`)

## 1. Objective ("Do We Actually Have a Factory?")
Transition `/home/themachinist/factory_runtime` from a **builder-operated testbed** (where ad-hoc sessions run scripts manually) into a **live, autonomous dual-track factory operated by its dedicated Hermes specialist fleet** (`conductor`, `planner`, `builder`, `reviewer`), proven end-to-end by shipping a real queued ticket (`TKT-002`) with zero human code authoring and zero oracle bypasses.

---

## 2. Live Baseline Audit (Measured 2026-11-23)

### What Already Works (Verified Live)
| Subsystem | Command / Probe | Live Status |
|---|---|---|
| ICM 6-stage contracts, `CLAUDE.md`, `REVIEW.md`, fail-closed gates | `bun validate-pipeline.ts` | **17 / 17 PASS** |
| Docker cgroup isolation (`4 CPU / 8 GiB / :ro locked_evals`), counterparty oracle, Blender 5.2, UE 5.8.3, CADCraft, GPU Guardian VRAM gate, sshd `2223` | `bun validate-live-runtime.ts` | **11 / 12 PASS** |
| Unit & gate suites (`mesh-gate`, `coverage-gate`, `coverage`, `health`, `factory-sdk`) | `bun test` + `node tools/code-mode/factory-sdk.test.mjs` | **ALL PASS** |
| Local toolkits parked under `tools/` | `tools/code-mode/`, `tools/cad-factory/` (`CadQuery 2.8 + OCP 7.9`), `tools/landmark-mini/` | **Operational** |
| Hermes Gateway + Kanban SQLite engine | `hermes status`, `hermes kanban diagnostics` | **Running** (`A2A`, `api_server`, `Telegram`, `0` errors) |
| Hermes `builder` profile (`nous / stealth/missingno`) | `builder chat --oneshot -Q` | **LIVE (`BUILDER_OK`)** |
| Hermes `reviewer` profile (`anthropic / claude-sonnet-4-6`) | `reviewer chat --oneshot -Q` | **LIVE (`REVIEWER_OK`)** |

### Exact Gaps Blocking "Real Factory" Status
1. **Watchdog Daemon Is Down (`validate-live-runtime.ts` check #4 FAIL)**: `watchdog_daemon.sh` is not running and has no `systemd --user` unit to survive reboots.
2. **Hermes `conductor` Auth Broken**: `conductor` (plus `hardener`, `researcher`, `internal-researcher`, `security-reviewer`) points at `xai-oauth / grok-4-fast-non-reasoning`, which fails live with: `xAI OAuth state is missing access_token`.
3. **No Bridge Between `factory_runtime` Tickets and Hermes Kanban**:
   - `specs/tickets/board.md` has `TKT-002` in `ready` (with an existing `worktrees/TKT-002`), `TKT-003` specified, and `TKT-004` drafted.
   - `hermes kanban` has `0` tasks on an empty `default` board and no `factory-runtime` board.
   - Neither `spawn_worker.sh` nor `review-loop.ts` invokes Hermes `builder` / `reviewer` profiles yet.
4. **Dirty `main` Working Tree**: Uncommitted edits (`spawn_worker.sh`, `factory/locked_evals/routes.json`) and untracked toolkits (`tools/code-mode`, `tools/cad-factory`, `tools/landmark-mini`, `factory/skills/code-mode-orchestration.md`, `factory/archetypes/landmark-miniature.md`, `factory/slop/`) block clean `ship-ticket.sh` merges into `main`.
5. **Coverage Ledger Thin (`1/4` complete)**: Only `TKT-001` has shipped. `TKT-002` and `TKT-003` are unrun (`gap`), and `12` spatial/CAD/promote routes in `memory/coverage/COVERAGE.md` have never been exercised.

---

## 3. Completion Architecture (Minimal, Zero Bloat)

Keep the boundary clean — **no new microservices, no agent-framework rewrites, NotebookLM stays siloed**:

```text
specs/tickets/board.md (source of truth for ticket specs & locked evals)
        │
        ▼  scripts/hermes-bridge.ts (thin CLI dispatcher)
Hermes Kanban board: "factory-runtime" (SQLite state, leases, retries, logs)
        │
        ├──► conductor (triage/route/verify only — NEVER writes code)
        ├──► builder   (executes inside worktrees/<TKT_ID> ONLY; runs unit tests)
        ├──► reviewer  (diff-scoped adversarial check; emits Ship / Fix / Rethink)
        │
        ▼
factory_runtime deterministic gates (unchanged, immutable):
  1. specs/tickets/<TKT_ID>/run_evals.sh
  2. factory/locked_evals/00_smoke_oracle.sh
  3. bun .claude/scripts/review-loop.ts <TKT_ID>  -->  factory/04_proof/<TKT_ID>/proof.json
  4. scripts/ship-ticket.sh <TKT_ID>              -->  main merge + memory/ledger.md
  5. bun scripts/coverage.ts                      -->  memory/coverage/COVERAGE.md
```

**Siloed Tools (Invoked on Demand by Workers, Never Coupled to Core Control Plane)**:
- `tools/code-mode/factory-sdk.mjs` — GPU Guardian mutex, spend guard, SHA-256 receipts, contact sheets.
- `tools/cad-factory/` — local `CadQuery 2.8 + OpenCASCADE` compiler (consumes scripts drafted by siloed NotebookLM or workers).
- `spawn_spatial_stage.sh` — headless Blender 5.2 / UE 5.8.3 / `verify_artifact_gate.py` stage runner.

---

## 4. Milestones to Completion

### Milestone 1 — Clean `main` & Persistent Watchdog (`12/12` Live Green)
- [ ] **1.1**: Commit or cleanly stage the verified tooling changes on `main` (`spawn_worker.sh`, `tools/code-mode/`, `tools/cad-factory/`, `factory/skills/code-mode-orchestration.md`) and verify `git status --short` is clean (keep `memory/sarn_rodin_bench/` ignored or archived out of git).
- [ ] **1.2**: Install and start `~/.config/systemd/user/factory-watchdog.service` wrapping `/home/themachinist/factory_runtime/watchdog_daemon.sh` (`Restart=on-failure`, `RestartSec=10`).
- [ ] **1.3 Gate**: `bun validate-pipeline.ts` (`17/17 PASS`) **and** `bun validate-live-runtime.ts` (**`12/12 PASS`**).

### Milestone 2 — Repair Hermes Fleet Auth & Provision `factory-runtime` Board
- [ ] **2.1**: Fix `conductor` (and optionally `hardener`, `security-reviewer`, `researcher`): either re-authenticate `xai-oauth` (`hermes -p conductor model`) **or** repoint `conductor` to an active verified provider (`anthropic / claude-sonnet-4-6` or `nous / qwen/qwen3.8-max-0902`).
- [ ] **2.2**: Smoke-test all 4 core factory profiles with `--oneshot -Q` (`conductor`, `planner`, `builder`, `reviewer`) — **4/4 must return `OK`**.
- [ ] **2.3**: Create dedicated Hermes Kanban board `factory-runtime` (`hermes kanban boards create factory-runtime`) and set its workspace root to `/home/themachinist/factory_runtime`.

### Milestone 3 — Wire the Thin Factory-Hermes Bridge (`scripts/hermes-bridge.ts`)
- [ ] **3.1**: Implement `scripts/hermes-bridge.ts` with 3 subcommands (no daemon — `hermes-gateway.service` already runs the dispatcher):
  - `enqueue <TKT_ID>`: runs `scripts/preflight-ticket.ts <TKT_ID>`, ensures `worktrees/<TKT_ID>` exists on `feat/<TKT_ID>`, creates a Kanban task on board `factory-runtime` assigned to `builder` with a bounded prompt referencing ONLY `CLAUDE.md`, `specs/tickets/<TKT_ID>/rd.md`, `eval.md`, and allowed `in_scope` paths.
  - `verify <TKT_ID>`: runs `run_evals.sh` + `00_smoke_oracle.sh` + `review-loop.ts <TKT_ID>` and updates the Kanban card (`request-review` → `reviewer` or `request-changes` back to `builder`, max 3 rounds).
  - `ship <TKT_ID>`: requires `CONVERGED` proof, invokes `scripts/ship-ticket.sh <TKT_ID>`, marks Kanban task `complete`, and refreshes `memory/coverage/COVERAGE.md`.
- [ ] **3.2**: Update `review-loop.ts` so its adversarial reviewer supports `HERMES_REVIEWER=1` (invoking `reviewer chat --oneshot -Q` on the diff) alongside existing `claude -p` / `codex` / deterministic static fallback.
- [ ] **3.3 Gate**: Unit test proves `enqueue` refuses tickets without executable `run_evals.sh` and refuses dirty `main` before `ship`.

### Milestone 4 — The Live "Do We Have a Factory?" Test (`TKT-002` End-to-End)
*Target ticket: `TKT-002` — SCRIBE Deterministic Roster Remediation (`tools/hive-roster/remediate.ts` + `tests/unit/hive-roster.test.ts`). Small, pure Bun/Node, zero external network, strict existing `run_evals.sh`.*
- [ ] **4.1**: Reset/verify `worktrees/TKT-002` is cleanly based on `main` (no stale changes).
- [ ] **4.2**: Dispatch `TKT-002` through Hermes (`conductor` → `builder` → `reviewer`) with **zero human code edits**.
- [ ] **4.3**: Verify `builder` implements `tools/hive-roster/remediate.ts` + `tests/unit/hive-roster.test.ts` strictly inside `worktrees/TKT-002`, passes `specs/tickets/TKT-002/run_evals.sh` and `00_smoke_oracle.sh`, and commits on `feat/TKT-002`.
- [ ] **4.4**: Verify `reviewer` + `review-loop.ts` reaches `CONVERGED` within `<= 3` rounds and writes `factory/04_proof/TKT-002/proof.json`.
- [ ] **4.5**: Ship via `scripts/ship-ticket.sh TKT-002` → verify `main` has `[verified]` merge commit, `worktrees/TKT-002` is pruned, `factory/06_ship/TKT-002_shipped.md` exists, `specs/tickets/board.md` shows `TKT-002: done`, and `memory/coverage/COVERAGE.md` shows `4/4 PASS` for `TKT-002`.

### Milestone 5 — Spatial / Modular-3D Track Verification (1 Live Spatial Ticket)
- [ ] **5.1**: Promote either `TKT-004` (`landmark-miniature`) or a scoped `TKT-005` (`SARN+ Modular Assembly Contract + PART-WHEEL-01 CAD Gate`) to `ready` with executable `run_evals.sh`.
- [ ] **5.2**: Run it through `spawn_spatial_stage.sh` + `verify_artifact_gate.py` (`--ticket <ID> --route ...`) so `vram.preflight`, `mesh.gate`, `stl.gate`, and `stills.media` record real `PASS` observations in `memory/coverage/ledger.jsonl`.
- [ ] **5.3 Gate**: `memory/coverage/COVERAGE.md` shows `>= 1` complete software ticket shipped by Hermes **and** `>= 1` complete spatial-3d ticket with verified artifact receipts.

---

## 5. Final Acceptance Criteria ("We Have a Factory" Checklist)
The factory is declared **OPERATIONAL** if and only if ALL 6 checks pass simultaneously:

1. `bun validate-pipeline.ts` → **17/17 PASS**
2. `bun validate-live-runtime.ts` → **12/12 PASS** (including live `factory-watchdog.service`)
3. `conductor`, `planner`, `builder`, `reviewer` Hermes profiles → **4/4 live `--oneshot` PASS**
4. `TKT-002` built, tested, reviewed, and merged to `main` by **Hermes agents** with **zero manual code edits** and valid `factory/04_proof/TKT-002/proof.json` + `factory/06_ship/TKT-002_shipped.md`
5. `git status --short` on `main` is clean and all unit suites (`bun test`) pass after merge
6. `memory/coverage/COVERAGE.md` records `TKT-001` + `TKT-002` complete (plus Milestone 5 spatial routes once executed)

---

## 6. Explicit Non-Goals
- Do **not** build custom FastAPI agent orchestrators, A-MEM vector stores, or multi-agent frameworks outside Hermes + `factory_runtime`.
- Do **not** couple NotebookLM into the runtime loop; keep it siloed as an upstream research/CAD-script drafter feeding `tools/cad-factory/`.
- Do **not** relax permissions or assertions inside `factory/locked_evals/`.
