#!/usr/bin/env node
import { exitCodeForReport, getSystemHealth } from "../services/health.ts";

const report = getSystemHealth();
if (process.env.HEALTH_FORCE_STATUS === "degraded") {
  report.status = "degraded";
  report.circuitOpen = true;
}
process.stdout.write(`${JSON.stringify(report)}\n`);
process.exit(exitCodeForReport(report));
