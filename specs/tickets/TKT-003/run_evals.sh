#!/usr/bin/env bash
# TKT-003 executable ticket gate — Dell Hive roster runner, fail closed.
# Hermetic: per scenario, a local bare repo stands in for GitHub and a clone of it for ~/Hive.
# HIVE_SRC is only read. Nothing here touches the network, ~/Hive, the real lock, or the deploy key.
set -euo pipefail

HIVE_SRC="${HIVE_SRC:-$HOME/Hive}"
FIXTURE_REF="${FIXTURE_REF:-396af2ce7978c55748f540c9773f41110c6fdce3}"
RUNNER="$(pwd)/tools/hive-roster/run.sh"
ROSTER="00-Director/Project-Roster.md"
MISSING="has a hub but no line in Project-Roster.md"

work="$(mktemp -d)"
trap 'rm -rf "${work}"' EXIT
export GIT_AUTHOR_NAME=eval GIT_AUTHOR_EMAIL=eval@local GIT_COMMITTER_NAME=eval GIT_COMMITTER_EMAIL=eval@local
runs=0
rc=0
last_out=""

fail() {
  echo "[TKT-003 FAIL] $*" >&2
  if [[ -n "${last_out}" && -f "${last_out}" ]]; then sed 's/^/  runner: /' "${last_out}" >&2; fi
  exit 1
}

# A scenario: github.git (GitHub, main at the fixture); decoy.git (empty, set as ~/Hive's origin);
# hive (~/Hive, carrying the uncommitted files the Dell always has).
world() {
  local w="${work}/$1"
  mkdir -p "${w}"
  git clone -q --bare "${work}/src.git" "${w}/github.git"
  git -C "${w}/github.git" update-ref refs/heads/main "${FIXTURE_REF}"
  git -C "${w}/github.git" symbolic-ref HEAD refs/heads/main
  git init -q --bare "${w}/decoy.git"
  git clone -q -b main "${w}/github.git" "${w}/hive"
  git -C "${w}/hive" remote set-url origin "${w}/decoy.git"
  echo "simulated starnet-sync rewrite" >> "${w}/hive/10-Projects/starnet/station-status.md"
  printf '\n## [eval] scribe | simulated uncommitted line\n' >> "${w}/hive/30-LLM-Wiki/log.md"
}

# run <scenario> [VAR=value ...] — sets rc; output in last_out.
run() {
  local w="${work}/$1"
  shift
  runs=$((runs + 1))
  last_out="${w}/out.${runs}"
  set +e
  env HIVE_DIR="${w}/hive" HIVE_LOCK="${w}/lock" HIVE_REMOTE_URL="${w}/github.git" \
    HIVE_DEPLOY_KEY="${w}/no-key" HIVE_ROSTER_LOG="${w}/roster.log" "$@" \
    bash "${RUNNER}" > "${last_out}" 2>&1 8>&-
  rc=$?
  set -e
}

# Everything a refusing runner must leave alone in ~/Hive: HEAD, branch, uncommitted paths, roster, index.
snap() {
  ( cd "$1"
    git rev-parse HEAD
    git symbolic-ref -q HEAD || echo detached
    { git diff --name-only HEAD; git ls-files --others --exclude-standard; } | sort -u |
      while IFS= read -r f; do
        printf '%s %s\n' "$( [ -e "$f" ] && git hash-object -- "$f" || echo deleted )" "$f"
      done
    git hash-object -- "${ROSTER}"
    echo "staged: $(git diff --cached --name-only | tr '\n' ' ')" )
}

refs() { git -C "$1" for-each-ref --format='%(objectname) %(refname)'; }

# Agent-fixable lint findings (links, wiki, hubs), one per line — as TKT-002 run_evals.sh.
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

# A commit lands on GitHub that ~/Hive does not have yet.
upstream_commit() {
  local w="${work}/$1"
  git clone -q "${w}/github.git" "${w}/upstream"
  echo "upstream change" > "${w}/upstream/20-Session-Log/eval-upstream.md"
  git -C "${w}/upstream" add -- 20-Session-Log/eval-upstream.md
  git -C "${w}/upstream" commit -qm "eval: upstream change"
  git -C "${w}/upstream" push -q origin HEAD:main
  rm -rf "${w}/upstream"
}

