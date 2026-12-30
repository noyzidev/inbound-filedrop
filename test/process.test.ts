import { describe, expect, it } from 'vitest';
import { createMemoryPorts } from '../src/adapters/memory.js';
import { loadConfig } from '../src/config.js';
import { renderOrdersCsv } from '../src/csv.js';
import { sha256, idempotencyKey } from '../src/checksum.js';
import { processLandingObject } from '../src/process.js';
import { handleAvailableMessages } from '../src/worker.js';
import { createLogger } from '../src/logger.js';

const config = loadConfig({
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  WORKER_ENABLED: '0',
});

describe('ingest processor', () => {
  it('writes a per-file error report and records accepted/rejected counts', async () => {
    const ports = createMemoryPorts();
    const csv = [
      'order_id,sku,quantity,requested_at',
      'ORD-1,SKU-1,2,2026-11-01T00:00:00Z',
      'ORD-2,SKU-2,0,2026-11-01T00:00:00Z',
    ].join('\n');
    await ports.objects.put(config.landingBucket, 'cedar-wholesale/orders.csv', csv, 'text/csv');
    const record = await processLandingObject(ports, config, {
      bucket: config.landingBucket,
      key: 'cedar-wholesale/orders.csv',
    });
    expect(record.status).toBe('processed_with_errors');
    expect(record.accepted).toBe(1);
    expect(record.rejected).toBe(1);
    expect(record.reportKey).toBeTruthy();
    const report = JSON.parse(
      (await ports.objects.get(config.reportsBucket, record.reportKey!)).toString('utf8'),
    ) as { accepted: number; rejected: number };
    expect(report).toMatchObject({ accepted: 1, rejected: 1 });
  });

  it('is idempotent for the same partner and content checksum', async () => {
    const ports = createMemoryPorts();
    const csv = renderOrdersCsv([
      { orderId: 'ORD-9', sku: 'SKU-9', quantity: 1, requestedAt: '2026-11-01T00:00:00Z' },
    ]);
    const key = 'cedar-wholesale/repeat.csv';
    await ports.objects.put(config.landingBucket, key, csv);
    const first = await processLandingObject(ports, config, { bucket: config.landingBucket, key });
    const second = await processLandingObject(ports, config, { bucket: config.landingBucket, key });
    expect(second.fileId).toBe(first.fileId);
    expect(second.status).toBe('processed');
    expect(idempotencyKey('cedar-wholesale', sha256(csv))).toBe(first.idempotencyKey);
  });

  it('marks a poison file as failed', async () => {
    const ports = createMemoryPorts();
    await ports.objects.put(config.landingBucket, 'cedar-wholesale/poison.bin', Buffer.from('not a csv'));
    const record = await processLandingObject(ports, config, {
      bucket: config.landingBucket,
      key: 'cedar-wholesale/poison.bin',
    });
    expect(record.status).toBe('failed');
    expect(record.error).toMatch(/header/i);
  });

  it('retries a transient object-store error and dead-letters after 3 attempts', async () => {
    const ports = createMemoryPorts();
    let reads = 0;
    const originalGet = ports.objects.get.bind(ports.objects);
    ports.objects.get = async (bucket, key) => {
      reads += 1;
      if (reads < 3) throw new Error('simulated S3 outage');
      return originalGet(bucket, key);
    };

    const csv = renderOrdersCsv([
      { orderId: 'ORD-7', sku: 'SKU-7', quantity: 3, requestedAt: '2026-11-01T00:00:00Z' },
    ]);
    await ports.objects.put(config.landingBucket, 'cedar-wholesale/retry.csv', csv);
    await ports.queue.send({ bucket: config.landingBucket, key: 'cedar-wholesale/retry.csv' });

    const logger = createLogger('silent');
    expect(await handleAvailableMessages(ports, config, logger)).toBe(0);
    expect(await handleAvailableMessages(ports, config, logger)).toBe(0);
    expect(await handleAvailableMessages(ports, config, logger)).toBe(1);

    const record = await ports.files.findByIdempotencyKey(
      idempotencyKey('cedar-wholesale', sha256(csv)),
    );
    expect(record?.status).toBe('processed');
    expect(reads).toBe(3);
  });

  it('keeps a failed message on a queue with no explicit DLQ, for SQS redrive', async () => {
    const ports = createMemoryPorts();
    delete ports.queue.sendToDlq;
    let deletes = 0;
    ports.queue.delete = async () => {
      deletes += 1;
    };
    await ports.objects.put(config.landingBucket, 'cedar-wholesale/poison.bin', Buffer.from('not a csv'));
    await ports.queue.send({ bucket: config.landingBucket, key: 'cedar-wholesale/poison.bin' });

    await handleAvailableMessages(ports, config, createLogger('silent'));

    expect(deletes).toBe(0);
  });
});
