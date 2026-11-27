import { PoisonFileError } from './errors.js';

export type OrderRow = {
  orderId: string;
  sku: string;
  quantity: number;
  requestedAt: string;
};

export type RowError = {
  line: number;
  message: string;
  raw: string;
};

export type ParseResult = {
  accepted: OrderRow[];
  rejected: RowError[];
};

const HEADER = 'order_id,sku,quantity,requested_at';

export function parseOrdersCsv(text: string): ParseResult {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (normalized.includes('\0')) {
    throw new PoisonFileError('file is not a valid UTF-8 CSV');
  }
  const lines = normalized.split('\n').filter((line, index, all) => {
    if (line.trim() !== '') return true;
    return index !== all.length - 1;
  });
  if (lines.length === 0) {
    throw new PoisonFileError('file is empty');
  }
  const header = lines[0]?.trim().toLowerCase();
  if (header !== HEADER) {
    throw new PoisonFileError(`expected header "${HEADER}"`);
  }

  const accepted: OrderRow[] = [];
  const rejected: RowError[] = [];
  const seen = new Set<string>();

  for (let i = 1; i < lines.length; i += 1) {
    const raw = lines[i] ?? '';
    const line = i + 1;
    const cols = raw.split(',');
    if (cols.length !== 4) {
      rejected.push({ line, message: 'expected 4 columns', raw });
      continue;
    }
    const [orderId, sku, quantityRaw, requestedAt] = cols.map((c) => c.trim());
    if (!orderId) {
      rejected.push({ line, message: 'order_id is required', raw });
      continue;
    }
    if (seen.has(orderId)) {
      rejected.push({ line, message: `duplicate order_id ${orderId}`, raw });
      continue;
    }
    if (!sku) {
      rejected.push({ line, message: 'sku is required', raw });
      continue;
    }
    const quantity = Number(quantityRaw);
    if (!Number.isInteger(quantity) || quantity <= 0) {
      rejected.push({ line, message: 'quantity must be a positive integer', raw });
      continue;
    }
    if (!requestedAt || Number.isNaN(Date.parse(requestedAt))) {
      rejected.push({ line, message: 'requested_at must be an ISO-8601 datetime', raw });
      continue;
    }
    seen.add(orderId);
    accepted.push({ orderId, sku, quantity, requestedAt });
  }

  return { accepted, rejected };
}

export function renderOrdersCsv(rows: OrderRow[]): string {
  const body = rows
    .map((row) => `${row.orderId},${row.sku},${row.quantity},${row.requestedAt}`)
    .join('\n');
  return `${HEADER}\n${body}\n`;
}
