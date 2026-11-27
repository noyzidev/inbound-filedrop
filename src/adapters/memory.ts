import { randomUUID } from 'node:crypto';
import type {
  AppPorts,
  FileRecord,
  FileRepository,
  ObjectStore,
  Queue,
  QueueMessage,
  S3ObjectNotice,
} from './types.js';

export type MemoryQueue = Queue & {
  depth(): number;
  dlq(): S3ObjectNotice[];
  dlqDepth(): number;
};

export function createMemoryPorts(): AppPorts & { queue: MemoryQueue } {
  const objects = new Map<string, Buffer>();
  const files = new Map<string, FileRecord>();
  const byIdempotency = new Map<string, string>();
  const waiting: QueueMessage[] = [];
  const inflight: QueueMessage[] = [];
  const dlq: S3ObjectNotice[] = [];

  const objectStore: ObjectStore = {
    async put(bucket, key, body) {
      const buffer = Buffer.isBuffer(body) ? body : Buffer.from(body);
      objects.set(`${bucket}/${key}`, buffer);
    },
    async get(bucket, key) {
      const value = objects.get(`${bucket}/${key}`);
      if (!value) throw new Error(`object not found: ${bucket}/${key}`);
      return value;
    },
  };

  const queue: MemoryQueue = {
    async send(body) {
      const messageId = randomUUID();
      waiting.push({
        messageId,
        receiptHandle: messageId,
        receiveCount: 0,
        body,
      });
      return messageId;
    },
    async receive() {
      // Messages that were received but not deleted become visible again.
      while (inflight.length > 0) {
        const pending = inflight.shift();
        if (pending) waiting.push(pending);
      }
      const message = waiting.shift();
      if (!message) return [];
      message.receiveCount += 1;
      inflight.push(message);
      return [message];
    },
    async delete(receiptHandle) {
      const index = inflight.findIndex((message) => message.receiptHandle === receiptHandle);
      if (index >= 0) inflight.splice(index, 1);
    },
    async sendToDlq(body) {
      dlq.push(body);
    },
    async approximateDlqDepth() {
      return dlq.length;
    },
    depth() {
      return waiting.length;
    },
    dlq() {
      return [...dlq];
    },
    dlqDepth() {
      return dlq.length;
    },
  };

  const repo: FileRepository = {
    async create(record) {
      files.set(record.fileId, record);
      byIdempotency.set(record.idempotencyKey, record.fileId);
      return record;
    },
    async get(fileId) {
      return files.get(fileId);
    },
    async findByIdempotencyKey(key) {
      const fileId = byIdempotency.get(key);
      return fileId ? files.get(fileId) : undefined;
    },
    async update(fileId, patch) {
      const current = files.get(fileId);
      if (!current) throw new Error(`file not found: ${fileId}`);
      const next = { ...current, ...patch, updatedAt: new Date().toISOString() };
      files.set(fileId, next);
      return next;
    },
  };

  return { objects: objectStore, queue, files: repo };
}
