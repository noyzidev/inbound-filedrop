import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMemoryPorts } from '../src/adapters/memory.js';
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import { handleAvailableMessages } from '../src/worker.js';
import { sha256, idempotencyKey } from '../src/checksum.js';

const here = path.dirname(fileURLToPath(import.meta.url));

function fixture(rows: number, badEvery = 100): string {
  const accepted = [];
  for (let i = 1; i <= rows; i += 1) {
    if (i % badEvery === 0) {
      accepted.push(`ORD-${i},SKU-${i},0,2026-11-01T00:00:00Z`);
    } else {
      accepted.push(`ORD-${i},SKU-${i},1,2026-11-01T00:00:00Z`);
    }
  }
  return `order_id,sku,quantity,requested_at\n${accepted.join('\n')}\n`;
}

async function main() {
  const config = loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent', WORKER_ENABLED: '0' });
  const ports = createMemoryPorts();
  const logger = createLogger('silent');
  const csv = fixture(10_000, 100);
  const key = 'cedar-wholesale/orders-10k.csv';
  await ports.objects.put(config.landingBucket, key, csv, 'text/csv');
  await ports.queue.send({ bucket: config.landingBucket, key });

  const started = Date.now();
  const handled = await handleAvailableMessages(ports, config, logger);
  const elapsedMs = Date.now() - started;
  const record = await ports.files.findByIdempotencyKey(
    idempotencyKey('cedar-wholesale', sha256(csv)),
  );
  if (!record) throw new Error('expected a file record');

  // Replay the same payload to confirm a second ingest is a no-op.
  await ports.objects.put(config.landingBucket, 'cedar-wholesale/orders-10k-repeat.csv', csv);
  await ports.queue.send({
    bucket: config.landingBucket,
    key: 'cedar-wholesale/orders-10k-repeat.csv',
  });
  const replayStarted = Date.now();
  await handleAvailableMessages(ports, config, logger);
  const replayMs = Date.now() - replayStarted;
  const replay = await ports.files.findByIdempotencyKey(
    idempotencyKey('cedar-wholesale', sha256(csv)),
  );

  const rowsPerSecond = Math.round((record.accepted + record.rejected) / Math.max(elapsedMs, 1) * 1000);
  const measuredAt = new Date().toISOString();
  const report = `# Inbound Filedrop — sample report

**Lab-only numbers.** These figures were measured in-process against the demo's in-memory adapters (no AWS account, no production traffic). Do not treat them as capacity claims.

Measured at: ${measuredAt}

## 10,000-row fixture

- rows in file: 10000 (9900 valid, 100 rejected for quantity=0)
- first ingest: ${handled} message handled in ${elapsedMs} ms (${rowsPerSecond} rows/sec)
- accepted: ${record.accepted}
- rejected: ${record.rejected}
- status: ${record.status}
- retries: 0
- dead-lettered files: ${ports.queue.dlqDepth()}

## Idempotent replay

- same partner + checksum resolved to fileId ${replay?.fileId}
- fileId unchanged: ${replay?.fileId === record.fileId}
- replay handling time: ${replayMs} ms
`;

  const out = path.join(here, 'sample-report.md');
  await fs.writeFile(out, report, 'utf8');
  console.log(report);
  console.log(`Wrote ${out}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
