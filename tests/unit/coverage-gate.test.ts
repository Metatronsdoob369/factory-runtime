import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { parseLedger } from "../../scripts/coverage/model.ts";

const GATE_PY = "/home/themachinist/.venvs/flyover/bin/python";
const GATE_SCRIPT = "/home/themachinist/.claude/skills/spatial-media-factory/scripts/verify_artifact_gate.py";
const ONE_PIXEL_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

const available = fs.existsSync(GATE_PY) && fs.existsSync(GATE_SCRIPT);

function runGate(args: string[], ledger: string) {
  return spawnSync(GATE_PY, [GATE_SCRIPT, ...args], {
    encoding: "utf8",
    env: { ...process.env, FACTORY_COVERAGE_LEDGER: ledger },
  });
}

describe("verify_artifact_gate.py coverage flags", { skip: !available && "spatial gate not installed" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "coverage-gate-"));
  const png = path.join(dir, "frame_001.png");
  fs.writeFileSync(png, Buffer.from(ONE_PIXEL_PNG, "base64"));

  it("appends one ledger line and writes the receipt when --ticket and --route are given", () => {
    const ledger = path.join(dir, "ledger-a.jsonl");
    const receipt = path.join(dir, "receipt.json");
    const res = runGate(
      ["media", png, "--width", "1", "--ticket", "tkt-test", "--route", "stills.media", "--receipt", receipt],
      ledger,
    );
    assert.equal(res.status, 0, res.stderr);
    assert.equal(JSON.parse(res.stdout).passed, true);
    assert.equal(JSON.parse(fs.readFileSync(receipt, "utf8")).passed, true);

    const parsed = parseLedger(fs.readFileSync(ledger, "utf8"));
    assert.deepEqual(parsed.problems, []);
    assert.equal(parsed.entries.length, 1);
    const e = parsed.entries[0];
    assert.equal(e.ticket, "tkt-test");
    assert.equal(e.route, "stills.media");
    assert.equal(e.verdict, "PASS");
    assert.equal(e.item, "frame_001.png");
    assert.equal(e.path, png);
    assert.equal(e.receipt, receipt);
    assert.match(e.sha256 ?? "", /^[0-9a-f]{64}$/);
  });

  it("records a failed check as FAIL", () => {
    const ledger = path.join(dir, "ledger-b.jsonl");
    const res = runGate(["media", png, "--width", "2", "--ticket", "tkt-test", "--route", "stills.media"], ledger);
    assert.equal(res.status, 1);
    assert.equal(parseLedger(fs.readFileSync(ledger, "utf8")).entries[0].verdict, "FAIL");
  });

  it("records a crashed check as ERROR", () => {
    const ledger = path.join(dir, "ledger-c.jsonl");
    const res = runGate(["media", path.join(dir, "absent.png"), "--ticket", "tkt-test", "--route", "stills.media"], ledger);
    assert.equal(res.status, 1);
    assert.equal(parseLedger(fs.readFileSync(ledger, "utf8")).entries[0].verdict, "ERROR");
  });

  it("refuses --route without --ticket and writes nothing", () => {
    const ledger = path.join(dir, "ledger-d.jsonl");
    const res = runGate(["media", png, "--route", "stills.media"], ledger);
    assert.equal(res.status, 2);
    assert.equal(fs.existsSync(ledger), false);
  });

  it("writes no ledger line without coverage flags", () => {
    const ledger = path.join(dir, "ledger-e.jsonl");
    const res = runGate(["media", png], ledger);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(fs.existsSync(ledger), false);
  });
});
