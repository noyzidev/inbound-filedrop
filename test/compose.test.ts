import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import SftpClient from 'ssh2-sftp-client';
import { describe, expect, it } from 'vitest';

const baseUrl = process.env.API_BASE_URL ?? 'http://127.0.0.1:3000';
const enabled = process.env.COMPOSE_TEST === '1';
const here = path.dirname(fileURLToPath(import.meta.url));

async function request(urlPath: string, init?: RequestInit) {
  const response = await fetch(`${baseUrl}${urlPath}`, init);
  const text = await response.text();
  let body: unknown = text;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  return { status: response.status, body };
}

async function drop(name: string, contents: Buffer | string) {
  const sftp = new SftpClient();
  await sftp.connect({
    host: process.env.SFTP_HOST ?? '127.0.0.1',
    port: Number(process.env.SFTP_PORT ?? 2222),
    username: process.env.SFTP_USER ?? 'partner',
    password: process.env.SFTP_PASSWORD ?? 'pass',
  });
  try {
    await sftp.put(Buffer.isBuffer(contents) ? contents : Buffer.from(contents), `/incoming/${name}`);
  } finally {
    await sftp.end();
  }
}

function checksum(contents: string | Buffer): string {
  return createHash('sha256').update(contents).digest('hex');
}

const terminalStatuses = new Set(['processed', 'processed_with_errors', 'failed', 'duplicate']);

async function waitForFile(idempotencyKey: string, timeoutMs = 60_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const result = await request(`/files?idempotencyKey=${encodeURIComponent(idempotencyKey)}`);
    if (result.status === 200) {
      const body = result.body as { status: string; accepted: number; rejected: number; fileId: string };
      if (terminalStatuses.has(body.status)) return body;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`timed out waiting for ${idempotencyKey}`);
}

describe.skipIf(!enabled)('compose smoke test', () => {
  it('ingests a partner CSV dropped over SFTP, is idempotent, and fails a poison file', async () => {
    const health = await request('/health');
    expect(health.status).toBe(200);

    const sample = await readFile(path.join(here, '../fixtures/orders-sample.csv'));
    const key = `cedar-wholesale:${checksum(sample)}`;
    await drop('orders-sample.csv', sample);
    const first = await waitForFile(key);
    expect(first.status).toBe('processed_with_errors');
    expect(first.accepted).toBe(2);
    expect(first.rejected).toBe(1);

    await drop('orders-sample-again.csv', sample);
    const second = await waitForFile(key);
    expect(second.fileId).toBe(first.fileId);

    const poison = Buffer.from('this is not a csv');
    const poisonKey = `cedar-wholesale:${checksum(poison)}`;
    await drop('poison.txt', poison);
    const failed = await waitForFile(poisonKey);
    expect(failed.status).toBe('failed');
  });
});
