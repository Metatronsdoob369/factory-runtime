/**
 * factory-sdk.mjs — Thin, zero-dependency Code Mode orchestration bridge for
 * factory_runtime, Claude Code Mode, Cursor, and StarNet code.run v2.
 *
 * Exposes:
 *   - gpu     : GPU Guardian status, gate check, and /api/lease mutex (concurrency=1)
 *   - budget  : Quote-first credit / USD / tool-call ceiling enforcement
 *   - memo    : Content-hash artifact memoization for resumable retries
 *   - gate    : Compact wrapper around spatial-media-factory verify_artifact_gate.py
 *   - media   : Multi-angle / variant contact-sheet reduction (1 PNG instead of N)
 *   - receipt : Auditable execution wrapper emitting SHA-256 receipts + compact envelopes
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const GUARDIAN_URL = `http://127.0.0.1:${process.env.GUARDIAN_PORT || "8790"}`;
const FLYOVER_PYTHON =
  process.env.FACTORY_GATE_PYTHON || "/home/themachinist/.venvs/flyover/bin/python";
const GATE_SCRIPT =
  process.env.FACTORY_GATE_SCRIPT ||
  "/home/themachinist/.claude/skills/spatial-media-factory/scripts/verify_artifact_gate.py";
const CONTACT_SHEET_SCRIPT = path.join(__dirname, "contact_sheet.py");
const DEFAULT_RECEIPT_DIR =
  process.env.FACTORY_CODE_MODE_RECEIPT_DIR ||
  "/home/themachinist/factory_runtime/memory/code_mode_receipts";

export class BudgetExceededError extends Error {
  constructor(message, details) {
    super(message);
    this.name = "BudgetExceededError";
    this.details = details;
  }
}

export class GpuGuardDeniedError extends Error {
  constructor(message, details) {
    super(message);
    this.name = "GpuGuardDeniedError";
    this.details = details;
  }
}

export function sha256Text(text) {
  return crypto.createHash("sha256").update(String(text ?? ""), "utf8").digest("hex");
}

export function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function stableJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson(value[k])}`).join(",")}}`;
}

async function httpJson(method, urlPath, body = undefined, timeoutMs = 4000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${GUARDIAN_URL}${urlPath}`, {
      method,
      headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Guardian HTTP ${res.status} on ${method} ${urlPath}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// Strict in-process mutex so Promise.all inside a Code Mode script cannot double-book local GPU
let localGpuQueue = Promise.resolve();

export const gpu = {
  async status() {
    try {
      const state = await httpJson("GET", "/api/state");
      return { reachable: true, ...state };
    } catch (err) {
      return { reachable: false, error: err.message, level: { name: "UNKNOWN", reasons: ["Guardian unreachable"] } };
    }
  },

  async gate(tool = "codemode_gpu") {
    try {
      const res = await httpJson("GET", `/api/gate?tool=${encodeURIComponent(tool)}`);
      return { reachable: true, ...res };
    } catch (err) {
      return { reachable: false, decision: "allow", level: "UNKNOWN", reason: `Guardian unreachable: ${err.message}` };
    }
  },

  /**
   * Acquire a real GPU Guardian lease (/api/lease), enforce local concurrency=1,
   * run fn(leaseInfo), and always release the lease in finally.
   */
  async withLock(opts, fn) {
    const options = typeof opts === "string" ? { name: opts } : opts || {};
    const {
      name = "code-mode-gpu",
      owner = process.env.GPU_OWNER || process.env.USER || "code-mode",
      vramMb = 2048,
      exclusive = false,
      pollMs = 1500,
      maxWaitMs = 120000,
      strictWhenDown = false,
    } = options;

    let releaseLocal;
    const prev = localGpuQueue;
    localGpuQueue = new Promise((resolve) => {
      releaseLocal = resolve;
    });
    await prev;

    let leaseId = null;
    try {
      const gateRes = await gpu.gate(name);
      if (!gateRes.reachable && strictWhenDown) {
        throw new GpuGuardDeniedError("GPU Guardian unreachable and strictWhenDown=true", gateRes);
      }
      if (gateRes.reachable && gateRes.decision === "deny") {
        throw new GpuGuardDeniedError(`GPU Guardian denied ${name}: ${gateRes.reason}`, gateRes);
      }

      let lease = null;
      if (gateRes.reachable) {
        lease = await httpJson("POST", "/api/lease", {
          name,
          owner,
          vram_mb: vramMb,
          exclusive,
          pid: process.pid,
        });
        leaseId = lease.id;

        const deadline = Date.now() + maxWaitMs;
        while (lease.status !== "granted") {
          if (Date.now() > deadline) {
            throw new GpuGuardDeniedError(
              `Timed out waiting for GPU Guardian lease ${name} (${lease.why_waiting || "queued"})`,
              lease
            );
          }
          await new Promise((r) => setTimeout(r, pollMs));
          lease = await httpJson("POST", `/api/lease/${leaseId}`, {});
        }
      }

      const result = await fn({
        leaseId,
        guardianReachable: gateRes.reachable,
        level: gateRes.level,
      });
      return result;
    } finally {
      if (leaseId) {
        try {
          await httpJson("DELETE", `/api/lease/${leaseId}`);
        } catch {
          // Best-effort release; Guardian TTL cleans orphaned leases
        }
      }
      releaseLocal();
    }
  },
};

