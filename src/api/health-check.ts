#!/usr/bin/env node
import { getSystemHealth } from "../services/health.ts";

const report = getSystemHealth();
process.stdout.write(`${JSON.stringify(report)}\n`);
process.exit(0);
