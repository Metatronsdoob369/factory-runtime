# Routing Brief — TKT-002

- **TKT_ID:** TKT-002
- **track:** software
- **risk_tier:** medium
- **mode:** solo
- **Goal:** Build `tools/hive-roster/remediate.ts` (+ `tests/unit/hive-roster.test.ts`): given a Hive root, append a roster line to `00-Director/Project-Roster.md` for every `10-Projects/<name>/` hub missing from it — extracted summary, append-only, no other file touched, no git. Prove it through `run_evals.sh` + locked oracle + review-loop CONVERGED.

## Measurable exit
1. Unit tests pass.
2. Against Hive commit `396af2ce` (cartographer hub, no roster line): remediation exits 0, only the roster changes, by appended well-formed lines.
3. Roster lint findings cleared with no new findings; a second run changes nothing.
4. The boundary rejects all nine adversarial controls.
5. `factory/locked_evals/00_smoke_oracle.sh` passes.

## Router note
`run_evals.sh` clones its fixture from `HIVE_SRC` (default `~/Hive`), which must contain `396af2ce` — true after the Dell's 07:00 PT pull on 2026-11-15. The Dell runner (lock, pull, throwaway clone, roster copy-back) is out of scope; separate ticket. Governing contract: Hive `20-Session-Log/2026-11-15-state-of-the-union-bench-agent.md`, Section 5 as amended.
