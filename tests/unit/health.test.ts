import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getSystemHealth, type HealthReport } from "../../src/services/health.ts";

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
