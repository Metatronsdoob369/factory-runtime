import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { exitCodeForReport, getSystemHealth, type HealthReport } from "../../src/services/health.ts";

const ISO_8601 =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

const REQUIRED_KEYS: (keyof HealthReport)[] = [
  "status",
  "uptimeSec",
  "memoryUsageMb",
  "timestampIso",
  "circuitOpen",
];

describe("getSystemHealth", () => {
  it("returns all HealthReport keys with correct types", () => {
    const report = getSystemHealth();

    for (const key of REQUIRED_KEYS) {
      assert.ok(key in report, `missing key: ${key}`);
    }

    assert.ok(report.status === "healthy" || report.status === "degraded");
    assert.equal(typeof report.uptimeSec, "number");
    assert.equal(typeof report.memoryUsageMb, "number");
    assert.equal(typeof report.timestampIso, "string");
    assert.equal(typeof report.circuitOpen, "boolean");
  });

  it("uptimeSec >= 0 and timestampIso is ISO-8601", () => {
    const report = getSystemHealth();
    assert.ok(report.uptimeSec >= 0);
    assert.match(report.timestampIso, ISO_8601);
  });
});

function sampleReport(overrides: Partial<HealthReport>): HealthReport {
  return {
    status: "healthy",
    uptimeSec: 1,
    memoryUsageMb: 1,
    timestampIso: "2026-11-14T00:00:00.000Z",
    circuitOpen: false,
    ...overrides,
  };
}

describe("exitCodeForReport", () => {
  it("returns 0 for healthy with circuitOpen false", () => {
    assert.equal(
      exitCodeForReport(sampleReport({ status: "healthy", circuitOpen: false })),
      0,
    );
  });

  it("returns 1 for degraded", () => {
    assert.equal(
      exitCodeForReport(sampleReport({ status: "degraded", circuitOpen: false })),
      1,
    );
  });

  it("returns 1 when circuitOpen is true", () => {
    assert.equal(
      exitCodeForReport(sampleReport({ status: "healthy", circuitOpen: true })),
      1,
    );
  });
});
