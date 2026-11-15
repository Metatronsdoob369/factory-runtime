import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  parseCatalog,
  parseLedger,
  requirementKeyFor,
  type LedgerEntry,
  type RouteCatalog,
} from "../../scripts/coverage/model.ts";
import {
  blockingRoutes,
  computeCoverage,
  softwareObservations,
  type Observation,
  type TicketInfo,
} from "../../scripts/coverage/compute.ts";
import { renderMarkdown } from "../../scripts/coverage/render.ts";

const FACTORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const CATALOG_RAW = {
  version: 1,
  routes: {
    "vram.preflight": { track: "spatial-3d", stage: "01_brief", kind: "gpu", command: "gate vram" },
    "mesh.gate": { track: "spatial-3d", stage: "02_still_or_mesh", kind: "mesh", command: "gate glb" },
    "stl.gate": { track: "spatial-3d", stage: "03_scene_or_animate", kind: "cad", command: "gate stl" },
    "cad.roundtrip": { track: "spatial-3d", stage: "03_scene_or_animate", kind: "cad", command: "cadcraft" },
    promote: { track: "spatial-3d", stage: "05_deploy", kind: "ticket", command: "promote", terminal: true },
    "ticket.evals": { track: "software", stage: "04_proof", kind: "ticket", command: "run_evals.sh" },
    "locked.oracle": { track: "software", stage: "04_proof", kind: "ticket", command: "oracle" },
    "review.loop": { track: "software", stage: "05_review", kind: "ticket", command: "review-loop" },
    ship: { track: "software", stage: "06_ship", kind: "ticket", command: "ship", terminal: true },
  },
  requirements: {
    software: ["ticket.evals", "locked.oracle", "review.loop", "ship"],
    "spatial-3d:aerial-rising-reveal": ["vram.preflight", "mesh.gate", "promote"],
    "spatial-3d:parametric-cad-brep": [["stl.gate", "cad.roundtrip"], "promote"],
  },
};

function catalog(): RouteCatalog {
  return parseCatalog(structuredClone(CATALOG_RAW));
}

function obs(partial: Partial<Observation> & Pick<Observation, "ticket" | "route" | "verdict">): Observation {
  return {
    ts: "2026-11-15T10:00:00.000Z",
    source: "ledger",
    freshness: "fresh",
    ...partial,
  };
}

const AERIAL: TicketInfo = { id: "tkt-pond", track: "spatial-3d", archetype: "aerial-rising-reveal" };
const CAD: TicketInfo = { id: "tkt-rack", track: "spatial-3d", archetype: "parametric-cad-brep" };
const SOFT: TicketInfo = { id: "TKT-009", track: "software" };

describe("parseCatalog", () => {
  it("accepts a well-formed catalog and keeps route order", () => {
    const c = catalog();
    assert.equal(c.routes.size, 9);
    assert.deepEqual([...c.routes.keys()].slice(0, 2), ["vram.preflight", "mesh.gate"]);
    assert.deepEqual(c.requirements.get("spatial-3d:parametric-cad-brep"), [["stl.gate", "cad.roundtrip"], ["promote"]]);
  });

  it("rejects a requirement that names an unknown route", () => {
    const raw = structuredClone(CATALOG_RAW);
    raw.requirements.software = ["ticket.evals", "nope.route"];
    assert.throws(() => parseCatalog(raw), /unknown route 'nope.route'/);
  });

  it("rejects a requirement whose route belongs to another track", () => {
    const raw = structuredClone(CATALOG_RAW);
    raw.requirements.software = ["mesh.gate"];
    assert.throws(() => parseCatalog(raw), /track/);
  });

  it("rejects malformed route ids and unknown tracks", () => {
    const badId = structuredClone(CATALOG_RAW) as { routes: Record<string, unknown> };
    badId.routes["Bad Route"] = { track: "software", stage: "x", kind: "x", command: "x" };
    assert.throws(() => parseCatalog(badId), /route id/);

    const badTrack = structuredClone(CATALOG_RAW) as { routes: Record<string, unknown> };
    badTrack.routes["x.y"] = { track: "hardware", stage: "x", kind: "x", command: "x" };
    assert.throws(() => parseCatalog(badTrack), /track/);
  });
});

describe("requirementKeyFor", () => {
  it("maps software and spatial archetypes, and gives up without an archetype", () => {
    assert.equal(requirementKeyFor("software"), "software");
    assert.equal(requirementKeyFor("spatial-3d", "aerial-rising-reveal"), "spatial-3d:aerial-rising-reveal");
    assert.equal(requirementKeyFor("spatial-3d"), undefined);
    assert.equal(requirementKeyFor("unknown"), undefined);
  });
});

