import { describe, expect, it } from 'vitest';
import { parseOrdersCsv } from '../src/csv.js';
import { PoisonFileError } from '../src/errors.js';

describe('parseOrdersCsv', () => {
  it('accepts valid rows and rejects bad ones', () => {
    const result = parseOrdersCsv(
      [
        'order_id,sku,quantity,requested_at',
        'ORD-1,SKU-1,2,2026-11-01T00:00:00Z',
        'ORD-2,SKU-2,0,2026-11-01T00:00:00Z',
        'ORD-1,SKU-3,1,2026-11-01T00:00:00Z',
        'ORD-3,,1,2026-11-01T00:00:00Z',
        'ORD-4,SKU-4,1,not-a-date',
      ].join('\n'),
    );
    expect(result.accepted).toHaveLength(1);
    expect(result.accepted[0]?.orderId).toBe('ORD-1');
    expect(result.rejected.map((row) => row.message)).toEqual([
      'quantity must be a positive integer',
      'duplicate order_id ORD-1',
      'sku is required',
      'requested_at must be an ISO-8601 datetime',
    ]);
  });

  it('treats a missing or wrong header as a poison file', () => {
    expect(() => parseOrdersCsv('hello,world\n1,2\n')).toThrow(PoisonFileError);
    expect(() => parseOrdersCsv('')).toThrow(PoisonFileError);
  });
});
