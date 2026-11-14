#!/usr/bin/env bun
/**
 * Spawn gate: schema + executable run_evals.sh + BRIEF + board ready + no ALERT.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { assertFactoryRoot } from "./lib/factory-root.ts";
import {
  boardRowForTicket,
  isExecutableFile,
  loadTicketContract,
} from "./ticket-schema.ts";

const ROOT = assertFactoryRoot();

function fail(message: string): never {
  console.error(`Fatal: preflight-ticket: ${message}`);
  process.exit(1);
}

const ticketId = process.argv[2];
if (!ticketId || !/^[A-Za-z0-9._-]+$/.test(ticketId)) {
  fail("usage: bun scripts/preflight-ticket.ts <TICKET_ID>");
}

try {
  loadTicketContract(ROOT, ticketId);
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
}

const ticketDir = path.join(ROOT, "specs", "tickets", ticketId);
const evalPath = path.join(ticketDir, "eval.md");
const evalsPath = path.join(ticketDir, "run_evals.sh");
const briefPath = path.join(ROOT, "factory", "01_routing", `BRIEF_${ticketId}.md`);
const alertPath = path.join(ROOT, "factory", "01_routing", `ALERT_${ticketId}.md`);
const boardPath = path.join(ROOT, "specs", "tickets", "board.md");

if (!fs.existsSync(evalPath)) fail(`missing ${evalPath}`);
if (!isExecutableFile(evalsPath)) fail(`run_evals.sh missing or not executable at ${evalsPath}`);
if (!fs.existsSync(briefPath)) fail(`missing ${briefPath}`);
if (fs.existsSync(alertPath)) fail(`ALERT present at ${alertPath} — spawn refused`);
if (!fs.existsSync(boardPath)) fail(`missing ${boardPath}`);

const row = boardRowForTicket(fs.readFileSync(boardPath, "utf8"), ticketId);
if (!row) fail(`${ticketId} is not on specs/tickets/board.md`);
if (row.status !== "ready") {
  fail(`${ticketId} board status is '${row.status}', not ready (promote-ticket.ts is the only ready writer)`);
}

console.log(`[PREFLIGHT] ${ticketId} spawn gate green`);
