import * as fs from "node:fs";
import * as path from "node:path";

export const TRACKS = ["software", "spatial-3d"] as const;
export const RISK_TIERS = ["low", "medium", "high"] as const;
export const TICKET_STATUSES = [
  "draft",
  "specified",
  "ready",
  "running",
  "converged",
  "done",
  "blocked",
] as const;
export const BOARD_MODES = ["solo", "team"] as const;

export type Track = (typeof TRACKS)[number];
export type RiskTier = (typeof RISK_TIERS)[number];
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export type BoardMode = (typeof BOARD_MODES)[number];

export interface TicketContract {
  ticket_id: string;
  track: Track;
  risk_tier: RiskTier;
  status: TicketStatus;
  in_scope: string[];
  non_goals: string[];
  objective: string;
}

export interface BoardRow {
  ticketId: string;
  feature: string;
  status: string;
  mode: string;
  runs: string;
  dependencies: string;
}

const TICKET_ID_RE = /^[A-Za-z0-9._-]+$/;

function isTrack(value: string): value is Track {
  return (TRACKS as readonly string[]).includes(value);
}

function isRiskTier(value: string): value is RiskTier {
  return (RISK_TIERS as readonly string[]).includes(value);
}

function isTicketStatus(value: string): value is TicketStatus {
  return (TICKET_STATUSES as readonly string[]).includes(value);
}

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseScalarList(raw: string[]): string[] {
  const items: string[] = [];
  for (const line of raw) {
    const match = line.match(/^\s*-\s+(.+)$/);
    if (match) {
      items.push(stripQuotes(match[1]));
    }
  }
  return items;
}

export function parseTicketFrontmatter(rdText: string): TicketContract {
  if (!rdText.startsWith("---")) {
    throw new Error("rd.md missing YAML frontmatter (must start with ---)");
  }
  const end = rdText.indexOf("\n---", 3);
  if (end === -1) {
    throw new Error("rd.md YAML frontmatter is not terminated with ---");
  }
  const yaml = rdText.slice(4, end);
  const lines = yaml.split(/\r?\n/);

  const scalars = new Map<string, string>();
  const lists = new Map<string, string[]>();
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith("#")) {
      i += 1;
      continue;
    }
    const kv = line.match(/^([A-Za-z0-9_]+):\s*(.*)$/);
    if (!kv) {
      i += 1;
      continue;
    }
    const key = kv[1];
    const rest = kv[2];
    if (rest === "" || rest === "|" || rest === ">" || rest === ">-") {
      const block: string[] = [];
      i += 1;
      if (rest === "") {
        const listLines: string[] = [];
        while (i < lines.length && /^\s+-\s+/.test(lines[i])) {
          listLines.push(lines[i]);
          i += 1;
        }
        lists.set(key, parseScalarList(listLines));
        continue;
      }
      while (i < lines.length && (lines[i].startsWith("  ") || lines[i].startsWith("\t") || lines[i] === "")) {
        block.push(lines[i].replace(/^\s{2}/, ""));
        i += 1;
      }
      scalars.set(key, block.join("\n").trim());
      continue;
    }
    scalars.set(key, stripQuotes(rest));
    i += 1;
  }

  const ticketId = scalars.get("ticket_id") ?? "";
  const track = scalars.get("track") ?? "";
  const riskTier = scalars.get("risk_tier") ?? "";
  const status = scalars.get("status") ?? "";
  const objective = scalars.get("objective") ?? "";
  const inScope = lists.get("in_scope") ?? [];
  const nonGoals = lists.get("non_goals") ?? [];

  if (!TICKET_ID_RE.test(ticketId)) {
    throw new Error(`invalid ticket_id '${ticketId}'`);
  }
  if (!isTrack(track)) {
    throw new Error(`invalid track '${track}' (expected software|spatial-3d)`);
  }
  if (!isRiskTier(riskTier)) {
    throw new Error(`invalid risk_tier '${riskTier}' (expected low|medium|high)`);
  }
  if (!isTicketStatus(status)) {
    throw new Error(`invalid status '${status}'`);
  }
  if (inScope.length === 0) {
    throw new Error("in_scope must be a non-empty path list");
  }
  if (nonGoals.length === 0) {
    throw new Error("non_goals must be a non-empty list");
  }
  if (!objective) {
    throw new Error("objective is required");
  }

  return {
    ticket_id: ticketId,
    track,
    risk_tier: riskTier,
    status,
    in_scope: inScope,
    non_goals: nonGoals,
    objective,
  };
}

export function loadTicketContract(factoryRoot: string, ticketId: string): TicketContract {
  const rdPath = path.join(factoryRoot, "specs", "tickets", ticketId, "rd.md");
  if (!fs.existsSync(rdPath)) {
    throw new Error(`missing ${rdPath}`);
  }
  const contract = parseTicketFrontmatter(fs.readFileSync(rdPath, "utf8"));
  if (contract.ticket_id !== ticketId) {
    throw new Error(`rd.md ticket_id '${contract.ticket_id}' does not match directory '${ticketId}'`);
  }
  return contract;
}

