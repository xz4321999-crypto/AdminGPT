import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, {type NextFunction, type Request, type Response} from 'express';
import type {AdminOrder, OrderItem, PaymentStatus} from './src/types/orders.ts';

const PORT = Number(process.env.PORT) || 3000;
const STORAGE_DIR = path.resolve(process.cwd(), 'storage');
const ORDERS_FILE = path.resolve(STORAGE_DIR, 'orders.json');
const BRIDGE_AUTH_FILE = path.resolve(STORAGE_DIR, 'bridge-auth.json');

if (
  !ORDERS_FILE.startsWith(STORAGE_DIR + path.sep) ||
  !BRIDGE_AUTH_FILE.startsWith(STORAGE_DIR + path.sep)
) {
  throw new Error('Invalid storage path configuration');
}

interface StoredBridgeAuth {
  salt: string;
  hash: string;
  claimedAt: string;
}

function ensureStorageSeeded(): AdminOrder[] {
  if (!fs.existsSync(STORAGE_DIR)) {
    fs.mkdirSync(STORAGE_DIR, {recursive: true});
  }
  if (!fs.existsSync(ORDERS_FILE)) {
    fs.writeFileSync(ORDERS_FILE, '[]', 'utf8');
    return [];
  }
  try {
    const raw = fs.readFileSync(ORDERS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed as AdminOrder[];
    }
  } catch {
    // Fallback to empty list if file is corrupted
  }
  return [];
}

function readOrders(): AdminOrder[] {
  return ensureStorageSeeded();
}

function writeOrders(orders: AdminOrder[]): void {
  if (!fs.existsSync(STORAGE_DIR)) {
    fs.mkdirSync(STORAGE_DIR, {recursive: true});
  }
  fs.writeFileSync(ORDERS_FILE, JSON.stringify(orders, null, 2), 'utf8');
}