export const budget = {
  createGuard(limits = {}) {
    const maxCredits = limits.maxCredits ?? Infinity;
    const maxUsd = limits.maxUsd ?? Infinity;
    const maxCalls = limits.maxCalls ?? 100;

    let creditsUsed = 0;
    let usdUsed = 0;
    let callsUsed = 0;
    const ledger = [];

    return {
      assertCanSpend({ credits = 0, usd = 0, calls = 1, label = "op" } = {}) {
        if (callsUsed + calls > maxCalls) {
          throw new BudgetExceededError(
            `Call budget exceeded on ${label}: ${callsUsed + calls} > ${maxCalls}`,
            { label, callsUsed, calls, maxCalls }
          );
        }
        if (creditsUsed + credits > maxCredits) {
          throw new BudgetExceededError(
            `Credit budget exceeded on ${label}: ${creditsUsed + credits} > ${maxCredits}`,
            { label, creditsUsed, credits, maxCredits }
          );
        }
        if (usdUsed + usd > maxUsd) {
          throw new BudgetExceededError(
            `USD budget exceeded on ${label}: ${(usdUsed + usd).toFixed(4)} > ${maxUsd}`,
            { label, usdUsed, usd, maxUsd }
          );
        }
        return true;
      },

      record({ credits = 0, usd = 0, calls = 1, label = "op" } = {}) {
        creditsUsed += credits;
        usdUsed += usd;
        callsUsed += calls;
        ledger.push({ ts: new Date().toISOString(), label, credits, usd, calls });
      },

      snapshot() {
        return {
          callsUsed,
          creditsUsed,
          usdUsed: Number(usdUsed.toFixed(4)),
          limits: {
            maxCalls,
            maxCredits: Number.isFinite(maxCredits) ? maxCredits : null,
            maxUsd: Number.isFinite(maxUsd) ? maxUsd : null,
          },
          entries: ledger.length,
        };
      },
    };
  },
};

export const memo = {
  /**
   * Content-hash memoization: skips fn() when artifactPath exists and its sidecar
   * hash matches SHA-256(key).
   */
  async cached({ key, artifactPath, sidecarPath }, fn) {
    if (!artifactPath) throw new Error("memo.cached requires artifactPath");
    const keyHash = sha256Text(stableJson(key));
    const metaPath = sidecarPath || `${artifactPath}.memo.json`;

    if (fs.existsSync(artifactPath) && fs.existsSync(metaPath)) {
      try {
        const saved = JSON.parse(fs.readFileSync(metaPath, "utf8"));
        if (saved.keyHash === keyHash && saved.artifactSha256 === sha256File(artifactPath)) {
          return {
            cacheHit: true,
            artifactPath,
            sha256: saved.artifactSha256,
            value: saved.value ?? null,
          };
        }
      } catch {
        // Corrupt memo sidecar -> recompute
      }
    }

    const value = await fn();
    if (!fs.existsSync(artifactPath)) {
      throw new Error(`memo.cached: fn completed but artifactPath missing: ${artifactPath}`);
    }
    const artifactSha256 = sha256File(artifactPath);
    fs.mkdirSync(path.dirname(metaPath), { recursive: true });
    fs.writeFileSync(
      metaPath,
      JSON.stringify({ keyHash, artifactPath, artifactSha256, updatedAt: new Date().toISOString(), value }, null, 2)
    );
    return { cacheHit: false, artifactPath, sha256: artifactSha256, value };
  },
};