export function isExecutableFile(filePath: string): boolean {
  try {
    const st = fs.statSync(filePath);
    if (!st.isFile()) return false;
    fs.accessSync(filePath, fs.constants.X_OK);
    return (st.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

export function ticketDirSatisfiesSchema(
  factoryRoot: string,
  ticketId: string
): { ok: boolean; detail: string } {
  try {
    loadTicketContract(factoryRoot, ticketId);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, detail: message };
  }
  const dir = path.join(factoryRoot, "specs", "tickets", ticketId);
  const evalPath = path.join(dir, "eval.md");
  const evalsPath = path.join(dir, "run_evals.sh");
  if (!fs.existsSync(evalPath)) {
    return { ok: false, detail: `missing ${evalPath}` };
  }
  if (!isExecutableFile(evalsPath)) {
    return { ok: false, detail: `missing or non-executable ${evalsPath}` };
  }
  return { ok: true, detail: `${ticketId} schema complete` };
}

function splitRow(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|")) return [];
  return trimmed
    .split("|")
    .slice(1, -1)
    .map((cell) => cell.trim().replace(/^\*\*|\*\*$/g, ""));
}

export function parseBoardTable(boardText: string): BoardRow[] {
  const lines = boardText.split(/\r?\n/);
  let header: string[] = [];
  const rows: BoardRow[] = [];
  for (const line of lines) {
    if (!line.trim().startsWith("|")) continue;
    if (/^\s*\|[\s:|-]+\|\s*$/.test(line)) continue;
    const cells = splitRow(line);
    if (cells.length < 4) continue;
    if (header.length === 0) {
      header = cells.map((c) => c.toLowerCase());
      continue;
    }
    const get = (names: string[], fallbackIndex: number): string => {
      const idx = header.findIndex((h) => names.some((n) => h.includes(n)));
      return (idx >= 0 ? cells[idx] : cells[fallbackIndex]) ?? "";
    };
    rows.push({
      ticketId: get(["ticket"], 0),
      feature: get(["feature", "component"], 1),
      status: get(["status"], 2).toLowerCase(),
      mode: get(["mode"], 3).toLowerCase(),
      runs: get(["runs"], 4),
      dependencies: get(["depend"], 5),
    });
  }
  return rows;
}

export function upsertBoardReadyRow(
  boardText: string,
  contract: TicketContract,
  extras?: { mode?: BoardMode; runs?: string; dependencies?: string }
): string {
  const mode = extras?.mode ?? "solo";
  const runs = extras?.runs ?? "standalone";
  const dependencies = extras?.dependencies ?? "None";
  const feature = contract.objective.replace(/\s+/g, " ").slice(0, 80);
  const newRow = `| ${contract.ticket_id} | ${feature} | ready | ${mode} | ${runs} | ${dependencies} |`;

  const lines = boardText.split(/\r?\n/);
  let headerIdx = -1;
  let sepIdx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (headerIdx === -1 && lines[i].includes("Ticket ID") && lines[i].includes("Status")) {
      headerIdx = i;
      continue;
    }
    if (headerIdx !== -1 && sepIdx === -1 && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i])) {
      sepIdx = i;
      break;
    }
  }

  const header =
    "| Ticket ID | Feature / Component | Status | Mode | Runs | Dependencies |";
  const sep = "| :--- | :--- | :--- | :--- | :--- | :--- |";

  if (headerIdx === -1) {
    const body = boardText.trimEnd();
    return `${body}\n\n${header}\n${sep}\n${newRow}\n`;
  }

  const out: string[] = [];
  let replaced = false;
  for (let i = 0; i < lines.length; i += 1) {
    if (i === headerIdx) {
      out.push(header);
      continue;
    }
    if (i === sepIdx) {
      out.push(sep);
      continue;
    }
    if (headerIdx !== -1 && i > (sepIdx === -1 ? headerIdx : sepIdx) && lines[i].trim().startsWith("|")) {
      const cells = splitRow(lines[i]);
      const rowId = (cells[0] ?? "").replace(/\*\*/g, "");
      if (rowId === contract.ticket_id) {
        out.push(newRow);
        replaced = true;
        continue;
      }
    }
    out.push(lines[i]);
  }
  if (!replaced) {
    if (out.length > 0 && out[out.length - 1] !== "") {
      out.push(newRow);
    } else {
      out.splice(out.length, 0, newRow);
    }
  }
  return `${out.join("\n").trimEnd()}\n`;
}

export function boardRowForTicket(boardText: string, ticketId: string): BoardRow | undefined {
  return parseBoardTable(boardText).find((row) => row.ticketId === ticketId);
}
