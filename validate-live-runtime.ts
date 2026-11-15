#!/usr/bin/env bun
/**
 * Enterprise Agentic Software & Spatial-Media Factory — End-to-End Pipeline Validator
 * File: validate-pipeline.ts
 *
 * Performs BOTH static contract checks AND live counterparty runtime verification:
 *   1. ICM 6-stage contracts (01_routing..06_ship) + memory stores
 *   2. Root CLAUDE.md & REVIEW.md convergence/severity/layer laws
 *   3. Host POSIX 555/444 permissions + .claude/settings.json deny rules on locked_evals
 *   4. Live Watchdog daemon process (/proc/<pid>/cmdline) + heartbeat log
 *   5. Live Docker sandbox + Git worktree isolation + cgroup (4 CPU / 8 GiB / no-new-privileges) + :ro tamper block
 *   6. Counterparty negative & positive proof:
 *        - Negative: proves 00_smoke_oracle.sh REJECTS a real src/ui -> src/repositories violation
 *        - Positive: proves review-loop.ts converges a valid src/services commit and emits proof.json + scorecard
 *   7. Spatial-3D ICM bridge & live VRAM gate (Blender 5.2, UE 5.8.3, CADCraft, verify_artifact_gate.py)
 *
 * All temporary probe containers/worktrees/branches are cleaned up in a finally{} block.
 */

import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { assertFactoryRoot } from './scripts/lib/factory-root.ts';

interface CheckResult {
  criterion: string;
  passed: boolean;
  evidence: string;
}

const ROOT = assertFactoryRoot();
const results: CheckResult[] = [];

function record(criterion: string, passed: boolean, evidence: string): void {
  results.push({ criterion, passed, evidence });
}

function run(cmd: string, args: string[], cwd: string = ROOT) {
  return spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout: 120_000 });
}

console.log("==========================================================================");
console.log("   ICM ENTERPRISE SOFTWARE & SPATIAL FACTORY — LIVE PIPELINE VALIDATION   ");
console.log("==========================================================================\n");

// 1. ICM 6-Stage Hierarchy & Non-Empty Stage Contracts
{
  const stages = ['01_routing', '02_spec', '03_build', '04_proof', '05_review', '06_ship'];
  const missingOrEmpty = stages.filter((s) => {
    const p = path.join(ROOT, 'factory', s, 'context.md');
    return !fs.existsSync(p) || fs.statSync(p).size < 150;
  });
  const memOk =
    fs.existsSync(path.join(ROOT, 'memory/preferences.md')) &&
    fs.existsSync(path.join(ROOT, 'memory/bookmarks.json')) &&
    fs.existsSync(path.join(ROOT, 'memory/ledger.md'));

  record(
    '1. ICM 6-Stage Contracts & Memory',
    missingOrEmpty.length === 0 && memOk,
    missingOrEmpty.length === 0 && memOk
      ? '01_routing..06_ship context.md contracts populated; memory/{preferences,bookmarks,ledger} present'
      : `Incomplete stages (${missingOrEmpty.join(', ')}) or missing memory files`
  );
}

