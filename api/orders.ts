import crypto from 'node:crypto';
import fs from 'node:fs';
import type {IncomingMessage, ServerResponse} from 'node:http';
import path from 'node:path';

type PaymentStatus = 'paid' | 'pending' | 'cancelled';

interface OrderItem {
  sku: string;
  name: string;
  category: string;
  quantity: number;
  unitPriceTHB: number;
}

interface AdminOrder {
  id: string;
  receiptNumber: string;
  orderDate: string;
  receiptDate: string;
  customerName: string;
  customerPhone: string;
  customerContact: string;
  shippingAddress: string;
  shippingMethod:
    | 'จัดส่งพัสดุ (Flash / Kerry)'
    | 'รับสินค้าที่หน้าร้าน (วิทยาลัยอาชีวศึกษาเอเซีย)';
  paymentMethod:
    | 'PromptPay QR'
    | 'โอนผ่านธนาคารกสิกรไทย'
    | 'โอนผ่านธนาคารไทยพาณิชย์'
    | 'ชำระเงินสดหน้าร้าน';
  paymentStatus: PaymentStatus;
  items: OrderItem[];
  discountTHB: number;
  discountLabel?: string;
  shippingFeeTHB: number;
  notes?: string;
  source?: string;
}

type VercelRequest = IncomingMessage & {
  query?: Record<string, unknown>;
  body?: unknown;
};

type VercelResponse = ServerResponse & {
  status?: (code: number) => VercelResponse;
  json?: (data: unknown) => void;
};

interface StoredBridgeAuth {
  salt: string;
  hash: string;
  claimedAt: string;
}

const ORDERS_STORE_SYMBOL = Symbol.for('gearpro.orders');
const BRIDGE_AUTH_SYMBOL = Symbol.for('gearpro.bridgeAuth');

function resolveOrdersFilePath(): string {
  if (process.env.VERCEL) {
    return path.resolve('/tmp', 'gearpro-orders.json');
  }
  return path.resolve(process.cwd(), 'storage', 'orders.json');
}

function resolveAuthFilePath(): string {
  if (process.env.VERCEL) {
    return path.resolve('/tmp', 'gearpro-bridge-auth.json');
  }
  return path.resolve(process.cwd(), 'storage', 'bridge-auth.json');
}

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

