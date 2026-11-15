import type { CellState, CoverageReport, TicketCoverage } from "./compute.ts";
import type { RouteCatalog } from "./model.ts";

const CELL_TEXT: Record<CellState, string> = {
  PASS: "PASS",
  FIX: "FIX",
  FAIL: "FAIL",
  ERROR: "ERROR",
  STALE: "STALE",
  MISSING: "MISSING",
  GAP: "gap",
  NA: "–",
};

function columnsFor(tickets: readonly TicketCoverage[], catalog: RouteCatalog): string[] {
  const used = new Set(tickets.flatMap((t) => t.cells.map((c) => c.route)));
  const known = [...catalog.routes.keys()].filter((r) => used.has(r));
  const unknown = [...used].filter((r) => !catalog.routes.has(r)).sort();
  return [...known, ...unknown];
}

function row(cells: readonly string[]): string {
  return `| ${cells.join(" | ")} |`;
}

function grid(tickets: readonly TicketCoverage[], catalog: RouteCatalog, withArchetype: boolean): string[] {
  const routes = columnsFor(tickets, catalog);
  const head = ["Ticket", ...(withArchetype ? ["Archetype"] : []), ...routes, "Complete"];
  const lines = [row(head), row(head.map(() => "---"))];
  for (const t of tickets) {
    const states = new Map(t.cells.map((c) => [c.route, CELL_TEXT[c.state]]));
    lines.push(
      row([
        t.ticket,
        ...(withArchetype ? [t.archetype ?? "?"] : []),
        ...routes.map((r) => states.get(r) ?? "–"),
        t.complete ? "yes" : "no",
      ]),
    );
  }
  return lines;
}

function details(tickets: readonly TicketCoverage[]): string[] {
  const lines: string[] = [];
  for (const t of tickets) {
    const stale = t.cells
      .filter((c) => c.state === "STALE" || c.state === "MISSING")
      .map((c) => `${c.route} ${c.state.toLowerCase()}${c.latest?.staleReason ? ` (${c.latest.staleReason})` : ""}`);
    const parts = [
      ...(t.missing.length ? [`still needs ${t.missing.join(", ")}`] : []),
      ...stale,
      ...(t.note ? [t.note] : []),
    ];
    if (parts.length) lines.push(`- \`${t.ticket}\`: ${parts.join("; ")}`);
  }
  return lines;
}

function section(title: string, tickets: readonly TicketCoverage[], catalog: RouteCatalog, withArchetype: boolean): string[] {
  if (tickets.length === 0) return [`## ${title}`, "", "None yet.", ""];
  const notes = details(tickets);
  return [`## ${title}`, "", ...grid(tickets, catalog, withArchetype), "", ...(notes.length ? [...notes, ""] : [])];
}

export function renderMarkdown(report: CoverageReport, catalog: RouteCatalog): string {
  const software = report.tickets.filter((t) => t.track === "software");
  const spatial = report.tickets.filter((t) => t.track === "spatial-3d");
  const other = report.tickets.filter((t) => t.track === "unknown");
  const complete = report.tickets.filter((t) => t.complete).length;

  const lines = [
    "# Factory route coverage",
    "",
    `Generated ${report.generatedAt}. ${report.tickets.length} tickets, ${complete} complete.`,
    "",
    "Each cell is the latest result for that route. `gap` means required but never run. `STALE` means it passed, but the file or branch changed since. `MISSING` means the checked file is gone. `–` means not required for that ticket.",
    "",
    ...section("Software tickets", software, catalog, false),
    ...section("Spatial tickets", spatial, catalog, true),
    ...(other.length ? section("Other tickets", other, catalog, false) : []),
    "## Routes never exercised",
    "",
    ...(report.routesNeverExercised.length
      ? [report.routesNeverExercised.map((r) => `\`${r}\``).join(", ")]
      : ["Every route in the catalog has been run at least once."]),
    "",
  ];
  if (report.problems.length) {
    lines.push("## Problems", "", ...report.problems.map((p) => `- ${p}`), "");
  }
  return lines.join("\n");
}
