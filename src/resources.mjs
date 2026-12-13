import os from 'node:os';

// One synchronous sample per request. Do not expose the per-CPU records
// (including CPU models and times), process identifiers or environment.
export function resourceSnapshot(system = os, service = process) {
  const { rss, heapUsed } = service.memoryUsage();
  return {
    system: {
      logicalCores: system.cpus().length || null,
      // Node returns three zeros on Windows, where load averages are unavailable.
      loadAverage: service.platform === 'win32' ? null : system.loadavg(),
      totalBytes: system.totalmem(),
      freeBytes: system.freemem(),
    },
    service: {
      rssBytes: rss,
      heapUsedBytes: heapUsed,
      uptimeSeconds: Math.floor(service.uptime()),
    },
  };
}