function readClaimedAuth(): StoredBridgeAuth | null {
  const cached = (globalThis as Record<symbol, StoredBridgeAuth | undefined>)[BRIDGE_AUTH_SYMBOL];
  if (cached && typeof cached.salt === 'string' && typeof cached.hash === 'string') {
    return cached;
  }
  try {
    const authFile = resolveAuthFilePath();
    if (fs.existsSync(authFile)) {
      const raw = fs.readFileSync(authFile, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoredBridgeAuth>;
      if (typeof parsed.salt === 'string' && typeof parsed.hash === 'string') {
        const auth: StoredBridgeAuth = {
          salt: parsed.salt,
          hash: parsed.hash,
          claimedAt: typeof parsed.claimedAt === 'string' ? parsed.claimedAt : '',
        };
        (globalThis as Record<symbol, StoredBridgeAuth | undefined>)[BRIDGE_AUTH_SYMBOL] = auth;
        return auth;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function isAuthConfigured(): boolean {
  return getConfiguredSecrets().length > 0 || readClaimedAuth() !== null;
}

function verifyConnectionKey(providedKey: string): boolean {
  const cleanProvided = providedKey.trim();
  if (!cleanProvided) return false;

  const secrets = getConfiguredSecrets();
  if (secrets.length > 0) {
    const providedBuf = Buffer.from(cleanProvided, 'utf8');
    return secrets.some((expected) => {
      const expectedBuf = Buffer.from(expected, 'utf8');
      if (expectedBuf.length !== providedBuf.length) return false;
      return crypto.timingSafeEqual(expectedBuf, providedBuf);
    });
  }

  const claimed = readClaimedAuth();
  if (!claimed) return false;
  try {
    const derived = crypto.scryptSync(cleanProvided, claimed.salt, 64);
    const storedBuf = Buffer.from(claimed.hash, 'hex');
    if (derived.length !== storedBuf.length) return false;
    return crypto.timingSafeEqual(derived, storedBuf);
  } catch {
    return false;
  }
}

function extractConnectionKey(req: IncomingMessage, body?: unknown): string {
  const headerKey = getHeader(req, 'x-connection-key') || getHeader(req, 'x-webhook-secret');
  if (headerKey) return headerKey;

  const authHeader = getHeader(req, 'authorization');
  if (authHeader && /^Bearer\s+/i.test(authHeader)) {
    return authHeader.replace(/^Bearer\s+/i, '').trim();
  }

  if (
    body &&
    typeof body === 'object' &&
    typeof (body as Record<string, unknown>).connectionKey === 'string'
  ) {
    return (body as Record<string, unknown>).connectionKey as string;
  }

  return '';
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

function isSameOriginAdminBrowser(req: IncomingMessage): boolean {
  const secFetchSite = getHeader(req, 'sec-fetch-site').toLowerCase();
  if (secFetchSite === 'same-origin') return true;
  if (isSameHostOrigin(req)) return true;

  const referer = getHeader(req, 'referer');
  const host = getHeader(req, 'host');
  if (referer && host) {
    try {
      return new URL(referer).host === host;
    } catch {
      return false;
    }
  }
  return false;
}

function readOrders(): AdminOrder[] {
  const cached = getGlobalOrders();
  if (Array.isArray(cached)) {
    return cached;
  }
  const filePath = resolveOrdersFilePath();
  try {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const list = parsed as AdminOrder[];
        setGlobalOrders(list);
        return list;
      }
    }
  } catch {
    // Fallback to empty array
  }
  const empty: AdminOrder[] = [];
  setGlobalOrders(empty);
  return empty;
}

function writeOrders(orders: AdminOrder[]): void {
  setGlobalOrders(orders);
  const filePath = resolveOrdersFilePath();
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, {recursive: true});
    }
    fs.writeFileSync(filePath, JSON.stringify(orders, null, 2), 'utf8');
  } catch {
    // In-memory store remains active if filesystem is read-only
  }
}

function cleanText(val: unknown, maxLen = 240, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

function toSafeNumber(val: unknown, min = 0, max = 10_000_000, fallback = 0): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function normalizePaymentStatus(val: unknown): PaymentStatus {
  const s = typeof val === 'string' ? val.trim().toLowerCase() : '';
  if (s === 'paid' || s === 'ชำระเงินแล้ว' || s === 'confirmed') return 'paid';
  if (s === 'cancelled' || s === 'canceled' || s === 'ยกเลิก') return 'cancelled';
  return 'pending';
}

function normalizeShippingMethod(val: unknown): AdminOrder['shippingMethod'] {
  const s = typeof val === 'string' ? val : '';
  if (
    s.includes('รับสินค้า') ||
    s.includes('หน้าร้าน') ||
    s.includes('pickup') ||
    s.includes('school')
  ) {
    return 'รับสินค้าที่หน้าร้าน (วิทยาลัยอาชีวศึกษาเอเซีย)';
  }
  return 'จัดส่งพัสดุ (Flash / Kerry)';
}

function normalizePaymentMethod(val: unknown): AdminOrder['paymentMethod'] {
  const s = typeof val === 'string' ? val.toLowerCase() : '';
  if (s.includes('กสิกร') || s.includes('kbank')) return 'โอนผ่านธนาคารกสิกรไทย';
  if (s.includes('ไทยพาณิชย์') || s.includes('scb')) return 'โอนผ่านธนาคารไทยพาณิชย์';
  if (s.includes('สด') || s.includes('cash')) return 'ชำระเงินสดหน้าร้าน';
  return 'PromptPay QR';
}

function normalizeIncomingOrder(body: unknown, originHeader?: string): AdminOrder | null {
  if (!body || typeof body !== 'object') return null;
  const raw = body as Record<string, unknown>;
  const customerObj =
    raw.customer && typeof raw.customer === 'object'
      ? (raw.customer as Record<string, unknown>)
      : {};

  const customerName = cleanText(
    raw.customerName ?? raw.name ?? customerObj.name ?? customerObj.fullName,
    140,
  );
  if (!customerName) return null;

  const rawItems = Array.isArray(raw.items)
    ? raw.items
    : Array.isArray(raw.cart)
      ? raw.cart
      : Array.isArray(raw.products)
        ? raw.products
        : [];

  const items: OrderItem[] = [];
  for (const entry of rawItems.slice(0, 50)) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    const productObj =
      item.product && typeof item.product === 'object'
        ? (item.product as Record<string, unknown>)
        : {};
    const name = cleanText(item.name ?? item.title ?? productObj.name, 160);
    if (!name) continue;
    const sku = cleanText(item.sku ?? item.id ?? productObj.sku ?? productObj.id, 40, 'EXT-GEAR');
    const category = cleanText(
      item.category ?? productObj.category,
      80,
      'อุปกรณ์เสริมคอมพิวเตอร์',
    );
    const quantity = Math.round(toSafeNumber(item.quantity ?? item.qty, 1, 999, 1));
    const unitPriceTHB = toSafeNumber(
      item.unitPriceTHB ?? item.unitPrice ?? item.priceTHB ?? item.price ?? productObj.priceTHB,
      0,
      1_000_000,
      0,
    );
    items.push({sku, name, category, quantity, unitPriceTHB});
  }

  if (items.length === 0) return null;

  const now = new Date();
  const seq = Math.floor(1000 + Math.random() * 9000);
  const id = cleanText(raw.id ?? raw.orderId ?? raw.orderNumber, 40, `ORD-2026-${seq}`);
  const receiptNumber = cleanText(
    raw.receiptNumber,
    40,
    `RCP-2026-${id.replace(/\D/g, '').slice(-3) || seq}`,
  );

  const formattedOrderDate = cleanText(
    raw.orderDate,
    60,
    `${now.toLocaleDateString('th-TH', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })} · ${now.toLocaleTimeString('th-TH', {hour: '2-digit', minute: '2-digit'})}`,
  );

  const formattedReceiptDate = cleanText(
    raw.receiptDate,
    60,
    now.toLocaleDateString('th-TH', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }),
  );

  const customerPhone = cleanText(
    raw.customerPhone ?? raw.phone ?? customerObj.phone,
    40,
    '-',
  );
  const customerContact = cleanText(
    raw.customerContact ?? raw.contactLineOrEmail ?? raw.lineId ?? raw.email ?? customerObj.email,
    120,
    '-',
  );
  const shippingMethod = normalizeShippingMethod(raw.shippingMethod ?? raw.deliveryMethod);
  const shippingAddress = cleanText(
    raw.shippingAddress ?? raw.address ?? customerObj.address,
    300,
    shippingMethod.includes('หน้าร้าน')
      ? 'วิทยาลัยอาชีวศึกษาเอเซีย (ร้านอยู่ภายในโรงเรียน)'
      : '-',
  );

  const subtotal = items.reduce((s, i) => s + i.quantity * i.unitPriceTHB, 0);
  const discountTHB = toSafeNumber(raw.discountTHB ?? raw.discount, 0, subtotal, 0);
  const defaultShipping =
    shippingMethod.includes('หน้าร้าน') || subtotal - discountTHB >= 2500 ? 0 : 50;
  const shippingFeeTHB =
    raw.shippingFeeTHB !== undefined || raw.shippingFee !== undefined
      ? toSafeNumber(raw.shippingFeeTHB ?? raw.shippingFee, 0, 10000, defaultShipping)
      : defaultShipping;

  const source = cleanText(
    raw.source,
    100,
    originHeader?.includes('gg-six-sepia.vercel.app')
      ? 'gg-six-sepia.vercel.app'
      : 'gg-six-sepia.vercel.app',
  );

  return {
    id,
    receiptNumber,
    orderDate: formattedOrderDate,
    receiptDate: formattedReceiptDate,
    customerName,
    customerPhone,
    customerContact,
    shippingAddress,
    shippingMethod,
    paymentMethod: normalizePaymentMethod(raw.paymentMethod),
    paymentStatus: normalizePaymentStatus(raw.paymentStatus ?? raw.status),
    items,
    discountTHB,
    discountLabel: cleanText(raw.discountLabel, 100) || undefined,
    shippingFeeTHB,
    notes: cleanText(raw.notes, 300) || `รับคำสั่งซื้อจาก ${source}`,
    source,
  };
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
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    totalBytes += buf.length;
    if (totalBytes > 100 * 1024) {
      throw new Error('Payload too large');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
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
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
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

  if (req.method === 'GET') {
    const providedKey = extractConnectionKey(req);
    const hasExplicitKey = Boolean(providedKey);
    const sameOriginAdmin = isSameOriginAdminBrowser(req);

    if (hasExplicitKey) {
      if (!verifyConnectionKey(providedKey)) {
        sendJson(res, 401, {
          ok: false,
          error: 'รหัสเชื่อมต่อไม่ถูกต้อง กรุณาระบุรหัสเชื่อมต่อให้ถูกต้อง',
        });
        return;
      }
    } else if (!sameOriginAdmin) {
      if (!isAuthConfigured()) {
        sendJson(res, 403, {
          ok: false,
          error: 'ยังไม่ได้ตั้งค่า ADMIN_CONNECTION_KEY หรือรหัสเชื่อมต่อ',
        });
        return;
      }
      sendJson(res, 401, {
        ok: false,
        error: 'กรุณาระบุ Header x-connection-key หรือ x-webhook-secret ให้ถูกต้อง',
      });
      return;
    }

    const orders = readOrders();
    sendJson(res, 200, {ok: true, orders});
    return;
  }

  if (req.method === 'POST') {
    let body: unknown;
    try {
      body = await parseRequestBody(req);
    } catch {
      sendJson(res, 400, {ok: false, error: 'รูปแบบข้อมูล JSON ไม่ถูกต้อง'});
      return;
    }

    const bodyRecord =
      body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
    const isSameOriginManualCreate =
      isSameHostOrigin(req) &&
      bodyRecord.source !== 'gg-six-sepia.vercel.app' &&
      bodyRecord.requireConnectionKey !== true;

    if (!isSameOriginManualCreate) {
      if (!isAuthConfigured()) {
        sendJson(res, 403, {
          ok: false,
          error:
            'ยังไม่ได้ตั้งค่า ADMIN_CONNECTION_KEY บน Environment Variables หรือตั้งค่ารหัสเชื่อมต่อ',
        });
        return;
      }

      const providedKey = extractConnectionKey(req, body);
      if (!verifyConnectionKey(providedKey)) {
        sendJson(res, 401, {
          ok: false,
          error: 'รหัสเชื่อมต่อไม่ถูกต้อง ระบบปฏิเสธการรับคำสั่งซื้อ',
        });
        return;
      }
    }

    const order = normalizeIncomingOrder(body, origin);
    if (!order) {
      sendJson(res, 400, {
        ok: false,
        error: 'ข้อมูลคำสั่งซื้อไม่ครบถ้วน (ต้องระบุ customerName และ items อย่างน้อย 1 รายการ)',
      });
      return;
    }

    const existing = readOrders();
    const deduped = existing.filter((o) => o.id !== order.id);
    const updated = [order, ...deduped];
    writeOrders(updated);

    sendJson(res, 201, {ok: true, order});
    return;
  }

  if (req.method === 'DELETE') {
    if (!isSameOriginAdminBrowser(req)) {
      const providedKey = extractConnectionKey(req);
      if (!verifyConnectionKey(providedKey)) {
        sendJson(res, 401, {ok: false, error: 'รหัสเชื่อมต่อไม่ถูกต้อง'});
        return;
      }
    }

    let rawId = req.query?.id;
    if (!rawId && req.url) {
      try {
        const parsedUrl = new URL(req.url, 'http://localhost');
        rawId = parsedUrl.searchParams.get('id') || undefined;
      } catch {
        // Ignore URL parse errors
      }
    }
    const idValue = Array.isArray(rawId) ? rawId[0] : rawId;
    const targetId = cleanText(idValue, 40);
    if (!targetId) {
      sendJson(res, 400, {ok: false, error: 'กรุณาระบุรหัสคำสั่งซื้อที่ต้องการลบ'});
      return;
    }

    const existing = readOrders();
    const updated = existing.filter((o) => o.id !== targetId);
    if (updated.length === existing.length) {
      sendJson(res, 404, {ok: false, error: 'ไม่พบคำสั่งซื้อที่ระบุ'});
      return;
    }

    writeOrders(updated);
    sendJson(res, 200, {ok: true, deletedId: targetId});
    return;
  }

  sendJson(res, 405, {ok: false, error: 'Method Not Allowed'});
}