describe("parseLedger", () => {
  it("parses valid lines, skips blanks, and reports bad lines by number", () => {
    const good: LedgerEntry = {
      ts: "2026-11-15T10:00:00.000Z",
      ticket: "tkt-pond",
      route: "mesh.gate",
      verdict: "FIX",
      item: "hero_mesh",
      sha256: "a".repeat(64),
    };
    const text = [
      JSON.stringify(good),
      "",
      "{not json",
      JSON.stringify({ ...good, verdict: "MAYBE" }),
      JSON.stringify({ ...good, ts: "yesterday" }),
      JSON.stringify({ ...good, ticket: "bad id!" }),
    ].join("\n");
    const result = parseLedger(text);
    assert.equal(result.entries.length, 1);
    assert.deepEqual(result.entries[0], good);
    assert.equal(result.problems.length, 4);
    assert.match(result.problems[0], /line 3/);
    assert.match(result.problems[1], /line 4.*verdict/);
  });
});

describe("softwareObservations", () => {
  const proof = {
    path: "factory/04_proof/TKT-009/proof.json",
    ticketEvalsPassed: true,
    lockedOraclePassed: true,
    reviewLoop: "CONVERGED",
    headCommit: "aaaaaaaa11111111",
    timestamp: "2026-11-14T18:01:05.360Z",
  };

  it("turns a converged proof and a ship receipt into four passes", () => {
    const out = softwareObservations("TKT-009", {
      proof,
      shipReceipt: { path: "factory/06_ship/TKT-009_shipped.md", ts: "2026-11-14T19:00:00.000Z" },
      branchHead: "bbbbbbbb22222222",
    });
    assert.deepEqual(
      out.map((o) => [o.route, o.verdict, o.freshness]),
      [
        ["ticket.evals", "PASS", "fresh"],
        ["locked.oracle", "PASS", "fresh"],
        ["review.loop", "PASS", "fresh"],
        ["ship", "PASS", "fresh"],
      ],
    );
  });

  it("marks proof results stale when the unshipped branch moved after the proof", () => {
    const out = softwareObservations("TKT-009", { proof, branchHead: "bbbbbbbb22222222" });
    assert.equal(out.length, 3);
    assert.ok(out.every((o) => o.freshness === "stale"));
    assert.match(out[0].staleReason ?? "", /feat\/TKT-009/);
  });

  it("reports failed evals and an unconverged review as FAIL", () => {
    const out = softwareObservations("TKT-009", {
      proof: { ...proof, ticketEvalsPassed: false, reviewLoop: "ESCALATED" },
    });
    assert.equal(out.find((o) => o.route === "ticket.evals")?.verdict, "FAIL");
    assert.equal(out.find((o) => o.route === "review.loop")?.verdict, "FAIL");
  });

  it("returns nothing when there is no evidence", () => {
    assert.deepEqual(softwareObservations("TKT-009", {}), []);
  });
});