export const gate = {
  /**
   * Runs verify_artifact_gate.py and reduces output to a compact verdict object.
   */
  verify(subcommand, args = []) {
    if (!fs.existsSync(GATE_SCRIPT)) {
      return { passed: false, status: "MISSING_GATE", summary: `Gate script not found: ${GATE_SCRIPT}`, metrics: {} };
    }
    let stdout = "";
    let exitCode = 0;
    try {
      stdout = execFileSync(FLYOVER_PYTHON, [GATE_SCRIPT, subcommand, ...args], {
        encoding: "utf8",
        maxBuffer: 8 * 1024 * 1024,
      });
    } catch (err) {
      exitCode = err.status ?? 1;
      stdout = String(err.stdout || err.stderr || err.message);
    }

    let parsed = null;
    try {
      const start = stdout.indexOf("{");
      if (start >= 0) parsed = JSON.parse(stdout.slice(start));
    } catch {
      parsed = null;
    }

    const passed =
      parsed && typeof parsed.passed === "boolean"
        ? parsed.passed
        : parsed && typeof parsed.ok === "boolean"
          ? parsed.ok
          : exitCode === 0;

    return {
      passed,
      exitCode,
      status: parsed?.verdict || parsed?.status || (passed ? "PASS" : "FAIL"),
      summary: parsed?.summary || parsed?.reason || stdout.trim().split("\n").slice(-3).join(" | "),
      metrics: parsed?.metrics || parsed || {},
    };
  },
};

export const media = {
  /**
   * Stitch N images into 1 labeled contact-sheet PNG via Pillow.
   */
  contactSheet(tiles, outPath, opts = {}) {
    const spec = {
      tiles,
      outPath,
      title: opts.title || "Code Mode Proof Sheet",
      cols: opts.cols,
      tileWidth: opts.tileWidth || 640,
      tileHeight: opts.tileHeight || 400,
      padding: opts.padding || 16,
    };
    const stdout = execFileSync(FLYOVER_PYTHON, [CONTACT_SHEET_SCRIPT, "--stdin"], {
      input: JSON.stringify(spec),
      encoding: "utf8",
      maxBuffer: 4 * 1024 * 1024,
    });
    const info = JSON.parse(stdout.trim());
    return { ...info, sha256: sha256File(info.outPath) };
  },
};

function countPriorPasses(jsonlPath, workflowId) {
  if (!workflowId || !fs.existsSync(jsonlPath)) return 0;
  let count = 0;
  const lines = fs.readFileSync(jsonlPath, "utf8").trim().split("\n").filter(Boolean);
  for (const line of lines) {
    try {
      const row = JSON.parse(line);
      if (row.workflowId === workflowId && row.verdict === "PASS" && row.ok === true) {
        count += 1;
      }
    } catch {
      // Ignore malformed historical line
    }
  }
  return count;
}

