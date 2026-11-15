#!/usr/bin/env bash
# TKT-002 executable ticket gate — SCRIBE roster remediation, fail closed.
# Every check runs in throwaway Hive clones pinned to FIXTURE_REF; HIVE_SRC is only read, never written.
set -euo pipefail

HIVE_SRC="${HIVE_SRC:-$HOME/Hive}"
FIXTURE_REF="${FIXTURE_REF:-396af2ce7978c55748f540c9773f41110c6fdce3}"
REMEDIATE="${REMEDIATE:-bun tools/hive-roster/remediate.ts}"
ROSTER="00-Director/Project-Roster.md"
MISSING="has a hub but no line in Project-Roster.md"

read -r -a remediate_cmd <<< "${REMEDIATE}"
work="$(mktemp -d)"
trap 'rm -rf "${work}"' EXIT

fail() { echo "[TKT-002 FAIL] $*" >&2; exit 1; }

# Clone at the fixture, push disabled, carrying the uncommitted files the Dell always has.
fixture() {
  git clone -q "${HIVE_SRC}" "$1"
  git -C "$1" checkout -q --detach "${FIXTURE_REF}"
  git -C "$1" remote set-url --push origin /nonexistent/push-disabled
  echo "simulated starnet-sync rewrite" >> "$1/10-Projects/starnet/station-status.md"
  printf '\n## [eval] scribe | simulated uncommitted line\n' >> "$1/30-LLM-Wiki/log.md"
}

# "<hash> <path>" for every path differing from the fixture commit: committed, staged, unstaged, untracked.
state() {
  ( cd "$1"
    { git diff --name-only "${FIXTURE_REF}"; git ls-files --others --exclude-standard; } | sort -u |
      while IFS= read -r f; do
        printf '%s %s\n' "$( [ -e "$f" ] && git hash-object -- "$f" || echo deleted )" "$f"
      done | sort )
}

# Agent-fixable lint findings (links, wiki, hubs), one per line.
findings() {
  { HIVE="$1" python3 "$1/00-Director/scripts/hive-lint.py" --check || true; } | python3 -c '
import sys
on = False
for line in sys.stdin:
    if line.startswith("## "):
        on = line.startswith(("## Dead links", "## Wiki schema", "## Hubs"))
    elif on and line.startswith("- ") and line.strip() != "- clean":
        print(line.rstrip())
' | sort -u
}

# The boundary: relative to the starting state, only the roster changed, and only by appended
# well-formed lines for hubs that exist and were not already on the roster.
guard() {
  local dir="$1" before="$2" changed
  changed="$(comm -3 "${before}" <(state "${dir}") | sed 's/^[[:space:]]*//' | cut -d' ' -f2- | sort -u)"
  if [[ "${changed}" != "${ROSTER}" ]]; then
    echo "changed paths: ${changed:-<none>}" >&2
    return 1
  fi
  git -C "${dir}" show "${FIXTURE_REF}:${ROSTER}" > "${dir}.roster-before"
  python3 - "${dir}.roster-before" "${dir}" "${ROSTER}" <<'PY'
import os, re, sys
before_path, hive, roster = sys.argv[1:4]
before = open(before_path).read().splitlines()
after = open(os.path.join(hive, roster)).read().splitlines()
if after[:len(before)] != before:
    sys.exit("roster: an existing line was changed or removed (append-only)")
added = [l for l in after[len(before):] if l.strip()]
if not added:
    sys.exit("roster: nothing appended")
line_re = re.compile(r"^- \*\*([A-Za-z0-9][A-Za-z0-9._-]*)\*\* — (\S.{0,299}) Hub: `10-Projects/\1/`\.$")
known = "\n".join(before).lower()
for l in added:
    m = line_re.match(l)
    if not m:
        sys.exit(f"roster: malformed line: {l[:120]}")
    name = m.group(1)
    if not os.path.isfile(os.path.join(hive, "10-Projects", name, f"_{name}-Hub.md")):
        sys.exit(f"roster: no hub for {name}")
    if name.lower() in known:
        sys.exit(f"roster: {name} is already on the roster")
    known += "\n" + name.lower()
PY
}

echo "[TKT-002] Check 0: unit tests"
[[ -f tests/unit/hive-roster.test.ts ]] || fail "tests/unit/hive-roster.test.ts missing"
bun test ./tests/unit/hive-roster.test.ts

echo "[TKT-002] Check 1: fixture still shows cartographer missing from the roster"
run="${work}/run"
fixture "${run}"
findings "${run}" > "${work}/findings.before"
grep -qxF -- "- \`cartographer\` ${MISSING}" "${work}/findings.before" \
  || fail "fixture ${FIXTURE_REF} does not show cartographer missing; eval would be vacuous"
state "${run}" > "${work}/state.before"

echo "[TKT-002] Check 2: remediation exits 0"
"${remediate_cmd[@]}" "${run}" || fail "remediation exited non-zero"

echo "[TKT-002] Check 3: diff boundary (only ${ROSTER}, append-only, well-formed)"
guard "${run}" "${work}/state.before" || fail "diff boundary"

echo "[TKT-002] Check 4: roster findings cleared, no new findings"
findings "${run}" > "${work}/findings.after"
if grep -F -- "${MISSING}" "${work}/findings.after"; then fail "unrostered hubs remain"; fi
new="$(comm -13 "${work}/findings.before" "${work}/findings.after")"
[[ -z "${new}" ]] || fail "new lint findings: ${new}"

echo "[TKT-002] Check 5: a second run changes nothing"
state "${run}" > "${work}/state.mid"
"${remediate_cmd[@]}" "${run}" || fail "second run exited non-zero"
[[ "$(state "${run}")" == "$(cat "${work}/state.mid")" ]] || fail "second run changed files"

echo "[TKT-002] Check 6: the boundary rejects bad remediations"
append_ok()        { printf -- '- **cartographer** — capability oracle MCP. Hub: `10-Projects/cartographer/`.\n' >> "$1/${ROSTER}"; }
neg_noop()         { :; }
neg_hub_edit()     { append_ok "$1"; echo "edited" >> "$1/10-Projects/cartographer/_cartographer-Hub.md"; }
neg_rewrite()      { append_ok "$1"; sed -i.bak '5s/$/ (edited)/' "$1/${ROSTER}"; rm -f "$1/${ROSTER}.bak"; }
neg_ghost()        { printf -- '- **no-such-project** — ghost. Hub: `10-Projects/no-such-project/`.\n' >> "$1/${ROSTER}"; }
neg_freeform()     { echo "cartographer is a capability oracle" >> "$1/${ROSTER}"; }
neg_duplicate()    { append_ok "$1"; append_ok "$1"; }
neg_new_file()     { append_ok "$1"; echo "x" > "$1/00-Director/notes.md"; }
neg_dirty_file()   { append_ok "$1"; echo "## [eval] extra" >> "$1/30-LLM-Wiki/log.md"; }
neg_commit_other() { append_ok "$1"; echo "y" >> "$1/10-Projects/starnet/_starnet-Hub.md"
                     git -C "$1" -c user.name=eval -c user.email=eval@local commit -qam "eval"; }
for neg in noop hub_edit rewrite ghost freeform duplicate new_file dirty_file commit_other; do
  dir="${work}/neg-${neg}"
  fixture "${dir}"
  state "${dir}" > "${dir}.before"
  "neg_${neg}" "${dir}"
  if guard "${dir}" "${dir}.before" 2>/dev/null; then fail "boundary accepted a bad remediation: ${neg}"; fi
  echo "  rejected: ${neg}"
done

echo "[TKT-002] All eval.md checks passed."