function readBridgeAuth(): StoredBridgeAuth | null {
  if (!fs.existsSync(BRIDGE_AUTH_FILE)) return null;
  try {
    const raw = fs.readFileSync(BRIDGE_AUTH_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoredBridgeAuth>;
    if (typeof parsed.salt === 'string' && typeof parsed.hash === 'string') {
      return {
        salt: parsed.salt,
        hash: parsed.hash,
        claimedAt: typeof parsed.claimedAt === 'string' ? parsed.claimedAt : '',
      };
    }
  } catch {
    return null;
  }
  return null;
}

function writeBridgeAuth(auth: StoredBridgeAuth): void {
  if (!fs.existsSync(STORAGE_DIR)) {
    fs.mkdirSync(STORAGE_DIR, {recursive: true});
  }
  fs.writeFileSync(BRIDGE_AUTH_FILE, JSON.stringify(auth, null, 2), 'utf8');
}

function getEnvSecrets(): string[] {
  return [
    process.env.ADMIN_CONNECTION_KEY,
    process.env.ADMIN_WEBHOOK_SECRET,
    process.env.WEBHOOK_SECRET,
  ]
    .map((val) => (typeof val === 'string' ? val.trim() : ''))
    .filter(Boolean);
}

function getBridgeAuthState(): {
  ok: true;
  status: 'ready';
  configured: boolean;
  source: 'env' | 'claimed' | 'unconfigured';
} {
  if (getEnvSecrets().length > 0) {
    return {ok: true, status: 'ready', configured: true, source: 'env'};
  }
  if (readBridgeAuth()) {
    return {ok: true, status: 'ready', configured: true, source: 'claimed'};
  }
  return {ok: true, status: 'ready', configured: false, source: 'unconfigured'};
}

function verifyConnectionKey(providedKey: string): boolean {
  const cleanProvided = providedKey.trim();
  if (!cleanProvided) return false;

  const envSecrets = getEnvSecrets();
  if (envSecrets.length > 0) {
    const providedBuf = Buffer.from(cleanProvided, 'utf8');
    return envSecrets.some((expected) => {
      const expectedBuf = Buffer.from(expected, 'utf8');
      if (expectedBuf.length !== providedBuf.length) return false;
      return crypto.timingSafeEqual(expectedBuf, providedBuf);
    });
  }

  const stored = readBridgeAuth();
  if (!stored) return false;

  try {
    const derived = crypto.scryptSync(cleanProvided, stored.salt, 64);
    const storedBuf = Buffer.from(stored.hash, 'hex');
    if (derived.length !== storedBuf.length) return false;
    return crypto.timingSafeEqual(derived, storedBuf);
  } catch {
    return false;
  }
}

function extractConnectionKey(req: Request): string {
  const headerKey = req.header('x-connection-key') || req.header('x-webhook-secret');
  if (headerKey) return headerKey;

  const authHeader = req.header('authorization');
  if (authHeader && /^Bearer\s+/i.test(authHeader)) {
    return authHeader.replace(/^Bearer\s+/i, '').trim();
  }

  if (req.body && typeof req.body === 'object' && typeof req.body.connectionKey === 'string') {
    return req.body.connectionKey;
  }

  return '';
}

function isSameHostOrigin(req: Request): boolean {
  const origin = req.header('origin');
  const host = req.header('host');
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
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

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({limit: '100kb'}));

  // Scoped CORS for external storefront https://gg-six-sepia.vercel.app/ & same-origin UI
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const origin = req.header('origin');
    const host = req.header('host');
    if (origin && isAllowedOrigin(origin, host)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, x-connection-key, x-webhook-secret, Authorization',
      );
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Check bridge connection key status
  app.get('/api/bridge/status', (_req: Request, res: Response) => {
    res.json(getBridgeAuthState());
  });

  // One-time bootstrap to claim & hash the connection key (locks once set)
  app.post('/api/bridge/setup', (req: Request, res: Response) => {
    if (!isSameHostOrigin(req) && req.header('origin')) {
      res.status(403).json({error: 'Setup is restricted to the Admin origin'});
      return;
    }

    const state = getBridgeAuthState();
    if (state.configured) {
      res.status(409).json({
        error: 'รหัสเชื่อมต่อถูกตั้งค่าไว้แล้ว ไม่สามารถตั้งค่าซ้ำได้',
      });
      return;
    }

    const key = cleanText(req.body?.key, 128);
    if (key.length < 6) {
      res.status(400).json({error: 'รหัสเชื่อมต่อต้องมีความยาวอย่างน้อย 6 ตัวอักษร'});
      return;
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(key, salt, 64).toString('hex');
    writeBridgeAuth({
      salt,
      hash,
      claimedAt: new Date().toISOString(),
    });

    res.status(201).json({ok: true, configured: true, source: 'claimed'});
  });

  // Verify connection key endpoint
  app.post('/api/bridge/verify', (req: Request, res: Response) => {
    const state = getBridgeAuthState();
    if (!state.configured) {
      res.status(403).json({error: 'ยังไม่ได้ตั้งค่ารหัสเชื่อมต่อระหว่างเว็บ'});
      return;
    }
    const provided = extractConnectionKey(req) || cleanText(req.body?.key, 128);
    if (!verifyConnectionKey(provided)) {
      res.status(401).json({error: 'รหัสเชื่อมต่อไม่ถูกต้อง'});
      return;
    }
    res.json({ok: true});
  });

  // Get all persisted orders (cross-origin or explicit-key callers must present valid connection key)
  app.get('/api/orders', (req: Request, res: Response) => {
    const origin = req.header('origin');
    const provided = extractConnectionKey(req);
    const isCrossOrigin = Boolean(origin && !isSameHostOrigin(req));
    if (provided || isCrossOrigin) {
      if (!verifyConnectionKey(provided)) {
        res.status(401).json({ok: false, error: 'รหัสเชื่อมต่อไม่ถูกต้อง กรุณาระบุรหัสเชื่อมต่อให้ถูกต้อง'});
        return;
      }
    }

    const orders = readOrders();
    res.json({ok: true, orders});
  });

  // Receive & persist order from https://gg-six-sepia.vercel.app/ or Admin UI
  app.post('/api/orders', (req: Request, res: Response) => {
    const isCrossOrigin = !isSameHostOrigin(req);
    const isBridgePayload =
      isCrossOrigin ||
      req.body?.source === 'gg-six-sepia.vercel.app' ||
      req.body?.requireConnectionKey === true;

    if (isBridgePayload) {
      const state = getBridgeAuthState();
      if (!state.configured) {
        res.status(403).json({
          error: 'ยังไม่ได้ตั้งค่ารหัสเชื่อมต่อระหว่างเว็บ กรุณาตั้งค่ารหัสเชื่อมต่อก่อนรับคำสั่งซื้อ',
        });
        return;
      }
      const provided = extractConnectionKey(req);
      if (!verifyConnectionKey(provided)) {
        res.status(401).json({
          error: 'รหัสเชื่อมต่อไม่ถูกต้อง ระบบปฏิเสธการรับคำสั่งซื้อ',
        });
        return;
      }
    }

    const order = normalizeIncomingOrder(req.body, req.header('origin'));
    if (!order) {
      res.status(400).json({
        error: 'ข้อมูลคำสั่งซื้อไม่ครบถ้วน (ต้องระบุ customerName และ items อย่างน้อย 1 รายการ)',
      });
      return;
    }

    const existing = readOrders();
    const deduped = existing.filter((o) => o.id !== order.id);
    const updated = [order, ...deduped];
    writeOrders(updated);

    res.status(201).json({ok: true, order});
  });

  // Update payment status (same-origin Admin or authenticated bridge)
  app.patch('/api/orders/:id/status', (req: Request, res: Response) => {
    const origin = req.header('origin');
    if (origin && !isSameHostOrigin(req)) {
      if (!verifyConnectionKey(extractConnectionKey(req))) {
        res.status(401).json({error: 'รหัสเชื่อมต่อไม่ถูกต้อง'});
        return;
      }
    }

    const targetId = cleanText(req.params.id, 40);
    const nextStatus = req.body?.paymentStatus;
    if (nextStatus !== 'paid' && nextStatus !== 'pending' && nextStatus !== 'cancelled') {
      res.status(400).json({error: 'สถานะการชำระเงินไม่ถูกต้อง'});
      return;
    }

    const orders = readOrders();
    const index = orders.findIndex((o) => o.id === targetId);
    if (index === -1) {
      res.status(404).json({error: 'ไม่พบคำสั่งซื้อที่ระบุ'});
      return;
    }

    orders[index] = {...orders[index], paymentStatus: nextStatus};
    writeOrders(orders);
    res.json({ok: true, order: orders[index]});
  });

  if (process.env.NODE_ENV !== 'production') {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  ensureStorageSeeded();

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GEAR PRO STORE Admin server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
