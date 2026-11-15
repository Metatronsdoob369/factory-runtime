import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { loadTicketContract } from "../ticket-schema.ts";
import {
  softwareObservations,
  type Freshness,
  type Observation,
  type SoftwareEvidence,
  type TicketInfo,
} from "./compute.ts";
import {
  parseCatalog,
  parseLedger,
  TICKET_ID_RE,
  type LedgerEntry,
  type LedgerParseResult,
  type RouteCatalog,
} from "./model.ts";

export const CATALOG_REL = path.join("factory", "locked_evals", "routes.json");
export const COVERAGE_DIR_REL = path.join("memory", "coverage");

export function ledgerPath(root: string): string {
  return process.env.FACTORY_COVERAGE_LEDGER || path.join(root, COVERAGE_DIR_REL, "ledger.jsonl");
}

export function readCatalog(root: string): RouteCatalog {
  const file = path.join(root, CATALOG_REL);
  return parseCatalog(JSON.parse(fs.readFileSync(file, "utf8")));
}

export function readLedger(file: string): LedgerParseResult {
  if (!fs.existsSync(file)) return { entries: [], problems: [] };
  return parseLedger(fs.readFileSync(file, "utf8"));
}

/** One appendFileSync call per entry, so concurrent writers never interleave a line. */
export function appendLedger(file: string, entry: LedgerEntry): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, { encoding: "utf8", flag: "a" });
}