export const receipt = {
  /**
   * Execute a Code Mode workflow with step isolation, durable SHA-256 receipts,
   * graduation tracking, and a strict compact return envelope.
   */
  async run(meta, fn) {
    const startedAt = Date.now();
    const runId =
      meta.runId ||
      `cm-${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}-${crypto.randomBytes(3).toString("hex")}`;
    const workflowId = meta.workflowId || "adhoc.code-mode";
    const ticketId = meta.ticketId || null;
    const stage = meta.stage || "orchestration";
    const isArmed = Boolean(meta.isArmed);
    const receiptDir = meta.receiptDir || DEFAULT_RECEIPT_DIR;
    const scriptSha256 = sha256Text(meta.scriptSource || fn.toString());

    const budgetGuard = budget.createGuard(meta.budget || {});
    const completed = [];
    const failed = [];
    const stepTraces = [];
    let gpuLeased = false;

    const trackedGpu = {
      status: gpu.status,
      gate: gpu.gate,
      async withLock(opts, gpuFn) {
        gpuLeased = true;
        return gpu.withLock(opts, gpuFn);
      },
    };

    const ctx = {
      runId,
      workflowId,
      ticketId,
      stage,
      isArmed,
      gpu: trackedGpu,
      budget: budgetGuard,
      memo,
      gate,
      media,

      /**
       * Isolated step runner: catches errors into failed[] so prior completed steps
       * are preserved for partial-success recovery. Set { fatal: true } to rethrow.
       */
      async step(id, stepFn, opts = {}) {
        const t0 = Date.now();
        budgetGuard.assertCanSpend({ calls: 1, label: id });
        try {
          const val = await stepFn();
          budgetGuard.record({ calls: 1, label: id });
          const durationMs = Date.now() - t0;
          const entry = {
            id,
            ok: true,
            durationMs,
            artifactPath: val?.artifactPath || val?.outPath || null,
            sha256: val?.sha256 || null,
          };
          completed.push(entry);
          stepTraces.push({ ...entry, outputHash: sha256Text(stableJson(val ?? null)) });
          return val;
        } catch (err) {
          budgetGuard.record({ calls: 1, label: id });
          const durationMs = Date.now() - t0;
          const failEntry = {
            id,
            error: err?.message || String(err),
            errorName: err?.name || "Error",
            retryable: !(err instanceof BudgetExceededError),
            durationMs,
          };
          failed.push(failEntry);
          stepTraces.push({ id, ok: false, ...failEntry });
          if (opts.fatal) throw err;
          return null;
        }
      },
    };

    let bodyResult = {};
    let uncaughtError = null;
    try {
      bodyResult = (await fn(ctx)) || {};
    } catch (err) {
      uncaughtError = err?.message || String(err);
      failed.push({ id: "__workflow__", error: uncaughtError, errorName: err?.name || "Error", retryable: false });
    }

    const wallMs = Date.now() - startedAt;
    const ok = failed.length === 0 && !uncaughtError && bodyResult.verdict !== "FAIL" && bodyResult.verdict !== "FIX";
    const verdict = bodyResult.verdict || (ok ? "PASS" : "FIX");

    fs.mkdirSync(receiptDir, { recursive: true });
    const jsonlPath = path.join(receiptDir, "code_mode_runs.jsonl");
    const priorPasses = countPriorPasses(jsonlPath, workflowId);
    const totalPasses = priorPasses + (ok && verdict === "PASS" ? 1 : 0);
    const graduationReady = totalPasses >= 2;

    const receiptPath = path.join(receiptDir, `${runId}.json`);
    const budgetSnap = budgetGuard.snapshot();

    const fullRecord = {
      schema: "factory.code-mode-receipt.v1",
      runId,
      workflowId,
      ticketId,
      stage,
      isArmed,
      scriptSha256,
      runtimeReported: {
        nodeVersion: process.version,
        platform: process.platform,
        hostname: os.hostname(),
        pid: process.pid,
        startedAt: new Date(startedAt).toISOString(),
        finishedAt: new Date().toISOString(),
      },
      ok,
      verdict,
      graduationReady,
      priorPasses,
      totalPasses,
      completed,
      failed,
      stepTraces,
      budget: { ...budgetSnap, wallMs, gpuLeased },
      artifacts: bodyResult.artifacts || completed.map((c) => c.artifactPath).filter(Boolean),
      summary: bodyResult.summary || null,
      nextAction: bodyResult.nextAction || (ok ? "Done" : "Inspect failed[] and rerun"),
    };

    const fullJson = JSON.stringify(fullRecord, null, 2);
    const fullOutputSha256 = sha256Text(fullJson);
    fullRecord.fullOutputSha256 = fullOutputSha256;
    fs.writeFileSync(receiptPath, JSON.stringify(fullRecord, null, 2));

    const envelope = {
      ok,
      runId,
      workflowId,
      ticketId,
      stage,
      isArmed,
      completed,
      failed,
      budget: {
        toolCalls: budgetSnap.callsUsed,
        wallMs,
        creditsUsed: budgetSnap.creditsUsed,
        usdUsed: budgetSnap.usdUsed,
        gpuLeased,
      },
      verdict,
      graduationReady,
      summary: bodyResult.summary || null,
      artifacts: fullRecord.artifacts,
      nextAction: fullRecord.nextAction,
      receiptPath,
      fullOutputSha256,
    };

    const ledgerLine = {
      ts: fullRecord.runtimeReported.finishedAt,
      runId,
      workflowId,
      ticketId,
      stage,
      isArmed,
      ok,
      verdict,
      graduationReady,
      scriptSha256,
      fullOutputSha256,
      returnedBytes: Buffer.byteLength(JSON.stringify(envelope), "utf8"),
      wallMs,
      toolCalls: budgetSnap.callsUsed,
      creditsUsed: budgetSnap.creditsUsed,
      usdUsed: budgetSnap.usdUsed,
      gpuLeased,
      receiptPath,
    };
    fs.appendFileSync(jsonlPath, `${JSON.stringify(ledgerLine)}\n`);

    return envelope;
  },
};

export default { gpu, budget, memo, gate, media, receipt, BudgetExceededError, GpuGuardDeniedError, sha256Text, sha256File };
