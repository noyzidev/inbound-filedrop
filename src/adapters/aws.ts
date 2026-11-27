import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import {
  DeleteMessageCommand,
  GetQueueUrlCommand,
  ReceiveMessageCommand,
  SQSClient,
  SendMessageCommand,
} from '@aws-sdk/client-sqs';
import type { Config } from '../config.js';
import type {
  AppPorts,
  FileRecord,
  FileRepository,
  ObjectStore,
  Queue,
  QueueMessage,
  S3ObjectNotice,
} from './types.js';

function clientOptions(config: Config) {
  const endpoint = config.awsEndpoint;
  return {
    region: config.awsRegion,
    ...(endpoint
      ? {
          endpoint,
          credentials: {
            accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? 'test',
            secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? 'test',
          },
          forcePathStyle: true,
        }
      : {}),
  };
}

function decodeObjectKey(key: string): string {
  return decodeURIComponent(key.replace(/\+/g, ' '));
}

/**
 * Parse an SQS body into a landing-object notice.
 * Returns `undefined` for ignorable payloads such as the S3 event-notification
 * test message that is published when a bucket notification is attached.
 * Accepts the bridge's `{ bucket, key }` shape, the AWS event `Records`
 * shape, optional SNS envelopes, and the capitalized `{ Bucket, Key }` form.
 */
export function parseS3Notification(raw: string): S3ObjectNotice | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('unrecognized queue payload');
  }
  return extractNotice(parsed);
}

function extractNotice(parsed: unknown): S3ObjectNotice | undefined {
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('unrecognized queue payload');
  }
  const obj = parsed as Record<string, unknown>;

  if (typeof obj.Message === 'string') {
    return parseS3Notification(obj.Message);
  }

  // S3 sends this when a bucket notification is first configured.
  if (obj.Event === 's3:TestEvent' || obj.Service === 'Amazon S3') {
    const testBucket = obj.Bucket ?? obj.bucket;
    const testKey = obj.Key ?? obj.key;
    if (typeof testBucket !== 'string' || typeof testKey !== 'string') {
      return undefined;
    }
  }

  const directBucket = obj.bucket ?? obj.Bucket;
  const directKey = obj.key ?? obj.Key;
  if (typeof directBucket === 'string' && typeof directKey === 'string' && directBucket && directKey) {
    return { bucket: directBucket, key: decodeObjectKey(directKey) };
  }

  const records = obj.Records;
  if (Array.isArray(records) && records[0] && typeof records[0] === 'object') {
    const s3 = (records[0] as { s3?: { bucket?: { name?: string }; object?: { key?: string } } }).s3;
    const bucket = s3?.bucket?.name;
    const key = s3?.object?.key;
    if (bucket && key) {
      return { bucket, key: decodeObjectKey(key) };
    }
  }

  throw new Error('unrecognized queue payload');
}

export async function createAwsPorts(config: Config): Promise<AppPorts> {
  const options = clientOptions(config);
  const s3 = new S3Client(options);
  const sqs = new SQSClient(options);
  const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient(options));

  const queueUrl = (
    await sqs.send(new GetQueueUrlCommand({ QueueName: config.queueName }))
  ).QueueUrl;
  if (!queueUrl) throw new Error(`queue not found: ${config.queueName}`);

  const objects: ObjectStore = {
    async put(bucket, key, body, contentType) {
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
        }),
      );
    },
    async get(bucket, key) {
      const response = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      const bytes = await response.Body?.transformToByteArray();
      if (!bytes) throw new Error(`empty object: ${bucket}/${key}`);
      return Buffer.from(bytes);
    },
  };

  const queue: Queue = {
    async send(body) {
      const result = await sqs.send(
        new SendMessageCommand({ QueueUrl: queueUrl, MessageBody: JSON.stringify(body) }),
      );
      return result.MessageId ?? '';
    },
    async receive() {
      const result = await sqs.send(
        new ReceiveMessageCommand({
          QueueUrl: queueUrl,
          MaxNumberOfMessages: 5,
          WaitTimeSeconds: 2,
          VisibilityTimeout: 60,
          MessageSystemAttributeNames: ['ApproximateReceiveCount'],
        }),
      );
      const messages: QueueMessage[] = [];
      for (const message of result.Messages ?? []) {
        if (!message.Body || !message.ReceiptHandle || !message.MessageId) continue;
        let body: S3ObjectNotice | undefined;
        try {
          body = parseS3Notification(message.Body);
        } catch {
          // Leave unrecognized bodies for retry / DLQ; do not fail the whole poll.
          continue;
        }
        if (!body) {
          await sqs.send(
            new DeleteMessageCommand({ QueueUrl: queueUrl, ReceiptHandle: message.ReceiptHandle }),
          );
          continue;
        }
        messages.push({
          messageId: message.MessageId,
          receiptHandle: message.ReceiptHandle,
          receiveCount: Number(message.Attributes?.ApproximateReceiveCount ?? 1),
          body,
        });
      }
      return messages;
    },
    async delete(receiptHandle) {
      await sqs.send(
        new DeleteMessageCommand({ QueueUrl: queueUrl, ReceiptHandle: receiptHandle }),
      );
    },
  };

  const files: FileRepository = {
    async create(record) {
      await dynamo.send(
        new PutCommand({
          TableName: config.filesTable,
          Item: record,
          ConditionExpression: 'attribute_not_exists(fileId)',
        }),
      );
      return record;
    },
    async get(fileId) {
      const result = await dynamo.send(
        new GetCommand({ TableName: config.filesTable, Key: { fileId } }),
      );
      return result.Item as FileRecord | undefined;
    },
    async findByIdempotencyKey(key) {
      const result = await dynamo.send(
        new QueryCommand({
          TableName: config.filesTable,
          IndexName: 'idempotencyKeyIndex',
          KeyConditionExpression: 'idempotencyKey = :k',
          ExpressionAttributeValues: { ':k': key },
          Limit: 1,
        }),
      );
      return result.Items?.[0] as FileRecord | undefined;
    },
    async update(fileId, patch) {
      const names: Record<string, string> = {};
      const values: Record<string, unknown> = {};
      const sets: string[] = [];
      let i = 0;
      const next = { ...patch, updatedAt: new Date().toISOString() };
      for (const [field, value] of Object.entries(next)) {
        if (value === undefined) continue;
        const name = `#f${i}`;
        const bind = `:v${i}`;
        names[name] = field;
        values[bind] = value;
        sets.push(`${name} = ${bind}`);
        i += 1;
      }
      const result = await dynamo.send(
        new UpdateCommand({
          TableName: config.filesTable,
          Key: { fileId },
          UpdateExpression: `SET ${sets.join(', ')}`,
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: values,
          ReturnValues: 'ALL_NEW',
        }),
      );
      return result.Attributes as FileRecord;
    },
  };

  return { objects, queue, files };
}