describe("computeCoverage", () => {
  const at = "2026-11-15T12:00:00.000Z";

  it("shows every required software route as a gap when nothing has run", () => {
    const report = computeCoverage({ catalog: catalog(), tickets: [SOFT], observations: [], generatedAt: at });
    const t = report.tickets[0];
    assert.equal(t.complete, false);
    assert.deepEqual(t.missing, ["ticket.evals", "locked.oracle", "review.loop", "ship"]);
    assert.ok(t.cells.every((c) => c.state === "GAP" && c.required));
  });

  it("uses the latest observation per route, so a later FIX overrides an earlier PASS", () => {
    const report = computeCoverage({
      catalog: catalog(),
      tickets: [AERIAL],
      observations: [
        obs({ ticket: "tkt-pond", route: "mesh.gate", verdict: "FIX", ts: "2026-11-15T11:00:00.000Z" }),
        obs({ ticket: "tkt-pond", route: "mesh.gate", verdict: "PASS", ts: "2026-11-15T10:00:00.000Z" }),
        obs({ ticket: "tkt-pond", route: "vram.preflight", verdict: "PASS" }),
      ],
      generatedAt: at,
    });
    const t = report.tickets[0];
    assert.equal(t.cells.find((c) => c.route === "mesh.gate")?.state, "FIX");
    assert.deepEqual(t.missing, ["mesh.gate", "promote"]);
  });

  it("does not let a stale or missing artifact satisfy a route", () => {
    const report = computeCoverage({
      catalog: catalog(),
      tickets: [AERIAL],
      observations: [
        obs({ ticket: "tkt-pond", route: "mesh.gate", verdict: "PASS", freshness: "stale" }),
        obs({ ticket: "tkt-pond", route: "vram.preflight", verdict: "PASS", freshness: "missing" }),
      ],
      generatedAt: at,
    });
    const cells = report.tickets[0].cells;
    assert.equal(cells.find((c) => c.route === "mesh.gate")?.state, "STALE");
    assert.equal(cells.find((c) => c.route === "vram.preflight")?.state, "MISSING");
    assert.equal(report.tickets[0].complete, false);
  });

  it("satisfies an either-of group with one member and marks the other not needed", () => {
    const report = computeCoverage({
      catalog: catalog(),
      tickets: [CAD],
      observations: [
        obs({ ticket: "tkt-rack", route: "cad.roundtrip", verdict: "PASS" }),
        obs({ ticket: "tkt-rack", route: "promote", verdict: "PASS" }),
      ],
      generatedAt: at,
    });
    const t = report.tickets[0];
    assert.equal(t.complete, true);
    assert.deepEqual(t.missing, []);
    assert.equal(t.cells.find((c) => c.route === "stl.gate")?.state, "NA");
  });

  it("names both members when an either-of group is unsatisfied", () => {
    const report = computeCoverage({ catalog: catalog(), tickets: [CAD], observations: [], generatedAt: at });
    assert.deepEqual(report.tickets[0].missing, ["stl.gate or cad.roundtrip", "promote"]);
  });

  it("flags a ticket with no requirement set instead of calling it complete", () => {
    const report = computeCoverage({
      catalog: catalog(),
      tickets: [{ id: "tkt-x", track: "spatial-3d" }],
      observations: [obs({ ticket: "tkt-x", route: "mesh.gate", verdict: "PASS" })],
      generatedAt: at,
    });
    const t = report.tickets[0];
    assert.equal(t.requirementKey, undefined);
    assert.equal(t.complete, false);
    assert.match(t.note ?? "", /no route requirements/);
    assert.deepEqual(t.cells.map((c) => [c.route, c.state, c.required]), [["mesh.gate", "PASS", false]]);
  });

  it("lists catalog routes nothing has been through, and unknown routes as problems", () => {
    const report = computeCoverage({
      catalog: catalog(),
      tickets: [AERIAL],
      observations: [
        obs({ ticket: "tkt-pond", route: "mesh.gate", verdict: "PASS" }),
        obs({ ticket: "tkt-pond", route: "made.up", verdict: "PASS" }),
      ],
      generatedAt: at,
    });
    assert.ok(!report.routesNeverExercised.includes("mesh.gate"));
    assert.ok(report.routesNeverExercised.includes("stl.gate"));
    assert.ok(report.problems.some((p) => /unknown route 'made.up'/.test(p)));
  });
});

describe("blockingRoutes", () => {
  it("ignores terminal routes, so promotion can be checked before it runs", () => {
    const c = catalog();
    const report = computeCoverage({
      catalog: c,
      tickets: [AERIAL],
      observations: [
        obs({ ticket: "tkt-pond", route: "vram.preflight", verdict: "PASS" }),
        obs({ ticket: "tkt-pond", route: "mesh.gate", verdict: "PASS" }),
      ],
      generatedAt: "2026-11-15T12:00:00.000Z",
    });
    assert.deepEqual(blockingRoutes(report.tickets[0], c), []);
    assert.deepEqual(report.tickets[0].missing, ["promote"]);
  });
});

describe("renderMarkdown", () => {
  it("renders per-track grids, missing routes, and never-exercised routes", () => {
    const c = catalog();
    const report = computeCoverage({
      catalog: c,
      tickets: [SOFT, AERIAL],
      observations: [obs({ ticket: "tkt-pond", route: "mesh.gate", verdict: "FIX" })],
      generatedAt: "2026-11-15T12:00:00.000Z",
    });
    const md = renderMarkdown(report, c);
    assert.match(md, /## Software tickets/);
    assert.match(md, /\| TKT-009 \| gap \| gap \| gap \| gap \| no \|/);
    assert.match(md, /## Spatial tickets/);
    assert.match(md, /\| tkt-pond \| aerial-rising-reveal \| gap \| FIX \| gap \| no \|/);
    assert.match(md, /## Routes never exercised/);
    assert.match(md, /`stl\.gate`/);
  });
});

describe("factory route catalog (real file)", () => {
  const catalogPath = path.join(FACTORY_ROOT, "factory", "locked_evals", "routes.json");

  it("parses", () => {
    parseCatalog(JSON.parse(fs.readFileSync(catalogPath, "utf8")));
  });

  it("has a requirement set for every spatial archetype", () => {
    const real = parseCatalog(JSON.parse(fs.readFileSync(catalogPath, "utf8")));
    const archetypes = fs
      .readdirSync(path.join(FACTORY_ROOT, "factory", "archetypes"))
      .filter((f) => f.endsWith(".md"))
      .map((f) => f.slice(0, -3));
    assert.ok(archetypes.length > 0);
    for (const a of archetypes) {
      assert.ok(real.requirements.has(`spatial-3d:${a}`), `no coverage requirements for archetype '${a}'`);
    }
    assert.ok(real.requirements.has("software"));
  });
});
