import type { Track } from "../ticket-schema.ts";
import {
  requirementKeyFor,
  type LedgerEntry,
  type RequirementGroups,
  type RouteCatalog,
  type Verdict,
} from "./model.ts";

export type Freshness = "fresh" | "stale" | "missing";

export interface Observation extends LedgerEntry {
  readonly source: "ledger" | "receipt";
  readonly freshness: Freshness;
  readonly staleReason?: string;
}

export type CellState = Verdict | "STALE" | "MISSING" | "GAP" | "NA";

export interface RouteCell {
  readonly route: string;
  readonly state: CellState;
  readonly required: boolean;
  readonly latest?: Observation;
}

export interface TicketInfo {
  readonly id: string;
  readonly track: Track | "unknown";
  readonly archetype?: string;
  readonly note?: string;
}

export interface TicketCoverage {
  readonly ticket: string;
  readonly track: Track | "unknown";
  readonly archetype?: string;
  readonly requirementKey?: string;
  readonly cells: readonly RouteCell[];
  readonly missing: readonly string[];
  readonly complete: boolean;
  readonly note?: string;
}

export interface CoverageReport {
  readonly generatedAt: string;
  readonly tickets: readonly TicketCoverage[];
  readonly routesNeverExercised: readonly string[];
  readonly problems: readonly string[];
}

export interface SoftwareEvidence {
  readonly proof?: {
    readonly path: string;
    readonly ticketEvalsPassed: boolean;
    readonly lockedOraclePassed: boolean;
    readonly reviewLoop: string;
    readonly headCommit?: string;
    readonly timestamp?: string;
  };
  readonly shipReceipt?: { readonly path: string; readonly ts: string };
  readonly branchHead?: string;
}

const EPOCH = "1970-01-01T00:00:00.000Z";

export function softwareObservations(ticket: string, ev: SoftwareEvidence): Observation[] {
  const out: Observation[] = [];
  const { proof, shipReceipt, branchHead } = ev;
  if (proof) {
    const movedHead =
      !shipReceipt && branchHead && proof.headCommit && branchHead !== proof.headCommit ? branchHead : undefined;
    const freshness: Freshness = movedHead ? "stale" : "fresh";
    const staleReason = movedHead
      ? `feat/${ticket} moved to ${movedHead.slice(0, 8)} after the proof at ${proof.headCommit?.slice(0, 8)}`
      : undefined;
    const base = {
      ticket,
      ts: proof.timestamp ?? EPOCH,
      source: "receipt" as const,
      receipt: proof.path,
      by: "receipt:proof.json",
      freshness,
      ...(staleReason ? { staleReason } : {}),
    };
    out.push(
      { ...base, route: "ticket.evals", verdict: proof.ticketEvalsPassed ? "PASS" : "FAIL" },
      { ...base, route: "locked.oracle", verdict: proof.lockedOraclePassed ? "PASS" : "FAIL" },
      {
        ...base,
        route: "review.loop",
        verdict: proof.reviewLoop === "CONVERGED" ? "PASS" : "FAIL",
        note: `reviewLoop=${proof.reviewLoop}`,
      },
    );
  }
  if (shipReceipt) {
    out.push({
      ticket,
      route: "ship",
      verdict: "PASS",
      ts: shipReceipt.ts,
      source: "receipt",
      receipt: shipReceipt.path,
      by: "receipt:shipped.md",
      freshness: "fresh",
    });
  }
  return out;
}

function latestByRoute(observations: readonly Observation[]): Map<string, Observation> {
  const latest = new Map<string, Observation>();
  for (const o of observations) {
    const prev = latest.get(o.route);
    if (!prev || Date.parse(o.ts) >= Date.parse(prev.ts)) {
      latest.set(o.route, o);
    }
  }
  return latest;
}

function stateOf(o: Observation | undefined): CellState | undefined {
  if (!o) return undefined;
  if (o.freshness === "stale") return "STALE";
  if (o.freshness === "missing") return "MISSING";
  return o.verdict;
}

