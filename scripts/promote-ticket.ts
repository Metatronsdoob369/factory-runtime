#!/usr/bin/env bun
/**
 * Sole writer of specs/tickets/board.md → ready.
 * Refuses incomplete contracts, missing evals, missing BRIEF, or an active ALERT.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { assertFactoryRoot } from "./lib/factory-root.ts";
import {
  loadTicketContract,
  isExecutableFile,
  upsertBoardReadyRow,
  type BoardMode,
} from "./ticket-schema.ts";

const ROOT = assertFactoryRoot();

function fail(message: string): never {
  console.error(`Fatal: promote-ticket: ${message}`);
  process.exit(1);
}

const ticketId = process.argv[2];
if (!ticketId || !/^[A-Za-z0-9._-]+$/.test(ticketId)) {
  fail("usage: bun scripts/promote-ticket.ts <TICKET_ID>");
}

const ticketDir = path.join(ROOT, "specs", "tickets", ticketId);
const evalPath = path.join(ticketDir, "eval.md");
const evalsPath = path.join(ticketDir, "run_evals.sh");
const briefPath = path.join(ROOT, "factory", "01_routing", `BRIEF_${ticketId}.md`);
const alertPath = path.join(ROOT, "factory", "01_routing", `ALERT_${ticketId}.md`);
const boardPath = path.join(ROOT, "specs", "tickets", "board.md");

let contract;
try {
  contract = loadTicketContract(ROOT, ticketId);
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
}

if (!fs.existsSync(evalPath)) {
  fail(`missing ${evalPath}`);
}
if (!isExecutableFile(evalsPath)) {
  fail(`run_evals.sh missing or not executable at ${evalsPath}`);
}
if (!fs.existsSync(briefPath)) {
  fail(`missing routing brief ${briefPath}`);
}
if (fs.existsSync(alertPath)) {
  fail(`ALERT present at ${alertPath} — refuse ready until Router archives it`);
}

const touchesApiCli = contract.in_scope.some((scopePath) => scopePath.includes("src/api/"));
if (touchesApiCli) {
  const evalScriptText = fs.readFileSync(evalsPath, "utf8");
  const assertsNonZeroExit =
    /\[\s*"\$STATUS"\s*-eq\s+1\s*\]/.test(evalScriptText) ||
    /\[\s*"\$STATUS"\s*-ne\s+0\s*\]/.test(evalScriptText) ||
    /expected exit 1/.test(evalScriptText);
  if (!assertsNonZeroExit) {
    fail("rd.md in_scope contains src/api/ but run_evals.sh has no non-zero exit assertion");
  }
}

if (!fs.existsSync(boardPath)) {
  fail(`missing ${boardPath}`);
}

const boardText = fs.readFileSync(boardPath, "utf8");
const next = upsertBoardReadyRow(boardText, contract, {
  mode: "solo" satisfies BoardMode,
  runs: "standalone",
  dependencies: "None",
});
fs.writeFileSync(boardPath, next, "utf8");
console.log(`[PROMOTE] ${ticketId} → board status ready (track=${contract.track}, risk=${contract.risk_tier})`);
