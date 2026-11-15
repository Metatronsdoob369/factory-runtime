---
ticket_id: TKT-002
track: software
risk_tier: medium
status: specified
in_scope:
  - tools/hive-roster/remediate.ts
  - tests/unit/hive-roster.test.ts
non_goals:
  - specs/tickets
  - factory/locked_evals
  - CLAUDE.md
  - REVIEW.md
  - .claude/scripts
  - factory/01_routing
  - factory/06_ship
objective: Append a roster line to Hive's 00-Director/Project-Roster.md for every 10-Projects hub missing from it — deterministically, append-only, touching no other file.
---

# Requirements Document (RD) — TKT-002: SCRIBE Deterministic Roster Remediation

## 1. Objective
`hive-lint.py` reports "`<name>` has a hub but no line in Project-Roster.md" for project folders the roster does not mention. SCRIBE can only describe that finding today. This ticket builds the program that fixes it: `tools/hive-roster/remediate.ts`, run as `bun tools/hive-roster/remediate.ts <hive-root>`.

Governing contract: Hive `20-Session-Log/2026-11-15-state-of-the-union-bench-agent.md` — memo Section 5 as amended 2026-11-15 05:55 CT.

## 2. Architectural Boundaries & Non-Goals
* **Allowed Paths:**
  - `tools/hive-roster/remediate.ts`
  - `tests/unit/hive-roster.test.ts`
* **Explicit Non-Goals (DO NOT TOUCH):**
  - `specs/tickets/*`, including this ticket's `run_evals.sh`.
  - `factory/locked_evals/*`, `factory/01_routing/` through `factory/06_ship/`, root `CLAUDE.md`, `REVIEW.md`, `.claude/scripts/*`.
  - The Dell runner (flock on `~/starnet-tools/hive-loop/.lock`, `git pull --ff-only`, throwaway clone, copy-back of the roster only). Separate ticket.
  - No git commands, no network, no dependencies beyond Bun/Node built-ins.

## 3. Detailed Technical Requirements
1. **Input.** Exactly one argument: the Hive root. A missing or extra argument, or a root without `00-Director/Project-Roster.md`, exits 2 with a usage message and writes nothing. There is no default path; never fall back to `~/Hive`.
2. **Which projects.** The same rule `hive-lint.py` uses: each directory `10-Projects/<name>/` (skip names starting with `_` or `.`) that contains `_<name>-Hub.md`, where the roster text contains neither `10-Projects/<name>/` nor `<name>` (case-insensitive). Process them in sorted order.
3. **Line format.** The roster is a bulleted list, not a table. One line per project, exactly:
   ```
   - **<name>** — <summary> Hub: `10-Projects/<name>/`.
   ```
   `<name>` is the folder name, unchanged (case included).
4. **Summary — extracted, never generated.** From `_<name>-Hub.md`, take the first line that is not blank, a heading (`#`), a list item, a table row (`|`), a code fence, a blockquote (`>`), or an HTML comment. Keep its text up to and including the first sentence end (`. ` or end of line), collapse whitespace, and cap at 200 characters (cut at a word boundary, end with `…`). It must end with `.` or `…`. If no such line exists, use `See hub.`
   Example, cartographer at Hive commit `396af2ce`:
   ```
   - **cartographer** — Rule-tiered AST and `sqlite-vec` capability oracle for autonomous agent workflows. Hub: `10-Projects/cartographer/`.
   ```
5. **Append only.** New lines go after the file's existing last line. The roster currently ends with a blank line; leave it where it is — never insert above it. Never change, reorder, or remove an existing line. Write the complete new content to a temp file in `00-Director/`, then rename it over the roster.
6. **Idempotent.** With nothing missing, write nothing and exit 0.
7. **Exit codes & output.** Exit 0 on success, including the no-op. Print `appended: <name>` per line added, or `nothing to append`. Any I/O error exits non-zero with no partial write.

## 4. Unit Tests (`tests/unit/hive-roster.test.ts`)
Build throwaway Hive trees in a temp directory. Cover: a missing project appended in the exact format; a project already listed by path or by bare name skipped; a folder without `_<name>-Hub.md` skipped; a `_`-prefixed folder skipped; the summary rules (heading skip, sentence cut, 200-character cap, `See hub.` fallback); existing lines byte-identical after a run; a second run writes nothing; usage errors exit 2 and write nothing.
