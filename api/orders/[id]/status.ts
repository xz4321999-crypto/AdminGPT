import crypto from 'node:crypto';
import fs from 'node:fs';
import type {IncomingMessage, ServerResponse} from 'node:http';
import path from 'node:path';

type PaymentStatus = 'paid' | 'pending' | 'cancelled';

interface AdminOrder {
  id: string;
  paymentStatus: PaymentStatus;
  [key: string]: unknown;
}

type VercelRequest = IncomingMessage & {
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
};

type VercelResponse = ServerResponse & {
  status?: (code: number) => VercelResponse;
  json?: (data: unknown) => void;
};

const ORDERS_STORE_SYMBOL = Symbol.for('gearpro.orders');
const ORDERS_TMP_FILE = path.resolve('/tmp', 'gearpro-orders.json');

function getGlobalOrders(): AdminOrder[] | undefined {
  return (globalThis as Record<symbol, AdminOrder[] | undefined>)[ORDERS_STORE_SYMBOL];
}

function setGlobalOrders(orders: AdminOrder[]): void {
  (globalThis as Record<symbol, AdminOrder[] | undefined>)[ORDERS_STORE_SYMBOL] = orders;
}

function getHeader(req: IncomingMessage, name: string): string {
  const raw = req.headers[name.toLowerCase()];
  if (Array.isArray(raw)) return raw[0] ?? '';
  return typeof raw === 'string' ? raw : '';
}

function getConfiguredSecrets(): string[] {
  return [
    process.env.ADMIN_CONNECTION_KEY,
    process.env.ADMIN_WEBHOOK_SECRET,
    process.env.WEBHOOK_SECRET,
  ]
    .map((val) => (typeof val === 'string' ? val.trim() : ''))
    .filter(Boolean);
}

function verifyConnectionKey(providedKey: string): boolean {
  const cleanProvided = providedKey.trim();
  if (!cleanProvided) return false;
  const secrets = getConfiguredSecrets();
  if (secrets.length === 0) return false;
  const providedBuf = Buffer.from(cleanProvided, 'utf8');
  return secrets.some((expected) => {
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (expectedBuf.length !== providedBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, providedBuf);
  });
}

function isSameHostOrigin(req: IncomingMessage): boolean {
  const origin = getHeader(req, 'origin');
  const host = getHeader(req, 'host');
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function isAllowedOrigin(origin: string | undefined, hostHeader: string | undefined): boolean {
  if (!origin) return true;
  if (origin === 'https://gg-six-sepia.vercel.app') return true;
  if (process.env.APP_URL && origin === process.env.APP_URL) return true;
  if (origin === 'http://localhost:3000' || origin === 'http://127.0.0.1:3000') return true;
  try {
    const parsed = new URL(origin);
    if (hostHeader && parsed.host === hostHeader) return true;
  } catch {
    return false;
  }
  return false;
}

function readOrders(): AdminOrder[] {
  const cached = getGlobalOrders();
  if (Array.isArray(cached)) {
    return cached;
  }
  try {
    if (fs.existsSync(ORDERS_TMP_FILE)) {
      const raw = fs.readFileSync(ORDERS_TMP_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const list = parsed as AdminOrder[];
        setGlobalOrders(list);
        return list;
      }
    }
  } catch {
    // Fallback
  }
  const empty: AdminOrder[] = [];
  setGlobalOrders(empty);
  return empty;
}

function writeOrders(orders: AdminOrder[]): void {
  setGlobalOrders(orders);
  try {
    fs.writeFileSync(ORDERS_TMP_FILE, JSON.stringify(orders, null, 2), 'utf8');
  } catch {
    // Keep memory state
  }
}

async function parseRequestBody(req: VercelRequest): Promise<unknown> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      try {
        return JSON.parse(req.body);
      } catch {
        return null;
      }
    }
    return req.body;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

function sendJson(res: VercelResponse, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const origin = getHeader(req, 'origin') || undefined;
  const host = getHeader(req, 'host') || undefined;

  if (origin && isAllowedOrigin(origin, host)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'PATCH, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, x-connection-key, x-webhook-secret, Authorization',
    );
  }

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'PATCH') {
    sendJson(res, 405, {ok: false, error: 'Method Not Allowed'});
    return;
  }

  if (!isSameHostOrigin(req)) {
    const provided = getHeader(req, 'x-connection-key') || getHeader(req, 'x-webhook-secret');
    if (!verifyConnectionKey(provided)) {
      sendJson(res, 401, {ok: false, error: 'รหัสเชื่อมต่อไม่ถูกต้อง'});
      return;
    }
  }

  let body: unknown;
  try {
    body = await parseRequestBody(req);
  } catch {
    sendJson(res, 400, {ok: false, error: 'รูปแบบข้อมูล JSON ไม่ถูกต้อง'});
    return;
  }

  const rawId = req.query?.id;
  const targetId = (Array.isArray(rawId) ? rawId[0] : rawId || '').trim().slice(0, 40);
  const nextStatus =
    body && typeof body === 'object' ? (body as Record<string, unknown>).paymentStatus : undefined;

  if (nextStatus !== 'paid' && nextStatus !== 'pending' && nextStatus !== 'cancelled') {
    sendJson(res, 400, {ok: false, error: 'สถานะการชำระเงินไม่ถูกต้อง'});
    return;
  }

  const orders = readOrders();
  const index = orders.findIndex((o) => o.id === targetId);
  if (index === -1) {
    sendJson(res, 404, {ok: false, error: 'ไม่พบคำสั่งซื้อที่ระบุ'});
    return;
  }

  orders[index] = {...orders[index], paymentStatus: nextStatus};
  writeOrders(orders);
  sendJson(res, 200, {ok: true, order: orders[index]});
}
