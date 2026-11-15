#!/usr/bin/env bun
/**
 * Route coverage: which required routes each ticket has, and has not, been through.
 *
 *   bun scripts/coverage.ts report [--json]
 *       Writes memory/coverage/coverage.json and COVERAGE.md, then prints the Markdown (or JSON).
 *   bun scripts/coverage.ts check <TICKET_ID>
 *       Exit 0 only when every required non-terminal route has a current PASS. Promotion calls this.
 *   bun scripts/coverage.ts record --ticket <T> --route <R> --verdict PASS|FIX|FAIL|ERROR
 *                                  [--item <name>] [--path <file>] [--receipt <file>] [--by <who>] [--note <text>]
 *       Appends one ledger line for routes that are not run through verify_artifact_gate.py.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { assertFactoryRoot } from "./lib/factory-root.ts";
import { blockingRoutes, computeCoverage, type CoverageReport } from "./coverage/compute.ts";
import {
  appendLedger,
  COVERAGE_DIR_REL,
  discoverTickets,
  ledgerObservations,
  ledgerPath,
  readCatalog,
  readLedger,
  receiptObservations,
  sha256File,
} from "./coverage/io.ts";
import { isVerdict, TICKET_ID_RE, VERDICTS, type LedgerEntry, type RouteCatalog } from "./coverage/model.ts";
import { renderMarkdown } from "./coverage/render.ts";

const ROOT = assertFactoryRoot();

function fail(message: string, code = 1): never {
  console.error(`Fatal: coverage: ${message}`);
  process.exit(code);
}

function parseFlags(args: readonly string[]): Map<string, string> {
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i += 1) {
    const key = args[i];
    if (!key.startsWith("--")) fail(`unexpected argument '${key}'`, 2);
    const name = key.slice(2);
    const next = args[i + 1];
    if (next === undefined || next.startsWith("--")) {
      flags.set(name, "true");
    } else {
      flags.set(name, next);
      i += 1;
    }
  }
  return flags;
}

function buildReport(): { report: CoverageReport; catalog: RouteCatalog } {
  let catalog: RouteCatalog;
  try {
    catalog = readCatalog(ROOT);
  } catch (err) {
    fail(`route catalog: ${err instanceof Error ? err.message : String(err)}`);
  }
  const ledger = readLedger(ledgerPath(ROOT));
  const { tickets, problems: ticketProblems } = discoverTickets(ROOT, catalog, ledger.entries);
  const receipts = receiptObservations(ROOT, tickets);
  const report = computeCoverage({
    catalog,
    tickets,
    observations: [...ledgerObservations(ledger.entries), ...receipts.observations],
    generatedAt: new Date().toISOString(),
    problems: [...ledger.problems, ...ticketProblems, ...receipts.problems],
  });
  return { report, catalog };
}

function cmdReport(flags: Map<string, string>): void {
  const { report, catalog } = buildReport();
  const markdown = renderMarkdown(report, catalog);
  const outDir = path.join(ROOT, COVERAGE_DIR_REL);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "coverage.json"), `${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(path.join(outDir, "COVERAGE.md"), markdown);
  console.log(flags.has("json") ? JSON.stringify(report, null, 2) : markdown);
}

function cmdCheck(ticketId: string | undefined): void {
  if (!ticketId || !TICKET_ID_RE.test(ticketId)) fail("usage: bun scripts/coverage.ts check <TICKET_ID>", 2);
  const { report, catalog } = buildReport();
  const t = report.tickets.find((x) => x.ticket === ticketId);
  if (!t) fail(`unknown ticket '${ticketId}' (no spec, stage manifest, or ledger entry)`);
  const blocking = blockingRoutes(t, catalog);
  if (blocking.length > 0) {
    console.error(`${ticketId}: not ready — ${blocking.join("; ")}`);
    process.exit(1);
  }
  console.log(`${ticketId}: every required route has a current PASS`);
}

function cmdRecord(flags: Map<string, string>): void {
  const ticket = flags.get("ticket");
  const route = flags.get("route");
  const verdict = flags.get("verdict");
  if (!ticket || !route || !verdict) {
    fail("usage: record --ticket <T> --route <R> --verdict PASS|FIX|FAIL|ERROR [--item --path --receipt --by --note]", 2);
  }
  if (!TICKET_ID_RE.test(ticket)) fail(`invalid ticket id '${ticket}'`);
  const catalog = readCatalog(ROOT);
  if (!catalog.routes.has(route)) fail(`unknown route '${route}' (see factory/locked_evals/routes.json)`);
  if (!isVerdict(verdict)) fail(`verdict must be one of ${VERDICTS.join(", ")}`);

  const filePath = flags.get("path");
  const resolved = filePath ? path.resolve(filePath) : undefined;
  if (resolved && !fs.existsSync(resolved)) fail(`--path ${resolved} does not exist`);

  const item = flags.get("item") ?? (resolved ? path.basename(resolved) : undefined);
  const receipt = flags.get("receipt");
  const note = flags.get("note");
  const entry: LedgerEntry = {
    ts: new Date().toISOString(),
    ticket,
    route,
    verdict,
    by: flags.get("by") ?? process.env.USER ?? "coverage record",
    ...(item ? { item } : {}),
    ...(resolved ? { path: resolved, sha256: sha256File(resolved) } : {}),
    ...(receipt ? { receipt } : {}),
    ...(note ? { note } : {}),
  };
  appendLedger(ledgerPath(ROOT), entry);
  console.log(JSON.stringify(entry));
}

const [command, ...rest] = process.argv.slice(2);
switch (command) {
  case "report":
    cmdReport(parseFlags(rest));
    break;
  case "check":
    cmdCheck(rest[0]);
    break;
  case "record":
    cmdRecord(parseFlags(rest));
    break;
  default:
    fail("usage: bun scripts/coverage.ts report [--json] | check <TICKET_ID> | record --ticket T --route R --verdict V", 2);
}