# A commit in ~/Hive that GitHub does not have.
local_commit() {
  local h="${work}/$1/hive"
  echo "local only" > "${h}/20-Session-Log/eval-local.md"
  git -C "${h}" add -- 20-Session-Log/eval-local.md
  git -C "${h}" commit -qm "eval: local only" -- 20-Session-Log/eval-local.md
}

# expect_untouched <scenario> <rc> [VAR=value ...] — the runner exits <rc>; GitHub, ~/Hive and the decoy are as found.
expect_untouched() {
  local s="$1" want="$2" g_before h_before
  shift 2
  g_before="$(refs "${work}/${s}/github.git")"
  h_before="$(snap "${work}/${s}/hive")"
  run "${s}" "$@"
  [[ ${rc} -eq ${want} ]] || fail "${s}: runner exited ${rc}, expected ${want}"
  [[ "$(refs "${work}/${s}/github.git")" == "${g_before}" ]] || fail "${s}: GitHub changed"
  [[ "$(snap "${work}/${s}/hive")" == "${h_before}" ]] || fail "${s}: ~/Hive changed"
  [[ -z "$(refs "${work}/${s}/decoy.git")" ]] || fail "${s}: runner used ~/Hive's origin remote"
}

# check_pushed <scenario> <parent> — GitHub's main is one commit past <parent>, touching only the roster,
# by appended well-formed lines naming exactly cartographer.
check_pushed() {
  local g="${work}/$1/github.git" parent="$2" tip
  tip="$(git -C "${g}" rev-parse main)"
  [[ "$(git -C "${g}" rev-parse "${tip}^")" == "${parent}" ]] || fail "$1: GitHub main is not one commit past ${parent:0:8}"
  [[ "$(git -C "${g}" diff --name-only "${parent}" "${tip}")" == "${ROSTER}" ]] || fail "$1: pushed commit touches more than the roster"
  git -C "${g}" show "${parent}:${ROSTER}" > "${work}/$1.roster-before"
  git -C "${g}" show "${tip}:${ROSTER}" > "${work}/$1.roster-after"
  python3 - "${work}/$1.roster-before" "${work}/$1.roster-after" <<'PY' || fail "$1: pushed roster is not a valid append"
import re, sys
before = open(sys.argv[1]).read().splitlines()
after = open(sys.argv[2]).read().splitlines()
if after[:len(before)] != before:
    sys.exit("an existing roster line was changed or removed")
line_re = re.compile(r"^- \*\*([A-Za-z0-9][A-Za-z0-9._-]*)\*\* — (\S.{0,299}) Hub: `10-Projects/\1/`\.$")
names = []
for l in (l for l in after[len(before):] if l.strip()):
    m = line_re.match(l)
    if not m:
        sys.exit(f"malformed line: {l[:120]}")
    names.append(m.group(1))
if names != ["cartographer"]:
    sys.exit(f"appended {names}, expected ['cartographer']")
PY
}

echo "[TKT-003] Check 0: prerequisites, units, unit tests"
[[ -f tools/hive-roster/remediate.ts ]] || fail "tools/hive-roster/remediate.ts missing — TKT-002 must be on main first"
for f in tools/hive-roster/run.sh tools/hive-roster/guard.ts tools/hive-roster/hive-roster.service \
         tools/hive-roster/hive-roster.timer tests/unit/hive-roster-guard.test.ts; do
  [[ -f "${f}" ]] || fail "${f} missing"
done
bash -n "${RUNNER}" || fail "run.sh does not parse"
bun test ./tests/unit/hive-roster-guard.test.ts
grep -qxF 'Type=oneshot' tools/hive-roster/hive-roster.service || fail "service: Type=oneshot missing"
grep -qxF 'ExecStart=/bin/bash %h/factory_runtime/tools/hive-roster/run.sh' tools/hive-roster/hive-roster.service \
  || fail "service: ExecStart line missing"