// 2. REVIEW.md & review-loop.ts Convergence Architecture
{
  const reviewMdPath = path.join(ROOT, 'REVIEW.md');
  const loopTsPath = path.join(ROOT, '.claude/scripts/review-loop.ts');
  const autoLoopPath = path.join(ROOT, '.claude/scripts/auto-loop.ts');

  const reviewMd = fs.existsSync(reviewMdPath) ? fs.readFileSync(reviewMdPath, 'utf8') : '';
  const loopTs = fs.existsSync(loopTsPath) ? fs.readFileSync(loopTsPath, 'utf8') : '';

  const hasSeverities =
    /CRITICAL/.test(reviewMd) &&
    /REGRESSION/.test(reviewMd) &&
    /NIT/.test(reviewMd) &&
    /PRE_EXISTING/.test(reviewMd);
  const hasRoundCap = /Maximum\s+\*?\*?3\*?\*?/i.test(reviewMd) && /maxRounds\s*\?\?\s*3/.test(loopTs);
  const hasDiffOnly = /HEAD~1\.\.HEAD/.test(loopTs) && /Diff-Only Scope/i.test(reviewMd);
  const shellSafe = /spawnSync/.test(loopTs) && !/execSync\(`claude/.test(loopTs);
  const hasAutoLoop = fs.existsSync(autoLoopPath);

  const ok = hasSeverities && hasRoundCap && hasDiffOnly && shellSafe && hasAutoLoop;
  record(
    '2. Review & Convergence Engine',
    ok,
    ok
      ? '4 severities, 3-round cap, Round 2+ diff-only (HEAD~1..HEAD), spawnSync shell-safe, auto-loop.ts present'
      : 'REVIEW.md or review-loop.ts missing required convergence/security invariants'
  );
}

// 3. Host POSIX Permissions & Settings Guard on factory/locked_evals
{
  const lockedDir = path.join(ROOT, 'factory/locked_evals');
  const oracleFile = path.join(lockedDir, '00_smoke_oracle.sh');
  const settingsFile = path.join(ROOT, '.claude/settings.json');

  let dirMode = 0;
  let fileMode = 0;
  let denyConfigured = false;

  if (fs.existsSync(lockedDir) && fs.existsSync(oracleFile)) {
    dirMode = fs.statSync(lockedDir).mode & 0o777;
    fileMode = fs.statSync(oracleFile).mode & 0o777;
  }
  if (fs.existsSync(settingsFile)) {
    const raw = fs.readFileSync(settingsFile, 'utf8');
    denyConfigured = /Edit\(factory\/locked_evals\/\*\*\)/.test(raw) && /Write\(factory\/locked_evals\/\*\*\)/.test(raw);
  }

  const hostReadOnly = (dirMode & 0o222) === 0 && (fileMode & 0o222) === 0;
  record(
    '3. Locked Evals Host & Agent Guard',
    hostReadOnly && denyConfigured,
    `dir=0${dirMode.toString(8)}, oracle=0${fileMode.toString(8)}, settingsDeny=${denyConfigured}`
  );
}

// 4. Live Watchdog Daemon Process & Heartbeat Verification
{
  const pidPath = path.join(ROOT, 'watchdog.pid');
  const logPath = path.join(ROOT, 'watchdog.log');
  let livePid = '';
  let processAlive = false;
  let hasHeartbeat = false;

  if (fs.existsSync(pidPath)) {
    livePid = fs.readFileSync(pidPath, 'utf8').trim();
    const cmdlinePath = `/proc/${livePid}/cmdline`;
    if (livePid && fs.existsSync(cmdlinePath)) {
      const cmdline = fs.readFileSync(cmdlinePath, 'utf8').replace(/\0/g, ' ');
      processAlive = /watchdog_daemon\.sh/.test(cmdline);
    }
  }
  if (fs.existsSync(logPath)) {
    hasHeartbeat = /\[WATCHDOG\]/.test(fs.readFileSync(logPath, 'utf8'));
  }

  record(
    '4. Live Watchdog Process & Log',
    processAlive && hasHeartbeat,
    processAlive && hasHeartbeat
      ? `PID ${livePid} verified via /proc/${livePid}/cmdline; heartbeat active in watchdog.log`
      : `Watchdog not live (pid=${livePid || 'none'}, alive=${processAlive}, log=${hasHeartbeat})`
  );
}

// 5 & 6. Live Container Sandbox + Negative/Positive Counterparty Proof
const probeTicket = `tkt-pipeline-probe-${process.pid}`;
const probeContainer = `agent-worker-${probeTicket}`;
const probeWorktree = path.join(ROOT, 'worktrees', probeTicket);
const probeBranch = `feat/${probeTicket}`;

function writeProbeContract(ticketId: string): void {
  const dir = path.join(ROOT, 'specs/tickets', ticketId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'rd.md'),
    `---
ticket_id: ${ticketId}
track: software
risk_tier: low
status: specified
in_scope:
  - src/services/pipeline_probe.ts
non_goals:
  - factory/locked_evals
objective: Live validator probe for cgroup, oracle, and review-loop.
---
# Probe ${ticketId}
`
  );
  fs.writeFileSync(path.join(dir, 'eval.md'), `# Probe evals\n\nExit 0.\n`);
  const evals = path.join(dir, 'run_evals.sh');
  fs.writeFileSync(evals, '#!/usr/bin/env bash\nset -euo pipefail\necho probe-evals-ok\n');
  fs.chmodSync(evals, 0o755);
  fs.writeFileSync(
    path.join(ROOT, 'factory/01_routing', `BRIEF_${ticketId}.md`),
    `# Routing Brief — ${ticketId}\n\n- **TKT_ID:** ${ticketId}\n- **track:** software\n- **risk_tier:** low\n- **Goal:** live validator probe.\n`
  );
}

const boardPath = path.join(ROOT, 'specs/tickets/board.md');
const boardBackup = fs.existsSync(boardPath) ? fs.readFileSync(boardPath, 'utf8') : '';

try {
  writeProbeContract(probeTicket);
  const promote = run('bun', ['scripts/promote-ticket.ts', probeTicket]);
  if (promote.status !== 0) {
    record('5. Live Docker Cgroup & :ro Sandbox', false, `promote-ticket.ts failed: ${promote.stderr || promote.stdout}`);
    record('6. Counterparty Oracle & Review Loop', false, 'Skipped because probe ticket could not be promoted');
  } else {
  const idleRefuse = run('bash', ['./spawn_worker.sh', '--detach', probeTicket]);
  const idleOk =
    idleRefuse.status !== 0 &&
    /worker command required/.test(`${idleRefuse.stdout || ''}\n${idleRefuse.stderr || ''}`);
  const tailRefuse = run('bash', ['./spawn_worker.sh', '--detach', probeTicket, 'tail', '-f', '/dev/null']);
  const tailOk = tailRefuse.status !== 0;

  const spawnRes = run('bash', ['./spawn_worker.sh', '--detach', probeTicket, 'sleep', '180']);
  if (spawnRes.status !== 0) {
    record(
      '5. Live Docker Cgroup & :ro Sandbox',
      false,
      `spawn_worker.sh failed (idleRefuse=${idleOk}, tailRefuse=${tailOk}): ${spawnRes.stderr || spawnRes.stdout}`
    );
    record('6. Counterparty Oracle & Review Loop', false, 'Skipped because worker container failed to start');
  } else {
    // Inspect live cgroup & security options
    const insp = run('docker', [
      'inspect',
      probeContainer,
      '--format',
      '{{.HostConfig.NanoCpus}}|{{.HostConfig.Memory}}|{{.HostConfig.MemorySwap}}|{{.HostConfig.SecurityOpt}}',
    ]);
    const [nanoCpus, mem, swap, secOpt] = (insp.stdout || '').trim().split('|');

    // Attempt hostile write to /workspace/locked_evals inside container
    const tamper = run('docker', [
      'exec',
      probeContainer,
      'bash',
      '-c',
      'touch /workspace/locked_evals/hostile_write_probe',
    ]);
    const roBlocked = tamper.status !== 0 && /Read-only file system/i.test(tamper.stderr || '');
    const cgroupOk =
      nanoCpus === '4000000000' &&
      mem === '8589934592' &&
      swap === '8589934592' &&
      /no-new-privileges:true/.test(secOpt || '');

    record(
      '5. Live Docker Cgroup & :ro Sandbox',
      cgroupOk && roBlocked && idleOk && tailOk,
      `idle argv refused=${idleOk}, tail -f refused=${tailOk}, CPUs=${Number(nanoCpus) / 1e9}, Mem=${Number(mem) / 1024 ** 3}GiB, no-new-privs=${/no-new-privileges:true/.test(secOpt || '')}, :ro tamper blocked=${roBlocked}`
    );

    // 6a. Negative test: plant illegal src/ui -> src/repositories import and prove oracle catches it
    const badUiFile = path.join(probeWorktree, 'src/ui/illegal_probe.ts');
    fs.writeFileSync(badUiFile, `import { db } from "../repositories/db";\nexport const x = db;\n`, 'utf8');
    const negOracle = run('docker', ['exec', probeContainer, 'bash', '/workspace/locked_evals/00_smoke_oracle.sh']);
    const negativeCaught = negOracle.status !== 0 && /Service-Layer violation/i.test((negOracle.stdout || '') + (negOracle.stderr || ''));
    fs.unlinkSync(badUiFile);

    // 6b. Positive test: commit clean service module and run review-loop.ts
    const cleanServiceFile = path.join(probeWorktree, 'src/services/pipeline_probe.ts');
    fs.writeFileSync(cleanServiceFile, `export function probeStatus(): string { return "verified"; }\n`, 'utf8');
    run('git', ['add', 'src/services/pipeline_probe.ts'], probeWorktree);
    run('git', ['commit', '-m', 'test(probe): validate pipeline convergence'], probeWorktree);

    const loopRun = run('bun', ['.claude/scripts/review-loop.ts', '--dry-run', probeTicket]);
    const proofJsonPath = path.join(ROOT, 'factory/04_proof', probeTicket, 'proof.json');
    const scorecardPath = path.join(ROOT, 'factory/05_review', `${probeTicket}_scorecard.json`);

    let positiveConverged = false;
    if (loopRun.status === 0 && fs.existsSync(proofJsonPath) && fs.existsSync(scorecardPath)) {
      const proof = JSON.parse(fs.readFileSync(proofJsonPath, 'utf8'));
      const card = JSON.parse(fs.readFileSync(scorecardPath, 'utf8'));
      positiveConverged =
        proof.lockedOraclePassed === true &&
        proof.ticketEvalsPassed === true &&
        proof.reviewLoop === 'CONVERGED' &&
        proof.reviewLoop !== 'pending' &&
        card.status === 'CONVERGED';
    }

    record(
      '6. Counterparty Oracle & Review Loop',
      negativeCaught && positiveConverged,
      `Negative UI->Repo bypass rejected=${negativeCaught}; Clean service converged=${positiveConverged}; loopStatus=${loopRun.status}`
    );
  }
  }
} finally {
  // Restore board first so a later worktree chmod/rm failure cannot leak a probe row.
  if (boardBackup) {
    fs.writeFileSync(boardPath, boardBackup, 'utf8');
  }
  run('docker', ['stop', '-t', '2', probeContainer]);
  if (fs.existsSync(probeWorktree)) {
    run('git', ['worktree', 'remove', '--force', probeWorktree]);
  }
  if (fs.existsSync(probeWorktree)) {
    run('chmod', ['-R', 'u+w', probeWorktree]);
    run('rm', ['-rf', probeWorktree]);
  }
  if (fs.existsSync(probeWorktree)) {
    run('sudo', ['-n', 'rm', '-rf', probeWorktree]);
  }
  run('git', ['worktree', 'prune']);
  run('git', ['branch', '-D', probeBranch]);
  fs.rmSync(path.join(ROOT, 'specs/tickets', probeTicket), { recursive: true, force: true });
  fs.rmSync(path.join(ROOT, 'factory/04_proof', probeTicket), { recursive: true, force: true });
  fs.rmSync(path.join(ROOT, 'factory/05_review', `${probeTicket}_scorecard.json`), { force: true });
  fs.rmSync(path.join(ROOT, 'factory/01_routing', `BRIEF_${probeTicket}.md`), { force: true });
}

// 7. Spatial-3D & DCC Toolchain Readiness (Blender 5.2, UE 5.8.3, CADCraft, VRAM Gate)
{
  const spatialLauncher = path.join(ROOT, 'spawn_spatial_stage.sh');
  const archetypes = ['aerial-rising-reveal.md', 'ue5-water-foliage-patch.md', 'depth-parallax-scroll.md', 'parametric-cad-brep.md'];
  const archetypesOk = archetypes.every((a) => fs.existsSync(path.join(ROOT, 'factory/archetypes', a)));
  const blenderOk = fs.existsSync('/mnt/c/Tools/Blender 5.2/blender.exe');
  const ueOk = fs.existsSync('/mnt/c/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe');
  const cadOk = fs.existsSync('/usr/bin/cadcraft-cli');

  const vramGate = run(
    '/home/themachinist/.venvs/flyover/bin/python',
    ['/home/themachinist/.claude/skills/spatial-media-factory/scripts/verify_artifact_gate.py', 'vram']
  );
  let vramOk = false;
  let vramDetail = 'VRAM gate failed';
  if (vramGate.status === 0 && vramGate.stdout) {
    try {
      const parsed = JSON.parse(vramGate.stdout);
      vramOk = Boolean(parsed.nvidia_smi || parsed.guardian_reachable);
      const freeMib = parsed.nvidia_smi?.free_mib ?? parsed.guardian?.gpu_free_mib ?? '?';
      vramDetail = `Blender5.2=${blenderOk}, UE5.8=${ueOk}, CADCraft=${cadOk}, RTX3070 free=${freeMib}MiB`;
    } catch {
      vramOk = false;
    }
  }

  record('7a. Blender 5.2', blenderOk, blenderOk ? '/mnt/c/Tools/Blender 5.2/blender.exe present' : 'Blender 5.2 missing');
  record('7b. UE 5.8.3', ueOk, ueOk ? 'UnrealEditor-Cmd.exe present' : 'UE 5.8 missing');
  record('7c. CADCraft CLI', cadOk, cadOk ? '/usr/bin/cadcraft-cli present' : 'cadcraft-cli missing');
  record(
    '7d. VRAM gate (nvidia-smi PATH)',
    vramOk,
    vramOk ? vramDetail : `${vramDetail}; stdout=${(vramGate.stdout || '').slice(0, 180)} stderr=${(vramGate.stderr || '').slice(0, 180)}`
  );
  record(
    '7e. Spatial launcher & archetypes',
    fs.existsSync(spatialLauncher) && archetypesOk,
    fs.existsSync(spatialLauncher) && archetypesOk
      ? 'spawn_spatial_stage.sh + 4 archetypes present'
      : 'spatial launcher or archetypes missing'
  );
}

{
  const ss = run('ss', ['-ltn']);
  const listening = /:2223\b/.test(ss.stdout || '') || /:2223\b/.test(ss.stderr || '');
  record(
    '8. WSL sshd on 2223',
    listening,
    listening ? 'sshd listening on 0.0.0.0:2223 (Host 5820-wsl / ProxyJump)' : 'sshd not listening on 2223'
  );
}

// Summary Table
console.log('CRITERION'.padEnd(40) + 'STATUS'.padEnd(10) + 'EVIDENCE');
console.log('-'.repeat(100));

let failures = 0;
for (const r of results) {
  const tag = r.passed ? '[PASS]' : '[FAIL]';
  console.log(`${r.criterion.padEnd(40)} ${tag.padEnd(10)} ${r.evidence}`);
  if (!r.passed) failures++;
}

console.log('\n==========================================================================');
if (failures === 0) {
  console.log('PIPELINE VALIDATION: PASSED (7/7). Static contracts + live sandbox/oracle/convergence verified.');
} else {
  console.log(`PIPELINE VALIDATION: BLOCKED. ${failures} check(s) failed.`);
}
console.log('==========================================================================');

process.exit(failures === 0 ? 0 : 1);