export function sha256File(file: string): string {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.allocUnsafe(8 * 1024 * 1024);
    let read = 0;
    while ((read = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

export function ledgerObservations(entries: readonly LedgerEntry[]): Observation[] {
  const cache = new Map<string, string>();
  const currentSha = (file: string): string | undefined => {
    if (!fs.existsSync(file)) return undefined;
    const st = fs.statSync(file);
    const key = `${file}|${st.size}|${st.mtimeMs}`;
    const known = cache.get(key);
    if (known) return known;
    const sha = sha256File(file);
    cache.set(key, sha);
    return sha;
  };
  return entries.map((e) => {
    let freshness: Freshness = "fresh";
    let staleReason: string | undefined;
    if (e.path && e.sha256) {
      const now = currentSha(e.path);
      if (now === undefined) {
        freshness = "missing";
        staleReason = `${e.path} no longer exists`;
      } else if (now !== e.sha256) {
        freshness = "stale";
        staleReason = `${path.basename(e.path)} changed after this check`;
      }
    }
    return { ...e, source: "ledger" as const, freshness, ...(staleReason ? { staleReason } : {}) };
  });
}

interface StageManifest {
  readonly ticketId: string;
  readonly archetype?: string;
}

function readStageManifests(root: string): StageManifest[] {
  const worktrees = path.join(root, "worktrees");
  if (!fs.existsSync(worktrees)) return [];
  const out: StageManifest[] = [];
  for (const wt of fs.readdirSync(worktrees)) {
    const stagesDir = path.join(worktrees, wt, "icm_stages");
    if (!fs.existsSync(stagesDir)) continue;
    for (const id of fs.readdirSync(stagesDir)) {
      const file = path.join(stagesDir, id, "stage-manifest.json");
      if (!fs.existsSync(file)) continue;
      const raw: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
      if (typeof raw === "object" && raw !== null && "ticketId" in raw && typeof raw.ticketId === "string") {
        const archetype = "archetype" in raw && typeof raw.archetype === "string" ? raw.archetype : undefined;
        out.push({ ticketId: raw.ticketId, ...(archetype ? { archetype } : {}) });
      }
    }
  }
  return out;
}

export function discoverTickets(
  root: string,
  catalog: RouteCatalog,
  entries: readonly LedgerEntry[],
): { tickets: TicketInfo[]; problems: string[] } {
  const problems: string[] = [];
  const found = new Map<string, TicketInfo>();

  const specsDir = path.join(root, "specs", "tickets");
  for (const id of fs.existsSync(specsDir) ? fs.readdirSync(specsDir) : []) {
    if (id.startsWith("_") || !TICKET_ID_RE.test(id)) continue;
    if (!fs.statSync(path.join(specsDir, id)).isDirectory()) continue;
    try {
      found.set(id, { id, track: loadTicketContract(root, id).track });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      found.set(id, { id, track: "unknown", note: `rd.md unreadable: ${message}` });
    }
  }

  try {
    for (const m of readStageManifests(root)) {
      const prior = found.get(m.ticketId);
      found.set(m.ticketId, {
        ...(prior ?? {}),
        id: m.ticketId,
        track: "spatial-3d",
        ...(m.archetype ? { archetype: m.archetype } : {}),
      });
    }
  } catch (err) {
    problems.push(`stage manifests: ${err instanceof Error ? err.message : String(err)}`);
  }

  const ledgerOnly = [...new Set(entries.map((e) => e.ticket))].filter((id) => !found.has(id));
  for (const id of ledgerOnly) {
    const tracks = new Set(entries.filter((e) => e.ticket === id).map((e) => catalog.routes.get(e.route)?.track));
    const track = tracks.size === 1 && tracks.has("spatial-3d") ? "spatial-3d" : "unknown";
    found.set(id, { id, track, note: "seen only in the ledger (no ticket spec or stage manifest)" });
  }

  const tickets = [...found.values()].sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
  return { tickets, problems };
}

function branchHead(root: string, ticket: string): string | undefined {
  const res = spawnSync("git", ["rev-parse", "--verify", "--quiet", `refs/heads/feat/${ticket}`], {
    cwd: root,
    encoding: "utf8",
  });
  return res.status === 0 ? res.stdout.trim() : undefined;
}

export function loadSoftwareEvidence(root: string, ticket: string): { evidence: SoftwareEvidence; problems: string[] } {
  const problems: string[] = [];
  const proofRel = path.join("factory", "04_proof", ticket, "proof.json");
  const shipRel = path.join("factory", "06_ship", `${ticket}_shipped.md`);
  let proof: SoftwareEvidence["proof"];

  const proofFile = path.join(root, proofRel);
  if (fs.existsSync(proofFile)) {
    try {
      const raw: unknown = JSON.parse(fs.readFileSync(proofFile, "utf8"));
      if (
        typeof raw === "object" &&
        raw !== null &&
        "ticketEvalsPassed" in raw &&
        typeof raw.ticketEvalsPassed === "boolean" &&
        "lockedOraclePassed" in raw &&
        typeof raw.lockedOraclePassed === "boolean" &&
        "reviewLoop" in raw &&
        typeof raw.reviewLoop === "string"
      ) {
        const headCommit = "headCommit" in raw && typeof raw.headCommit === "string" ? raw.headCommit : undefined;
        const timestamp = "timestamp" in raw && typeof raw.timestamp === "string" ? raw.timestamp : undefined;
        proof = {
          path: proofRel,
          ticketEvalsPassed: raw.ticketEvalsPassed,
          lockedOraclePassed: raw.lockedOraclePassed,
          reviewLoop: raw.reviewLoop,
          ...(headCommit ? { headCommit } : {}),
          ...(timestamp ? { timestamp } : {}),
        };
      } else {
        problems.push(`${proofRel}: missing ticketEvalsPassed, lockedOraclePassed, or reviewLoop`);
      }
    } catch (err) {
      problems.push(`${proofRel}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const shipFile = path.join(root, shipRel);
  const shipReceipt = fs.existsSync(shipFile)
    ? { path: shipRel, ts: fs.statSync(shipFile).mtime.toISOString() }
    : undefined;
  const head = branchHead(root, ticket);

  return {
    evidence: { ...(proof ? { proof } : {}), ...(shipReceipt ? { shipReceipt } : {}), ...(head ? { branchHead: head } : {}) },
    problems,
  };
}

export function receiptObservations(
  root: string,
  tickets: readonly TicketInfo[],
): { observations: Observation[]; problems: string[] } {
  const results = tickets
    .filter((t) => t.track === "software")
    .map((t) => {
      const { evidence, problems } = loadSoftwareEvidence(root, t.id);
      return { observations: softwareObservations(t.id, evidence), problems };
    });
  return {
    observations: results.flatMap((r) => r.observations),
    problems: results.flatMap((r) => r.problems),
  };
}