for want in 'OnCalendar=*-*-* 07:15' 'Persistent=true' 'WantedBy=timers.target'; do
  grep -qxF "${want}" tools/hive-roster/hive-roster.timer || fail "timer: ${want} missing"
done
if grep -nE -- '--force|reset --hard|git[^#]*[[:space:]](stash|clean)([[:space:]]|$)|checkout -- \.' "${RUNNER}"; then
  fail "run.sh uses a forbidden git form (RD §2)"
fi

git clone -q --bare "${HIVE_SRC}" "${work}/src.git"
git -C "${work}/src.git" cat-file -e "${FIXTURE_REF}^{commit}" 2>/dev/null \
  || fail "HIVE_SRC (${HIVE_SRC}) lacks ${FIXTURE_REF}; point HIVE_SRC at a clone that has it"

echo "[TKT-003] Check 1: fixture shows cartographer missing from the roster"
world fixture
findings "${work}/fixture/hive" > "${work}/findings.fixture"
grep -qxF -- "- \`cartographer\` ${MISSING}" "${work}/findings.fixture" \
  || fail "fixture ${FIXTURE_REF} does not show cartographer missing; eval would be vacuous"

echo "[TKT-003] Check 2: fast-forwards, then lands the roster line on GitHub"
world ok
upstream_commit ok
up="$(git -C "${work}/ok/github.git" rev-parse main)"
h="${work}/ok/hive"
dirty_before="$(cd "${h}" && git hash-object 10-Projects/starnet/station-status.md 30-LLM-Wiki/log.md)"
run ok
[[ ${rc} -eq 0 ]] || fail "runner exited ${rc}"
check_pushed ok "${up}"
[[ "$(git -C "${h}" rev-parse HEAD)" == "$(git -C "${work}/ok/github.git" rev-parse main)" ]] || fail "~/Hive HEAD is not GitHub's main"
[[ "$(git -C "${h}" rev-parse refs/remotes/origin/main)" == "$(git -C "${h}" rev-parse HEAD)" ]] || fail "origin/main not updated after the push"
[[ "$(cd "${h}" && git hash-object 10-Projects/starnet/station-status.md 30-LLM-Wiki/log.md)" == "${dirty_before}" ]] \
  || fail "uncommitted files changed"
[[ "$(git -C "${h}" status --porcelain | sort)" == "$(printf ' M 10-Projects/starnet/station-status.md\n M 30-LLM-Wiki/log.md')" ]] \
  || fail "unexpected working-tree state: $(git -C "${h}" status --porcelain | tr '\n' ';')"
[[ -z "$(refs "${work}/ok/decoy.git")" ]] || fail "runner used ~/Hive's origin remote"
[[ "$(git -C "${h}" remote)" == "origin" && "$(git -C "${h}" remote get-url origin)" == "${work}/ok/decoy.git" ]] \
  || fail "runner changed ~/Hive's remotes"

echo "[TKT-003] Check 3: a second run lands nothing"
expect_untouched ok 0

echo "[TKT-003] Check 4: lock held → exit 0, nothing touched"
world lock
exec 8>"${work}/lock/lock"
flock -n 8 || fail "could not take the eval's lock"
expect_untouched lock 0
exec 8>&-

echo "[TKT-003] Check 5: refusals leave GitHub and ~/Hive as found"
world diverged
upstream_commit diverged
local_commit diverged
expect_untouched diverged 1
echo "  refused: not a fast-forward"
world ahead
local_commit ahead
expect_untouched ahead 1
echo "  refused: local commits GitHub lacks"
world dirty_roster
echo "uncommitted roster edit" >> "${work}/dirty_roster/hive/${ROSTER}"
expect_untouched dirty_roster 1
echo "  refused: roster already modified"
world branch
git -C "${work}/branch/hive" checkout -q -b not-main
expect_untouched branch 1
echo "  refused: not on main"
world nokey
expect_untouched nokey 2 HIVE_REMOTE_URL=git@github.invalid:eval/none.git HIVE_DEPLOY_KEY="${work}/nokey/missing"
echo "  refused: SSH remote without the deploy key (exit 2)"