function groupLabel(group: readonly string[]): string {
  return group.join(" or ");
}

function coverTicket(
  info: TicketInfo,
  groups: RequirementGroups | undefined,
  requirementKey: string | undefined,
  observations: readonly Observation[],
): TicketCoverage {
  const latest = latestByRoute(observations);
  const cells: RouteCell[] = [];
  const missing: string[] = [];
  const placed = new Set<string>();

  for (const group of groups ?? []) {
    const satisfied = group.some((r) => stateOf(latest.get(r)) === "PASS");
    if (!satisfied) missing.push(groupLabel(group));
    for (const route of group) {
      const o = latest.get(route);
      const fallback: CellState = satisfied && group.length > 1 ? "NA" : "GAP";
      cells.push({ route, state: stateOf(o) ?? fallback, required: true, ...(o ? { latest: o } : {}) });
      placed.add(route);
    }
  }
  const extras = [...latest.keys()].filter((r) => !placed.has(r)).sort();
  for (const route of extras) {
    const o = latest.get(route);
    cells.push({ route, state: stateOf(o) ?? "NA", required: false, ...(o ? { latest: o } : {}) });
  }

  const noRequirements = groups === undefined;
  const note = noRequirements
    ? [info.note, `no route requirements for track '${info.track}'${info.archetype ? ` / archetype '${info.archetype}'` : " (archetype unknown)"}`]
        .filter(Boolean)
        .join("; ")
    : info.note;

  return {
    ticket: info.id,
    track: info.track,
    ...(info.archetype ? { archetype: info.archetype } : {}),
    ...(requirementKey && !noRequirements ? { requirementKey } : {}),
    cells,
    missing,
    complete: !noRequirements && missing.length === 0,
    ...(note ? { note } : {}),
  };
}

export function computeCoverage(input: {
  readonly catalog: RouteCatalog;
  readonly tickets: readonly TicketInfo[];
  readonly observations: readonly Observation[];
  readonly generatedAt: string;
  readonly problems?: readonly string[];
}): CoverageReport {
  const { catalog, tickets, observations, generatedAt } = input;
  const byTicket = new Map<string, Observation[]>();
  for (const o of observations) {
    byTicket.set(o.ticket, [...(byTicket.get(o.ticket) ?? []), o]);
  }

  const covered = tickets.map((info) => {
    const key = requirementKeyFor(info.track, info.archetype);
    const groups = key ? catalog.requirements.get(key) : undefined;
    return coverTicket(info, groups, key, byTicket.get(info.id) ?? []);
  });

  const exercised = new Set(observations.map((o) => o.route));
  const routesNeverExercised = [...catalog.routes.keys()].filter((r) => !exercised.has(r));

  const unknown = [...new Set(observations.filter((o) => !catalog.routes.has(o.route)).map((o) => `${o.route}|${o.ticket}`))]
    .map((pair) => {
      const [route, ticket] = pair.split("|");
      return `unknown route '${route}' recorded for ticket '${ticket}' (not in routes.json)`;
    });

  return {
    generatedAt,
    tickets: covered,
    routesNeverExercised,
    problems: [...(input.problems ?? []), ...unknown],
  };
}

/** Unsatisfied required groups, ignoring groups made only of terminal routes (promote, ship). */
export function blockingRoutes(t: TicketCoverage, catalog: RouteCatalog): string[] {
  if (!t.requirementKey) return [t.note ?? "no route requirements"];
  const groups = catalog.requirements.get(t.requirementKey) ?? [];
  const states = new Map(t.cells.map((c) => [c.route, c.state]));
  return groups
    .filter((g) => !g.every((r) => catalog.routes.get(r)?.terminal === true))
    .filter((g) => !g.some((r) => states.get(r) === "PASS"))
    .map(groupLabel);
}
