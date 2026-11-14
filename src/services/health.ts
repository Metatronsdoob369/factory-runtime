import os from "node:os";

export interface HealthReport {
  status: "healthy" | "degraded";
  uptimeSec: number;
  memoryUsageMb: number;
  timestampIso: string;
  circuitOpen: boolean;
}

/**
 * System Health & Telemetry service.
 * Free-memory gate: healthy when free percentage > 10%, else degraded.
 */
export function getSystemHealth(): HealthReport {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const freePct = totalMem > 0 ? (freeMem / totalMem) * 100 : 0;
  const status: HealthReport["status"] = freePct > 10 ? "healthy" : "degraded";

  return {
    status,
    uptimeSec: process.uptime(),
    memoryUsageMb: process.memoryUsage().rss / 1024 / 1024,
    timestampIso: new Date().toISOString(),
    circuitOpen: status === "degraded",
  };
}

export function exitCodeForReport(report: HealthReport): number {
  return report.status !== "healthy" || report.circuitOpen ? 1 : 0;
}
