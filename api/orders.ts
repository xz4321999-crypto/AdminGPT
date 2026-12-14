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
  trackingCode?: string;
  orderStatusText?: string;
  orderDate: string;
  receiptDate: string;
  customerName: string;
  customerPhone: string;
  customerContact: string;
  shippingAddress: string;
  shippingMethod: string;
  paymentMethod: string;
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

const KV_ORDERS_KEY = 'gearpro:orders:v1';

function getKvConfig(): {url: string; token: string} | null {
  const url = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').trim();
  const token = (
    process.env.KV_REST_API_TOKEN ||
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    ''
  ).trim();
  if (!url || !token) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  } catch {
    return null;
  }
  return {url: url.replace(/\/+$/, ''), token};
}

function readLocalOrders(): AdminOrder[] {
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

function writeLocalOrders(orders: AdminOrder[]): void {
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

function mergeOrderLists(primary: AdminOrder[], secondary: AdminOrder[]): AdminOrder[] {
  const map = new Map<string, AdminOrder>();
  for (const order of secondary) {
    if (order && typeof order.id === 'string') {
      map.set(order.id, order);
    }
  }
  for (const order of primary) {
    if (order && typeof order.id === 'string') {
      map.set(order.id, order);
    }
  }
  const seen = new Set<string>();
  const merged: AdminOrder[] = [];
  for (const order of [...primary, ...secondary]) {
    if (!order || typeof order.id !== 'string' || seen.has(order.id)) continue;
    seen.add(order.id);
    const latest = map.get(order.id);
    if (latest) merged.push(latest);
  }
  return merged;
}

async function readOrders(): Promise<AdminOrder[]> {
  const localOrders = readLocalOrders();
  const kv = getKvConfig();
  if (!kv) return localOrders;

  try {
    const res = await fetch(`${kv.url}/get/${encodeURIComponent(KV_ORDERS_KEY)}`, {
      headers: {Authorization: `Bearer ${kv.token}`},
    });
    if (!res.ok) return localOrders;
    const data = (await res.json()) as {result?: unknown};
    if (typeof data.result === 'string' && data.result.trim()) {
      const parsed = JSON.parse(data.result);
      if (Array.isArray(parsed)) {
        const merged = mergeOrderLists(parsed as AdminOrder[], localOrders);
        writeLocalOrders(merged);
        return merged;
      }
    }
  } catch {
    // Fallback to local/memory orders
  }
  return localOrders;
}

async function writeOrders(orders: AdminOrder[]): Promise<void> {
  writeLocalOrders(orders);
  const kv = getKvConfig();
  if (!kv) return;

  try {
    await fetch(`${kv.url}/set/${encodeURIComponent(KV_ORDERS_KEY)}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${kv.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(JSON.stringify(orders)),
    });
  } catch {
    // Local/memory orders remain intact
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
  if (
    s.includes('ยกเลิก') ||
    s === 'cancelled' ||
    s === 'canceled' ||
    s === 'failed' ||
    s === 'rejected'
  ) {
    return 'cancelled';
  }
  if (
    s.includes('จ่ายเงินแล้ว') ||
    s.includes('ชำระเงินแล้ว') ||
    s.includes('ชำระแล้ว') ||
    s.includes('โอนแล้ว') ||
    s === 'paid' ||
    s === 'completed' ||
    s === 'success' ||
    s === 'verified' ||
    s === 'approved' ||
    s === 'confirmed'
  ) {
    return 'paid';
  }
  return 'pending';
}

function normalizeShippingMethod(val: unknown): string {
  const s = cleanText(val, 140);
  if (!s) return 'จัดส่งพัสดุทั่วไทย';
  const lower = s.toLowerCase();
  if (
    lower.includes('รับสินค้า') ||
    lower.includes('หน้าร้าน') ||
    lower.includes('pickup') ||
    lower.includes('school')
  ) {
    return 'รับสินค้าที่หน้าร้าน (วิทยาลัยอาชีวศึกษาเอเซีย)';
  }
  return s;
}

function normalizePaymentMethod(val: unknown): string {
  const s = cleanText(val, 100);
  if (!s) return 'PromptPay QR Code';
  const lower = s.toLowerCase();
  if (lower.includes('กสิกร') || lower.includes('kbank')) return 'โอนผ่านธนาคารกสิกรไทย';
  if (lower.includes('ไทยพาณิชย์') || lower.includes('scb')) return 'โอนผ่านธนาคารไทยพาณิชย์';
  if (lower.includes('สด') || lower === 'cash') return 'ชำระเงินสดหน้าร้าน';
  return s;
}

function formatFullName(
  raw: Record<string, unknown>,
  customerObj: Record<string, unknown>,
  shippingObj: Record<string, unknown>,
): string {
  const direct = cleanText(
    raw.customerName ??
      raw.fullName ??
      raw.name ??
      raw.recipientName ??
      raw.recipient ??
      raw.buyerName ??
      customerObj.fullName ??
      customerObj.name ??
      shippingObj.fullName ??
      shippingObj.name ??
      shippingObj.recipientName,
    140,
  );
  if (direct) return direct;

  const first = cleanText(
    raw.firstName ??
      raw.firstname ??
      raw.fname ??
      customerObj.firstName ??
      customerObj.firstname ??
      customerObj.fname ??
      shippingObj.firstName ??
      shippingObj.firstname,
    70,
  );
  const last = cleanText(
    raw.lastName ??
      raw.lastname ??
      raw.lname ??
      customerObj.lastName ??
      customerObj.lastname ??
      customerObj.lname ??
      shippingObj.lastName ??
      shippingObj.lastname,
    70,
  );
  return [first, last].filter(Boolean).join(' ').trim();
}

function formatAddress(
  raw: Record<string, unknown>,
  customerObj: Record<string, unknown>,
  shippingObj: Record<string, unknown>,
  shippingMethod: string,
): string {
  const directCandidate =
    raw.shippingAddress ??
    raw.fullAddress ??
    raw.deliveryAddress ??
    raw.recipientAddress ??
    raw.address ??
    shippingObj.fullAddress ??
    shippingObj.address ??
    customerObj.fullAddress ??
    customerObj.address;

  if (typeof directCandidate === 'string') {
    const cleaned = cleanText(directCandidate, 300);
    if (cleaned) return cleaned;
  }

  const addrObj =
    directCandidate && typeof directCandidate === 'object'
      ? (directCandidate as Record<string, unknown>)
      : shippingObj;

  const parts = [
    cleanText(addrObj.addressLine ?? addrObj.street ?? addrObj.houseNo ?? addrObj.detail ?? raw.addressLine, 160),
    cleanText(addrObj.subdistrict ?? addrObj.tambon ?? raw.subdistrict ?? raw.tambon, 60),
    cleanText(addrObj.district ?? addrObj.amphoe ?? raw.district ?? raw.amphoe, 60),
    cleanText(addrObj.province ?? raw.province, 60),
    cleanText(addrObj.postalCode ?? addrObj.zipCode ?? addrObj.zip ?? raw.postalCode ?? raw.zipCode, 20),
  ].filter(Boolean);

  if (parts.length > 0) {
    return parts.join(' ').slice(0, 300);
  }

  // Handle storefront strings like "จัดส่งพัสดุทั่วไทย (ที่อยู่...)" when address wasn't sent separately
  const parenIdx = shippingMethod.indexOf('(');
  if (parenIdx !== -1 && shippingMethod.endsWith(')')) {
    const inside = shippingMethod.slice(parenIdx + 1, -1).trim();
    if (
      inside &&
      !inside.toLowerCase().includes('flash') &&
      !inside.toLowerCase().includes('kerry') &&
      !inside.includes('ฟรี') &&
      !inside.includes('วิทยาลัยอาชีวศึกษาเอเซีย')
    ) {
      return inside.slice(0, 300);
    }
  }

  return shippingMethod.includes('หน้าร้าน')
    ? 'วิทยาลัยอาชีวศึกษาเอเซีย (ร้านอยู่ภายในโรงเรียน)'
    : '-';
}

function normalizeIncomingOrder(body: unknown, originHeader?: string): AdminOrder | null {
  if (!body || typeof body !== 'object') return null;
  const raw = body as Record<string, unknown>;
  const customerObj =
    raw.customer && typeof raw.customer === 'object'
      ? (raw.customer as Record<string, unknown>)
      : {};
  const shippingObj =
    raw.shipping && typeof raw.shipping === 'object'
      ? (raw.shipping as Record<string, unknown>)
      : {};

  let customerName = formatFullName(raw, customerObj, shippingObj);
  if (!customerName) return null;

  const rawItems = Array.isArray(raw.items)
    ? raw.items
    : Array.isArray(raw.cart)
      ? raw.cart
      : Array.isArray(raw.cartItems)
        ? raw.cartItems
        : Array.isArray(raw.orderItems)
          ? raw.orderItems
          : Array.isArray(raw.products)
            ? raw.products
            : Array.isArray(raw.lineItems)
              ? raw.lineItems
              : Array.isArray(raw.inventoryItems)
                ? raw.inventoryItems
                : Array.isArray(raw.inventory)
                  ? raw.inventory
                  : [];

  const items: OrderItem[] = [];
  for (const entry of rawItems.slice(0, 50)) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    const productObj =
      item.product && typeof item.product === 'object'
        ? (item.product as Record<string, unknown>)
        : item.inventory && typeof item.inventory === 'object'
          ? (item.inventory as Record<string, unknown>)
          : {};
    const name = cleanText(
      item.name ?? item.productName ?? item.title ?? item.itemName ?? productObj.name ?? productObj.title,
      160,
    );
    if (!name) continue;
    const sku = cleanText(
      item.sku ??
        item.code ??
        item.productCode ??
        item.itemCode ??
        item.id ??
        productObj.sku ??
        productObj.code ??
        productObj.id,
      40,
      'INV-GEAR',
    );
    const category = cleanText(
      item.category ?? item.type ?? productObj.category,
      80,
      'อุปกรณ์เสริมคอมพิวเตอร์',
    );
    const quantity = Math.round(
      toSafeNumber(item.quantity ?? item.qty ?? item.amount ?? item.count, 1, 999, 1),
    );
    const rawUnitPrice =
      item.unitPriceTHB ??
      item.unitPrice ??
      item.priceTHB ??
      item.price ??
      item.salePrice ??
      productObj.unitPriceTHB ??
      productObj.priceTHB ??
      productObj.price;
    const rawLineTotal = toSafeNumber(item.totalPrice ?? item.subtotal, 0, 10_000_000, 0);
    const unitPriceTHB =
      rawUnitPrice !== undefined
        ? toSafeNumber(rawUnitPrice, 0, 1_000_000, 0)
        : quantity > 0
          ? Math.round(rawLineTotal / quantity)
          : 0;

    items.push({sku, name, category, quantity, unitPriceTHB});
  }

  if (items.length === 0) return null;

  const now = new Date();
  const seq = Math.floor(1000 + Math.random() * 9000);
  const id = cleanText(raw.id ?? raw.orderId ?? raw.orderNumber, 40, `GP-${seq}`).replace(/^#/, '');
  const trackingCode = cleanText(
    raw.trackingCode ?? raw.trackingNumber ?? raw.trackingId ?? shippingObj.trackingCode,
    40,
  );
  const receiptNumber = cleanText(
    raw.receiptNumber,
    40,
    `RCP-2026-${id.replace(/\D/g, '').slice(-4) || seq}`,
  );

  const formattedOrderDate = cleanText(
    raw.paidAt ?? raw.paymentAt ?? raw.paymentDateTime ?? raw.orderDate ?? raw.createdAt,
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

  let customerPhone = cleanText(
    raw.customerPhone ??
      raw.phone ??
      raw.tel ??
      raw.mobile ??
      raw.phoneNumber ??
      customerObj.phone ??
      customerObj.tel ??
      customerObj.mobile ??
      shippingObj.phone ??
      shippingObj.tel,
    40,
    '-',
  );

  // Extract phone if combined like "ฟหกฟหก (0101010101)"
  const combinedMatch = customerName.match(/^(.+?)\s*\((\d[\d\s-]{6,15})\)$/);
  if (combinedMatch) {
    customerName = combinedMatch[1].trim();
    if (customerPhone === '-') {
      customerPhone = combinedMatch[2].trim();
    }
  }

  const customerContact = cleanText(
    raw.customerContact ??
      raw.contactLineOrEmail ??
      raw.lineId ??
      raw.line ??
      raw.email ??
      raw.contact ??
      customerObj.lineId ??
      customerObj.email ??
      shippingObj.email,
    120,
    '-',
  );
  const shippingMethod = normalizeShippingMethod(
    raw.shippingMethod ?? raw.deliveryMethod ?? shippingObj.method,
  );
  const shippingAddress = formatAddress(raw, customerObj, shippingObj, shippingMethod);

  const subtotal = items.reduce((s, i) => s + i.quantity * i.unitPriceTHB, 0);
  const discountTHB = toSafeNumber(raw.discountTHB ?? raw.discount, 0, subtotal, 0);
  const defaultShipping =
    shippingMethod.includes('หน้าร้าน') || subtotal - discountTHB >= 2500 ? 0 : 50;
  const shippingFeeTHB =
    raw.shippingFeeTHB !== undefined || raw.shippingFee !== undefined
      ? toSafeNumber(raw.shippingFeeTHB ?? raw.shippingFee, 0, 10000, defaultShipping)
      : defaultShipping;

  const rawStatusSource = raw.paymentStatus ?? raw.orderStatus ?? raw.status ?? raw.statusText;
  const paymentStatus = normalizePaymentStatus(rawStatusSource);
  const orderStatusText = cleanText(
    raw.orderStatusText ?? raw.statusText ?? raw.statusLabel ?? (typeof raw.status === 'string' ? raw.status : ''),
    100,
  );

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
    ...(trackingCode ? {trackingCode} : {}),
    ...(orderStatusText ? {orderStatusText} : {}),
    orderDate: formattedOrderDate,
    receiptDate: formattedReceiptDate,
    customerName,
    customerPhone,
    customerContact,
    shippingAddress,
    shippingMethod,
    paymentMethod: normalizePaymentMethod(raw.paymentMethod),
    paymentStatus,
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
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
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

    const orders = await readOrders();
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

    const existing = await readOrders();
    const deduped = existing.filter((o) => o.id !== order.id);
    const updated = [order, ...deduped];
    await writeOrders(updated);

    sendJson(res, 201, {ok: true, order});
    return;
  }

  sendJson(res, 405, {ok: false, error: 'Method Not Allowed'});
}
