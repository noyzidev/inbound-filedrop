export type FileStatus =
  | 'received'
  | 'processing'
  | 'processed'
  | 'processed_with_errors'
  | 'failed'
  | 'duplicate';

export type FileRecord = {
  fileId: string;
  partnerId: string;
  originalName: string;
  landingKey: string;
  checksum: string;
  idempotencyKey: string;
  status: FileStatus;
  accepted: number;
  rejected: number;
  reportKey?: string;
  error?: string;
  receiveCount: number;
  createdAt: string;
  updatedAt: string;
};

export type QueueMessage = {
  messageId: string;
  receiptHandle: string;
  receiveCount: number;
  body: S3ObjectNotice;
};

export type S3ObjectNotice = {
  bucket: string;
  key: string;
};

export interface ObjectStore {
  put(bucket: string, key: string, body: string | Buffer, contentType?: string): Promise<void>;
  get(bucket: string, key: string): Promise<Buffer>;
}

export interface Queue {
  send(body: S3ObjectNotice): Promise<string>;
  receive(): Promise<QueueMessage[]>;
  delete(receiptHandle: string): Promise<void>;
  sendToDlq?(body: S3ObjectNotice, reason: string): Promise<void>;
  approximateDlqDepth?(): Promise<number>;
}

export interface FileRepository {
  create(record: FileRecord): Promise<FileRecord>;
  get(fileId: string): Promise<FileRecord | undefined>;
  findByIdempotencyKey(key: string): Promise<FileRecord | undefined>;
  update(fileId: string, patch: Partial<FileRecord>): Promise<FileRecord>;
}

export type AppPorts = {
  objects: ObjectStore;
  queue: Queue;
  files: FileRepository;
};
