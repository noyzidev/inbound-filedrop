import { randomUUID } from 'node:crypto';
import type { Config } from './config.js';
import { idempotencyKey, sha256 } from './checksum.js';
import { parseOrdersCsv } from './csv.js';
import { PoisonFileError } from './errors.js';
import type { AppPorts, FileRecord, S3ObjectNotice } from './adapters/types.js';

export function partnerAndNameFromKey(key: string): { partnerId: string; originalName: string } {
  const parts = key.split('/').filter(Boolean);
  if (parts.length < 2) {
    throw new PoisonFileError('landing key must be partnerId/filename');
  }
  const originalName = parts[parts.length - 1] ?? 'unknown.csv';
  const partnerId = parts.slice(0, -1).join('/');
  return { partnerId, originalName };
}

export async function processLandingObject(
  ports: AppPorts,
  config: Config,
  notice: S3ObjectNotice,
  receiveCount = 1,
): Promise<FileRecord> {
  const object = await ports.objects.get(notice.bucket, notice.key);
  const checksum = sha256(object);
  const { partnerId, originalName } = partnerAndNameFromKey(notice.key);
  const key = idempotencyKey(partnerId, checksum);

  const existing = await ports.files.findByIdempotencyKey(key);
  if (existing && (existing.status === 'processed' || existing.status === 'processed_with_errors' || existing.status === 'duplicate')) {
    return existing;
  }

  const fileId = existing?.fileId ?? randomUUID();
  const now = new Date().toISOString();
  let record: FileRecord =
    existing ??
    (await ports.files.create({
      fileId,
      partnerId,
      originalName,
      landingKey: notice.key,
      checksum,
      idempotencyKey: key,
      status: 'received',
      accepted: 0,
      rejected: 0,
      receiveCount,
      createdAt: now,
      updatedAt: now,
    }));

  record = await ports.files.update(record.fileId, { status: 'processing', receiveCount });

  try {
    const parsed = parseOrdersCsv(object.toString('utf8'));
    const reportKey = `${partnerId}/${record.fileId}.report.json`;
    const report = {
      fileId: record.fileId,
      partnerId,
      originalName,
      checksum,
      accepted: parsed.accepted.length,
      rejected: parsed.rejected.length,
      errors: parsed.rejected,
    };
    await ports.objects.put(
      config.reportsBucket,
      reportKey,
      JSON.stringify(report, null, 2),
      'application/json',
    );
    return await ports.files.update(record.fileId, {
      status: parsed.rejected.length > 0 ? 'processed_with_errors' : 'processed',
      accepted: parsed.accepted.length,
      rejected: parsed.rejected.length,
      reportKey,
      error: undefined,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'processing failed';
    if (error instanceof PoisonFileError || receiveCount >= 3) {
      return await ports.files.update(record.fileId, {
        status: 'failed',
        error: message,
        receiveCount,
      });
    }
    throw error;
  }
}
