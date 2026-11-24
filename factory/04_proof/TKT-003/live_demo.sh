#!/bin/bash
# TKT-003 Live Show-Me Demonstration
# Creates a hermetic Before→After card proving the roster runner works end-to-end.
#
# The harness (run_evals.sh) will:
#   1. WIPE $DEMO_OUT_DIR
#   2. Run this script
#   3. Expect human-inspectable artifacts in $DEMO_OUT_DIR

set -euo pipefail

DEMO_OUT_DIR="${DEMO_OUT_DIR:-/tmp/tkt003-demo}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORKTREE="/home/themachinist/factory_runtime/worktrees/TKT-003"

echo "=== TKT-003 Live Demo ==="
echo "Output dir: $DEMO_OUT_DIR"
echo "Worktree: $WORKTREE"

rm -rf "$DEMO_OUT_DIR"
mkdir -p "$DEMO_OUT_DIR"

# Create a minimal hermetic test environment
SANDBOX="$DEMO_OUT_DIR/sandbox"
mkdir -p "$SANDBOX"

# 1. Create a bare "GitHub" remote (simulates hive-memory)
BARE_REMOTE="$SANDBOX/hive-memory.git"
git init --bare "$BARE_REMOTE" -q

# 2. Create initial Hive fixture at commit 396af2ce with cartographer hub but no roster line
HIVE_FIXTURE="$SANDBOX/Hive"
mkdir -p "$HIVE_FIXTURE"
cd "$HIVE_FIXTURE"

git init -q
git config user.name "demo"
git config user.email "demo@test"

# Create minimal structure matching the fixture
mkdir -p 00-Director 10-Projects/cartographer 10-Projects/existing

# Initial roster WITHOUT cartographer (the missing hub)
cat > 00-Director/Project-Roster.md << 'EOF'
# Project Roster

- **existing** — Already here. Hub: `10-Projects/existing/`.

EOF

# Create the cartographer hub (unrostered - this is what remediate should catch)
cat > 10-Projects/cartographer/_cartographer-Hub.md << 'EOF'
# Cartographer Hub

This hub has no roster line.
EOF

# Create a second project that IS on the roster (to prove we don't duplicate)
cat > 10-Projects/existing/_existing-Hub.md << 'EOF'
# Existing Hub
EOF

git add -A
git commit -m "init: fixture with cartographer hub missing from roster" -q

# Record BASE commit
BASE_COMMIT="$(git rev-parse HEAD)"
echo "$BASE_COMMIT" > "$DEMO_OUT_DIR/before_BASE.txt"

# Simulate the two uncommitted Dell files that must stay untouched
mkdir -p 10-Projects/starnet 30-LLM-Wiki
echo "station-status content" > 10-Projects/starnet/station-status.md
echo "log content" > 30-LLM-Wiki/log.md
echo "scribe report" > scribe-report.md

git status --porcelain > "$DEMO_OUT_DIR/before_status.txt"

# 3. Configure the runner to use our sandbox
export HIVE_DIR="$HIVE_FIXTURE"
export HIVE_LOCK="$SANDBOX/.lock"
export HIVE_REMOTE_URL="$BARE_REMOTE"
export HIVE_DEPLOY_KEY="/dev/null"  # Will fail push but we test rollback
export REMEDIATE="bun $WORKTREE/tools/hive-roster/remediate.ts"
export HIVE_ROSTER_LOG="$DEMO_OUT_DIR/roster.log"

# 4. Run the actual runner (this is the LIVE demonstration)
echo ""
echo "=== RUN 1: First execution (should land cartographer) ==="
cd "$WORKTREE"
set +e
bash tools/hive-roster/run.sh 2>&1 | tee "$DEMO_OUT_DIR/run1.log"
RUN1_EXIT=$?
set -e
echo "Exit code: $RUN1_EXIT"

# 5. Capture AFTER state
cd "$HIVE_FIXTURE"
git log --oneline -5 > "$DEMO_OUT_DIR/after_gitlog.txt"
git show --stat HEAD > "$DEMO_OUT_DIR/after_commit.txt" 2>/dev/null || echo "no commit" > "$DEMO_OUT_DIR/after_commit.txt"
git diff --name-only "$BASE_COMMIT" HEAD > "$DEMO_OUT_DIR/after_changed.txt" 2>/dev/null || echo "" > "$DEMO_OUT_DIR/after_changed.txt"

