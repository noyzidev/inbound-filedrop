import { createHash } from 'node:crypto';

export function sha256(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

export function idempotencyKey(partnerId: string, checksum: string): string {
  return `${partnerId}:${checksum}`;
}
