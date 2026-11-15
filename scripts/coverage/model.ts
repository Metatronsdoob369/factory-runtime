import { TRACKS, type Track } from "../ticket-schema.ts";

export const VERDICTS = ["PASS", "FIX", "FAIL", "ERROR"] as const;
export type Verdict = (typeof VERDICTS)[number];

export const ROUTE_ID_RE = /^[a-z0-9]+(?:[.-][a-z0-9]+)+$|^[a-z0-9]+$/;
export const TICKET_ID_RE = /^[A-Za-z0-9._-]+$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const REQUIREMENT_KEY_RE = /^(software|spatial-3d:[a-z0-9-]+)$/;

export interface RouteSpec {
  readonly id: string;
  readonly track: Track;
  readonly stage: string;
  readonly kind: string;
  readonly command: string;
  readonly terminal: boolean;
}

/** Each requirement is an any-of group; a plain route is a group of one. */
export type RequirementGroups = readonly (readonly string[])[];

export interface RouteCatalog {
  readonly version: 1;
  readonly routes: ReadonlyMap<string, RouteSpec>;
  readonly requirements: ReadonlyMap<string, RequirementGroups>;
}

export interface LedgerEntry {
  readonly ts: string;
  readonly ticket: string;
  readonly route: string;
  readonly verdict: Verdict;
  readonly item?: string;
  readonly path?: string;
  readonly sha256?: string;
  readonly receipt?: string;
  readonly by?: string;
  readonly gate?: string;
  readonly note?: string;
}

export interface LedgerParseResult {
  readonly entries: readonly LedgerEntry[];
  readonly problems: readonly string[];
}

const OPTIONAL_ENTRY_FIELDS = ["item", "path", "receipt", "by", "gate", "note"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTrack(value: unknown): value is Track {
  return typeof value === "string" && (TRACKS as readonly string[]).includes(value);
}

export function isVerdict(value: unknown): value is Verdict {
  return typeof value === "string" && (VERDICTS as readonly string[]).includes(value);
}

function requireText(obj: Record<string, unknown>, key: string, where: string): string {
  const value = obj[key];
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${where}: '${key}' must be a non-empty string`);
  }
  return value;
}

function parseRoute(id: string, raw: unknown): RouteSpec {
  const where = `route '${id}'`;
  if (!ROUTE_ID_RE.test(id)) {
    throw new Error(`${where}: route id must be lowercase words joined by '.' or '-'`);
  }
  if (!isRecord(raw)) {
    throw new Error(`${where}: must be an object`);
  }
  if (!isTrack(raw.track)) {
    throw new Error(`${where}: track must be one of ${TRACKS.join(", ")}`);
  }
  if (raw.terminal !== undefined && typeof raw.terminal !== "boolean") {
    throw new Error(`${where}: 'terminal' must be a boolean`);
  }
  return {
    id,
    track: raw.track,
    stage: requireText(raw, "stage", where),
    kind: requireText(raw, "kind", where),
    command: requireText(raw, "command", where),
    terminal: raw.terminal === true,
  };
}

function parseRequirementGroups(
  key: string,
  raw: unknown,
  routes: ReadonlyMap<string, RouteSpec>,
): RequirementGroups {
  const where = `requirements '${key}'`;
  if (!REQUIREMENT_KEY_RE.test(key)) {
    throw new Error(`${where}: key must be 'software' or 'spatial-3d:<archetype>'`);
  }
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error(`${where}: must be a non-empty array`);
  }
  const track = key === "software" ? "software" : "spatial-3d";
  const seen = new Set<string>();
  return raw.map((entry: unknown) => {
    const group = typeof entry === "string" ? [entry] : entry;
    if (!Array.isArray(group) || group.length === 0 || !group.every((r) => typeof r === "string")) {
      throw new Error(`${where}: each entry must be a route id or a non-empty array of route ids`);
    }
    for (const routeId of group as string[]) {
      const spec = routes.get(routeId);
      if (!spec) {
        throw new Error(`${where}: unknown route '${routeId}'`);
      }
      if (spec.track !== track) {
        throw new Error(`${where}: route '${routeId}' belongs to track '${spec.track}', not '${track}'`);
      }
      if (seen.has(routeId)) {
        throw new Error(`${where}: route '${routeId}' is listed twice`);
      }
      seen.add(routeId);
    }
    return [...(group as string[])];
  });
}

export function parseCatalog(raw: unknown): RouteCatalog {
  if (!isRecord(raw)) {
    throw new Error("route catalog must be a JSON object");
  }
  if (raw.version !== 1) {
    throw new Error("route catalog version must be 1");
  }
  if (!isRecord(raw.routes) || Object.keys(raw.routes).length === 0) {
    throw new Error("route catalog needs a non-empty 'routes' object");
  }
  if (!isRecord(raw.requirements)) {
    throw new Error("route catalog needs a 'requirements' object");
  }
  const routes = new Map<string, RouteSpec>(
    Object.entries(raw.routes).map(([id, spec]) => [id, parseRoute(id, spec)]),
  );
  const requirements = new Map<string, RequirementGroups>(
    Object.entries(raw.requirements).map(([key, groups]) => [key, parseRequirementGroups(key, groups, routes)]),
  );
  return { version: 1, routes, requirements };
}

export function requirementKeyFor(track: Track | "unknown", archetype?: string): string | undefined {
  if (track === "software") return "software";
  if (track === "spatial-3d" && archetype) return `spatial-3d:${archetype}`;
  return undefined;
}

export function parseLedgerEntry(raw: unknown): LedgerEntry {
  if (!isRecord(raw)) {
    throw new Error("entry must be a JSON object");
  }
  const ts = requireText(raw, "ts", "entry");
  if (Number.isNaN(Date.parse(ts))) {
    throw new Error(`invalid ts '${ts}'`);
  }
  const ticket = requireText(raw, "ticket", "entry");
  if (!TICKET_ID_RE.test(ticket)) {
    throw new Error(`invalid ticket id '${ticket}'`);
  }
  const route = requireText(raw, "route", "entry");
  if (!ROUTE_ID_RE.test(route)) {
    throw new Error(`invalid route id '${route}'`);
  }
  if (!isVerdict(raw.verdict)) {
    throw new Error(`invalid verdict '${String(raw.verdict)}' (expected ${VERDICTS.join(", ")})`);
  }
  if (raw.sha256 !== undefined && raw.sha256 !== null && (typeof raw.sha256 !== "string" || !SHA256_RE.test(raw.sha256))) {
    throw new Error("sha256 must be 64 lowercase hex characters");
  }
  const optional = Object.fromEntries(
    OPTIONAL_ENTRY_FIELDS.filter((k) => typeof raw[k] === "string" && raw[k] !== "").map((k) => [k, raw[k]]),
  );
  return {
    ts,
    ticket,
    route,
    verdict: raw.verdict,
    ...optional,
    ...(typeof raw.sha256 === "string" ? { sha256: raw.sha256 } : {}),
  };
}

export function parseLedger(text: string): LedgerParseResult {
  const entries: LedgerEntry[] = [];
  const problems: string[] = [];
  text.split("\n").forEach((line, index) => {
    if (line.trim() === "") return;
    const lineNo = index + 1;
    try {
      entries.push(parseLedgerEntry(JSON.parse(line)));
    } catch (err) {
      problems.push(`ledger line ${lineNo}: ${err instanceof Error ? err.message : String(err)}`);
    }
  });
  return { entries, problems };
}