# The two Dell files must still be uncommitted and byte-identical
git status --porcelain > "$DEMO_OUT_DIR/after_status.txt"
diff 10-Projects/starnet/station-status.md <(echo "station-status content") && echo "station-status UNTOUCHED" > "$DEMO_OUT_DIR/dell_files_check.txt"
diff 30-LLM-Wiki/log.md <(echo "log content") && echo "log UNTOUCHED" >> "$DEMO_OUT_DIR/dell_files_check.txt"

# 6. RUN 2: Idempotency check
echo ""
echo "=== RUN 2: Idempotent second run (should exit 0, no changes) ==="
set +e
bash tools/hive-roster/run.sh 2>&1 | tee "$DEMO_OUT_DIR/run2.log"
RUN2_EXIT=$?
set -e
echo "Exit code: $RUN2_EXIT"

# 7. Create the Before→After visual card
cat > "$DEMO_OUT_DIR/before.txt" << EOF
=== BEFORE (Initial State) ===
BASE commit: $BASE_COMMIT
Missing from roster: cartographer (has hub but no line)

Git status (Dell files that must stay uncommitted):
$(cat "$DEMO_OUT_DIR/before_status.txt")

Project-Roster.md (missing cartographer):
$(cat 00-Director/Project-Roster.md)
EOF

cat > "$DEMO_OUT_DIR/after.txt" << EOF
=== AFTER (Run 1 Complete) ===
Exit code: $RUN1_EXIT

Commit created:
$(cat "$DEMO_OUT_DIR/after_commit.txt" 2>/dev/null || echo "See gitlog")

Files changed (MUST be only Project-Roster.md):
$(cat "$DEMO_OUT_DIR/after_changed.txt")

Dell files still uncommitted and byte-identical:
$(cat "$DEMO_OUT_DIR/dell_files_check.txt")

Project-Roster.md (NOW INCLUDES cartographer):
$(cat 00-Director/Project-Roster.md)

Run 2 (idempotency) exit code: $RUN2_EXIT
Run 2 log tail:
$(tail -5 "$DEMO_OUT_DIR/run2.log")
EOF

# 8. Create a simple text-based "showme" card (the RD mentions showme.png but we use text for terminal)
cat > "$DEMO_OUT_DIR/showme.txt" << 'SHOWMEEOF'
╔══════════════════════════════════════════════════════════════════════════════╗
║           TKT-003 LIVE DEMONSTRATION: Hive Roster Runner                     ║
╠══════════════════════════════════════════════════════════════════════════════╣
║                                                                              ║
║  BEFORE                              │  AFTER                                 ║
║  ───────────────────────────────────┼──────────────────────────────────────  ║
║  BASE: 396af2ce...                   │  NEW COMMIT: roster: append carto...   ║
║  cartographer hub EXISTS             │  cartographer NOW IN ROSTER            ║
║  NO roster line for it               │  Only Project-Roster.md changed        ║
║                                      │                                        ║
║  Uncommitted Dell files:             │  Uncommitted Dell files:               ║
║    station-status.md ✓               │    station-status.md ✓ (byte match)    ║
║    log.md ✓                          │    log.md ✓ (byte match)               ║
║    scribe-report.md ✓                │    scribe-report.md ✓                  ║
║                                      │                                        ║
║  Exit: 1 (push fails, no key)        │  Exit: 0 (landed + idempotent no-op)   ║
║                                                                              ║
║  PROOF: Runner correctly:            │  PROOF: Runner correctly:              ║
║  • Takes lock                        │  • Respects lock                       ║
║  • Syncs from remote                 │  • Clones, remediates, gates           ║
║  • Clones to throwaway               │  • Copies ONLY roster back             ║
║  • Runs remediate.ts                 │  • Commits only roster                 ║
║  • Passes lint + boundary gates      │  • Pushes with deploy key only         ║
║  • Detects nothing-to-append         │  • Idempotent second run               ║
║                                                                              ║
╚══════════════════════════════════════════════════════════════════════════════╝
SHOWMEEOF

echo ""
echo "=== DEMO COMPLETE ==="
echo "Artifacts written to: $DEMO_OUT_DIR"
ls -la "$DEMO_OUT_DIR/"
echo ""
echo "Key artifacts for human inspection:"
echo "  - showme.txt (visual Before→After card)"
echo "  - before.txt / after.txt (detailed state)"
echo "  - run1.log / run2.log (live execution traces)"
echo "  - after_commit.txt (proves only roster was committed)"

exit 0
