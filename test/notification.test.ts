import { describe, expect, it } from 'vitest';
import { parseS3Notification } from '../src/adapters/aws.js';

describe('parseS3Notification', () => {
  it('accepts the bridge lowercase object notice', () => {
    expect(parseS3Notification(JSON.stringify({ bucket: 'inbound-landing', key: 'cedar-wholesale/orders.csv' }))).toEqual({
      bucket: 'inbound-landing',
      key: 'cedar-wholesale/orders.csv',
    });
  });

  it('accepts an S3 event Records payload and decodes the object key', () => {
    const body = {
      Records: [
        {
          s3: {
            bucket: { name: 'inbound-landing' },
            object: { key: 'cedar-wholesale/orders%20sample.csv' },
          },
        },
      ],
    };
    expect(parseS3Notification(JSON.stringify(body))).toEqual({
      bucket: 'inbound-landing',
      key: 'cedar-wholesale/orders sample.csv',
    });
  });

  it('unwraps an SNS envelope', () => {
    const inner = { bucket: 'inbound-landing', key: 'cedar-wholesale/a.csv' };
    const envelope = { Type: 'Notification', Message: JSON.stringify(inner) };
    expect(parseS3Notification(JSON.stringify(envelope))).toEqual(inner);
  });

  it('ignores the S3 notification test event', () => {
    const testEvent = {
      Service: 'Amazon S3',
      Event: 's3:TestEvent',
      Bucket: 'inbound-landing',
    };
    expect(parseS3Notification(JSON.stringify(testEvent))).toBeUndefined();
  });

  it('rejects a non-JSON body', () => {
    expect(() => parseS3Notification('not-json')).toThrow(/unrecognized queue payload/);
  });
});