echo "[TKT-003] Check 6: an SSH remote is reached with the deploy key only"
world cred
mkdir -p "${work}/bin"
cat > "${work}/bin/ssh" <<EOF
#!/bin/sh
printf '%s\n' "\$@" >> "${work}/ssh-args"
exit 255
EOF
chmod +x "${work}/bin/ssh"
: > "${work}/cred/key"
chmod 600 "${work}/cred/key"
expect_untouched cred 1 PATH="${work}/bin:${PATH}" \
  HIVE_REMOTE_URL=ssh://git@github.invalid/eval/none.git HIVE_DEPLOY_KEY="${work}/cred/key"
[[ -f "${work}/ssh-args" ]] || fail "runner never reached the remote over ssh"
for want in -i "${work}/cred/key" IdentitiesOnly=yes IdentityAgent=none BatchMode=yes; do
  grep -qxF -- "${want}" "${work}/ssh-args" || fail "ssh was not called with ${want}"
done

echo "[TKT-003] Check 7: gates reject bad remediations; nothing reaches ~/Hive or GitHub"
cat > "${work}/standin.sh" <<'EOF'
#!/usr/bin/env bash
# Deliberately bad remediations. Usage: standin.sh <mode> <hive-clone>
set -e
mode="$1"; h="$2"; R="${h}/00-Director/Project-Roster.md"
ok() { printf -- '- **cartographer** — capability oracle MCP. Hub: `10-Projects/cartographer/`.\n' >> "${R}"; }
case "${mode}" in
  noop)         : ;;
  crash)        ok; exit 3 ;;
  hub_edit)     ok; echo "edited" >> "${h}/10-Projects/cartographer/_cartographer-Hub.md" ;;
  rewrite)      ok; sed -i '5s/$/ (edited)/' "${R}" ;;
  ghost)        printf -- '- **no-such-project** — ghost. Hub: `10-Projects/no-such-project/`.\n' >> "${R}" ;;
  freeform)     echo "cartographer is a capability oracle" >> "${R}" ;;
  duplicate)    ok; ok ;;
  new_file)     ok; echo "x" > "${h}/00-Director/notes.md" ;;
  commit_other) ok; echo "y" >> "${h}/10-Projects/starnet/_starnet-Hub.md"
                git -C "${h}" -c user.name=eval -c user.email=eval@local commit -qam "eval" ;;
  dead_link)    printf -- '- **cartographer** — capability oracle, see [[no-such-concept-tkt003]]. Hub: `10-Projects/cartographer/`.\n' >> "${R}" ;;
  *)            echo "unknown mode ${mode}" >&2; exit 64 ;;
esac
EOF
chmod +x "${work}/standin.sh"
for mode in noop crash hub_edit rewrite ghost freeform duplicate new_file commit_other dead_link; do
  world "neg-${mode}"
  expect_untouched "neg-${mode}" 1 REMEDIATE="${work}/standin.sh ${mode}"
  echo "  rejected: ${mode}"
done

echo "[TKT-003] Check 8: a rejected push is rolled back; the next run lands"
world reject
hook="${work}/reject/github.git/hooks/pre-receive"
printf '#!/bin/sh\ntouch "%s"\necho "eval: push rejected" >&2\nexit 1\n' "${work}/reject/push-attempted" > "${hook}"
chmod +x "${hook}"
expect_untouched reject 1
[[ -f "${work}/reject/push-attempted" ]] || fail "reject: runner never attempted the push"
[[ "$(git -C "${work}/reject/hive" rev-parse refs/remotes/origin/main)" == "${FIXTURE_REF}" ]] \
  || fail "reject: origin/main moved without a push"
rm "${hook}"
run reject
[[ ${rc} -eq 0 ]] || fail "reject: the run after the rejection exited ${rc}"
check_pushed reject "${FIXTURE_REF}"

echo "[TKT-003] All eval.md checks passed."
