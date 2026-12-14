import crypto from 'node:crypto';
import fs from 'node:fs';
import type {IncomingMessage, ServerResponse} from 'node:http';
import path from 'node:path';
import {createClient, type SupabaseClient} from '@supabase/supabase-js';

export type PaymentStatus = 'paid' | 'pending' | 'cancelled';

export interface OrderItem {
  sku: string;
  name: string;
  category: string;
  quantity: number;
  unitPriceTHB: number;
}

export interface AdminOrder {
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
  slipUrl?: string;
  totalAmount?: number;
  createdAt?: string;
}

export const STORE_PUBLIC_IDENTITY = {
  name: 'GEAR PRO STORE',
  subtitle: 'ศูนย์จำหน่ายอุปกรณ์เสริมคอมพิวเตอร์และเกมมิ่งเกียร์ครบวงจร',
  website: 'https://gg-six-sepia.vercel.app/',
  location: 'ร้านตั้งอยู่ภายในโรงเรียน วิทยาลัยอาชีวศึกษาเอเซีย',
  phones: ['092-928-1492', '094-553-8133'],
  lineId: '@976nckzj',
  email: 'Gearprostore@gmail.com',
  taxId: '0-1055-64112-89-4',
};

export type VercelRequest = IncomingMessage & {
  query?: Record<string, unknown>;
  body?: unknown;
};

export type VercelResponse = ServerResponse & {
  status?: (code: number) => VercelResponse;
  json?: (data: unknown) => void;
};

interface StoredBridgeAuth {
  salt: string;
  hash: string;
  claimedAt: string;
}

export const STOREFRONT_ORIGIN = 'https://gg-six-sepia.vercel.app';
export const MAX_PDF_BYTES = 5 * 1024 * 1024;
export const MAX_REQUEST_BYTES = 8 * 1024 * 1024;

const ORDERS_STORE_SYMBOL = Symbol.for('gearpro.orders');
const BRIDGE_AUTH_SYMBOL = Symbol.for('gearpro.bridgeAuth');
const SUPABASE_CLIENT_SYMBOL = Symbol.for('gearpro.supabaseClient');
const KV_ORDERS_KEY = 'gearpro:orders:v1';

export function isSupabaseConfigured(): boolean {
  const url = (process.env.SUPABASE_URL || '').trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function getSupabaseAdminClient(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  const cached = (globalThis as Record<symbol, SupabaseClient | undefined>)[SUPABASE_CLIENT_SYMBOL];
  if (cached) return cached;

  const url = (process.env.SUPABASE_URL || '').trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const client = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  (globalThis as Record<symbol, SupabaseClient | undefined>)[SUPABASE_CLIENT_SYMBOL] = client;
  return client;
}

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

export function getHeader(req: IncomingMessage, name: string): string {
  const raw = req.headers[name.toLowerCase()];
  if (Array.isArray(raw)) return raw[0] ?? '';
  return typeof raw === 'string' ? raw : '';
}

export function getConfiguredSecrets(): string[] {
  return [
    process.env.ADMIN_CONNECTION_KEY,
    process.env.ADMIN_WEBHOOK_SECRET,
    process.env.WEBHOOK_SECRET,
  ]
    .map((val) => (typeof val === 'string' ? val.trim() : ''))
    .filter(Boolean);
}

export function readClaimedAuth(): StoredBridgeAuth | null {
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

export function isAuthConfigured(): boolean {
  return getConfiguredSecrets().length > 0 || readClaimedAuth() !== null;
}

export function verifyConnectionKey(providedKey: string): boolean {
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

export function extractConnectionKey(req: IncomingMessage, body?: unknown): string {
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

export function isAllowedOrigin(origin: string | undefined, hostHeader: string | undefined): boolean {
  if (!origin) return true;
  if (origin === STOREFRONT_ORIGIN) return true;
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

export function isSameHostOrigin(req: IncomingMessage): boolean {
  const origin = getHeader(req, 'origin');
  const host = getHeader(req, 'host');
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function isSameOriginAdminBrowser(req: IncomingMessage): boolean {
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

export function applyCorsHeaders(
  req: VercelRequest,
  res: VercelResponse,
  allowedMethods = 'GET, POST, OPTIONS',
): string | undefined {
  const origin = getHeader(req, 'origin') || undefined;
  const host = getHeader(req, 'host') || undefined;

  if (origin && isAllowedOrigin(origin, host)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', allowedMethods);
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, x-connection-key, x-webhook-secret, Authorization',
    );
  }

  return origin;
}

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

export function computeOrderTotal(order: AdminOrder): number {
  if (typeof order.totalAmount === 'number' && Number.isFinite(order.totalAmount) && order.totalAmount >= 0) {
    return order.totalAmount;
  }
  const subtotal = order.items.reduce((sum, item) => sum + item.quantity * item.unitPriceTHB, 0);
  return Math.max(0, subtotal - (order.discountTHB || 0) + (order.shippingFeeTHB || 0));
}

export function sanitizeSlipUrl(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed) return undefined;
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(trimmed)) {
    return trimmed.slice(0, 2_000_000);
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString().slice(0, 2000);
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function formatIsoDatesForOrder(iso?: unknown): {
  orderDate: string;
  receiptDate: string;
  createdAt?: string;
} {
  const parsed =
    typeof iso === 'string' && iso.trim() && !Number.isNaN(Date.parse(iso))
      ? new Date(iso)
      : new Date();
  return {
    orderDate: `${parsed.toLocaleDateString('th-TH', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })} · ${parsed.toLocaleTimeString('th-TH', {hour: '2-digit', minute: '2-digit'})}`,
    receiptDate: parsed.toLocaleDateString('th-TH', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }),
    createdAt: typeof iso === 'string' && iso.trim() ? iso.trim() : parsed.toISOString(),
  };
}

export function mapSupabaseRowToAdminOrder(row: Record<string, unknown>): AdminOrder | null {
  const rawOrderCode = cleanText(row.order_code ?? row.orderCode ?? row.id, 60).replace(/^#/, '');
  if (!rawOrderCode) return null;

  let rawItems: unknown = row.items;
  if (typeof rawItems === 'string') {
    try {
      rawItems = JSON.parse(rawItems);
    } catch {
      rawItems = [];
    }
  }

  const normalizedItems: OrderItem[] = [];
  if (Array.isArray(rawItems)) {
    for (const entry of rawItems.slice(0, 50)) {
      if (!entry || typeof entry !== 'object') continue;
      const rec = entry as Record<string, unknown>;
      const name = cleanText(rec.name ?? rec.productName ?? rec.title, 160);
      if (!name) continue;
      const sku = cleanText(rec.sku ?? rec.code ?? rec.id, 40, 'INV-GEAR');
      const category = cleanText(rec.category ?? rec.type, 80, 'อุปกรณ์เสริมคอมพิวเตอร์');
      const quantity = Math.round(toSafeNumber(rec.quantity ?? rec.qty ?? 1, 1, 999, 1));
      const unitPriceTHB = toSafeNumber(
        rec.unitPriceTHB ?? rec.unitPrice ?? rec.priceTHB ?? rec.price ?? 0,
        0,
        1_000_000,
        0,
      );
      normalizedItems.push({sku, name, category, quantity, unitPriceTHB});
    }
  }

  const dates = formatIsoDatesForOrder(row.created_at ?? row.createdAt);
  const digits = rawOrderCode.replace(/\D/g, '').slice(-4);
  const itemsSubtotal = normalizedItems.reduce((s, i) => s + i.quantity * i.unitPriceTHB, 0);
  const explicitTotal =
    row.total_amount !== undefined && row.total_amount !== null
      ? toSafeNumber(row.total_amount, 0, 10_000_000, itemsSubtotal)
      : itemsSubtotal;

  const discountTHB =
    row.discount_thb !== undefined && row.discount_thb !== null
      ? toSafeNumber(row.discount_thb, 0, itemsSubtotal, 0)
      : explicitTotal < itemsSubtotal
        ? Math.max(0, itemsSubtotal - explicitTotal)
        : 0;
  const shippingFeeTHB =
    row.shipping_fee_thb !== undefined && row.shipping_fee_thb !== null
      ? toSafeNumber(row.shipping_fee_thb, 0, 10_000, 0)
      : explicitTotal > itemsSubtotal - discountTHB
        ? Math.max(0, explicitTotal - (itemsSubtotal - discountTHB))
        : 0;

  const slipUrl = sanitizeSlipUrl(row.slip_url ?? row.slipUrl);
  const shippingMethod = normalizeShippingMethod(row.shipping_method ?? row.shippingMethod);
  const paymentMethod = normalizePaymentMethod(row.payment_method ?? row.paymentMethod);
  const paymentStatus = normalizePaymentStatus(row.payment_status ?? row.paymentStatus);

  return {
    id: rawOrderCode,
    receiptNumber: cleanText(
      row.receipt_number ?? row.receiptNumber,
      40,
      `RCP-2026-${digits || rawOrderCode}`,
    ),
    ...(cleanText(row.tracking_code ?? row.trackingCode, 40)
      ? {trackingCode: cleanText(row.tracking_code ?? row.trackingCode, 40)}
      : {}),
    ...(cleanText(row.order_status_text ?? row.orderStatusText, 100)
      ? {orderStatusText: cleanText(row.order_status_text ?? row.orderStatusText, 100)}
      : {}),
    orderDate: cleanText(row.order_date ?? row.orderDate, 60, dates.orderDate),
    receiptDate: cleanText(row.receipt_date ?? row.receiptDate, 60, dates.receiptDate),
    customerName: cleanText(row.customer_name ?? row.customerName, 140, 'ลูกค้าหน้าร้าน'),
    customerPhone: cleanText(row.phone ?? row.customerPhone, 40, '-'),
    customerContact: cleanText(row.customer_contact ?? row.customerContact, 120, '-'),
    shippingAddress: cleanText(row.address ?? row.shippingAddress, 300, '-'),
    shippingMethod,
    paymentMethod,
    paymentStatus,
    items: normalizedItems,
    discountTHB,
    shippingFeeTHB,
    ...(slipUrl ? {slipUrl} : {}),
    totalAmount: explicitTotal,
    createdAt: dates.createdAt,
    notes: cleanText(row.notes, 300) || 'รับคำสั่งซื้อจาก gg-six-sepia.vercel.app',
    source: cleanText(row.source, 100, 'gg-six-sepia.vercel.app'),
  };
}

function toSupabaseOrderRow(order: AdminOrder): Record<string, unknown> {
  return {
    order_code: order.id,
    customer_name: order.customerName,
    phone: order.customerPhone,
    address: order.shippingAddress,
    shipping_method: order.shippingMethod,
    payment_method: order.paymentMethod,
    payment_status: order.paymentStatus,
    slip_url: order.slipUrl ?? null,
    items: order.items,
    total_amount: computeOrderTotal(order),
  };
}

export async function readOrders(): Promise<AdminOrder[]> {
  const localOrders = readLocalOrders();
  const supabase = getSupabaseAdminClient();

  if (supabase) {
    const {data, error} = await supabase
      .from('orders')
      .select('*')
      .order('created_at', {ascending: false});

    if (error) {
      throw new Error(`Supabase readOrders error: ${error.message}`);
    }

    const mapped = (Array.isArray(data) ? data : [])
      .map((row) => mapSupabaseRowToAdminOrder(row as Record<string, unknown>))
      .filter((o): o is AdminOrder => o !== null);

    // Preserve extra local-only metadata (like trackingCode or receiptNumber) when matching same order_code
    const localById = new Map(localOrders.map((o) => [o.id, o]));
    const enriched = mapped.map((sbOrder) => {
      const localMatch = localById.get(sbOrder.id);
      if (!localMatch) return sbOrder;
      return {
        ...localMatch,
        ...sbOrder,
        trackingCode: sbOrder.trackingCode || localMatch.trackingCode,
        orderStatusText: sbOrder.orderStatusText || localMatch.orderStatusText,
        customerContact:
          sbOrder.customerContact !== '-' ? sbOrder.customerContact : localMatch.customerContact,
        notes: localMatch.notes || sbOrder.notes,
      };
    });

    const merged = mergeOrderLists(enriched, localOrders);
    writeLocalOrders(merged);
    return merged;
  }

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

export async function writeOrders(orders: AdminOrder[]): Promise<void> {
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

export async function saveOrderToHistory(order: AdminOrder): Promise<AdminOrder[]> {
  const supabase = getSupabaseAdminClient();
  let persistedOrder = order;

  if (supabase) {
    const rowPayload = toSupabaseOrderRow(order);
    const {data: existingRow, error: lookupError} = await supabase
      .from('orders')
      .select('order_code')
      .eq('order_code', order.id)
      .maybeSingle();

    if (lookupError) {
      throw new Error(`Supabase lookup error: ${lookupError.message}`);
    }

    if (existingRow) {
      const {data: updatedRow, error: updateError} = await supabase
        .from('orders')
        .update(rowPayload)
        .eq('order_code', order.id)
        .select('*')
        .maybeSingle();

      if (updateError) {
        throw new Error(`Supabase update error: ${updateError.message}`);
      }
      if (updatedRow) {
        const mapped = mapSupabaseRowToAdminOrder(updatedRow as Record<string, unknown>);
        if (mapped) persistedOrder = {...order, ...mapped};
      }
    } else {
      const {data: insertedRow, error: insertError} = await supabase
        .from('orders')
        .insert(rowPayload)
        .select('*')
        .maybeSingle();

      if (insertError) {
        throw new Error(`Supabase insert error: ${insertError.message}`);
      }
      if (insertedRow) {
        const mapped = mapSupabaseRowToAdminOrder(insertedRow as Record<string, unknown>);
        if (mapped) persistedOrder = {...order, ...mapped};
      }
    }
  }

  const existingLocal = readLocalOrders();
  const deduped = existingLocal.filter((o) => o.id !== persistedOrder.id);
  const updatedLocal = [persistedOrder, ...deduped];
  await writeOrders(updatedLocal);
  return updatedLocal;
}

export async function getOrderByCode(orderCode: string): Promise<AdminOrder | null> {
  const normalizedCode = cleanText(orderCode, 60).replace(/^#/, '');
  if (!normalizedCode) return null;

  const supabase = getSupabaseAdminClient();
  if (supabase) {
    const {data, error} = await supabase
      .from('orders')
      .select('*')
      .eq('order_code', normalizedCode)
      .maybeSingle();

    if (error) {
      throw new Error(`Supabase receipt query error: ${error.message}`);
    }
    if (data) {
      return mapSupabaseRowToAdminOrder(data as Record<string, unknown>);
    }
  }

  const localOrders = readLocalOrders();
  return localOrders.find((o) => o.id.replace(/^#/, '') === normalizedCode) ?? null;
}

export async function updateOrderStatusInStore(
  orderCode: string,
  nextStatus: PaymentStatus,
): Promise<AdminOrder | null> {
  const normalizedCode = cleanText(orderCode, 60).replace(/^#/, '');
  if (!normalizedCode) return null;

  const supabase = getSupabaseAdminClient();
  let updatedFromSupabase: AdminOrder | null = null;

  if (supabase) {
    const {data, error} = await supabase
      .from('orders')
      .update({payment_status: nextStatus})
      .eq('order_code', normalizedCode)
      .select('*')
      .maybeSingle();

    if (error) {
      throw new Error(`Supabase status update error: ${error.message}`);
    }
    if (data) {
      updatedFromSupabase = mapSupabaseRowToAdminOrder(data as Record<string, unknown>);
    }
  }

  const localOrders = readLocalOrders();
  const index = localOrders.findIndex((o) => o.id.replace(/^#/, '') === normalizedCode);
  if (index !== -1) {
    localOrders[index] = {
      ...localOrders[index],
      ...(updatedFromSupabase || {}),
      paymentStatus: nextStatus,
    };
    await writeOrders(localOrders);
    return localOrders[index];
  }

  if (updatedFromSupabase) {
    await writeOrders([updatedFromSupabase, ...localOrders]);
    return updatedFromSupabase;
  }

  return null;
}

export function cleanText(val: unknown, maxLen = 240, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

export function toSafeNumber(val: unknown, min = 0, max = 10_000_000, fallback = 0): number {
  const n = typeof val === 'number' ? val : Number(String(val ?? '').replace(/,/g, '').trim());
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function normalizePaymentStatus(val: unknown): PaymentStatus {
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
    raw.customer_name ??
      raw.customerName ??
      raw.fullName ??
      raw.full_name ??
      raw.name ??
      raw.recipientName ??
      raw.recipient_name ??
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
      raw.first_name ??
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
      raw.last_name ??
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
    raw.shipping_address ??
    raw.shippingAddress ??
    raw.fullAddress ??
    raw.full_address ??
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
    cleanText(
      addrObj.addressLine ?? addrObj.street ?? addrObj.houseNo ?? addrObj.detail ?? raw.addressLine,
      160,
    ),
    cleanText(addrObj.subdistrict ?? addrObj.tambon ?? raw.subdistrict ?? raw.tambon, 60),
    cleanText(addrObj.district ?? addrObj.amphoe ?? raw.district ?? raw.amphoe, 60),
    cleanText(addrObj.province ?? raw.province, 60),
    cleanText(
      addrObj.postalCode ?? addrObj.zipCode ?? addrObj.zip ?? raw.postalCode ?? raw.zipCode,
      20,
    ),
  ].filter(Boolean);

  if (parts.length > 0) {
    return parts.join(' ').slice(0, 300);
  }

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

export function normalizeIncomingOrder(body: unknown, originHeader?: string): AdminOrder | null {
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

  let itemsSource: unknown =
    raw.items ??
    raw.cart ??
    raw.cartItems ??
    raw.orderItems ??
    raw.products ??
    raw.lineItems ??
    raw.inventoryItems ??
    raw.inventory;

  if (typeof itemsSource === 'string') {
    try {
      itemsSource = JSON.parse(itemsSource);
    } catch {
      itemsSource = [];
    }
  }

  const rawItems = Array.isArray(itemsSource) ? itemsSource : [];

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
      item.name ?? item.productName ?? item.product_name ?? item.title ?? item.itemName ?? productObj.name ?? productObj.title,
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
      item.unit_price ??
      item.unitPrice ??
      item.priceTHB ??
      item.price ??
      item.salePrice ??
      productObj.unitPriceTHB ??
      productObj.priceTHB ??
      productObj.price;
    const rawLineTotal = toSafeNumber(item.totalPrice ?? item.total_price ?? item.subtotal, 0, 10_000_000, 0);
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
  const id = cleanText(
    raw.order_code ?? raw.orderCode ?? raw.id ?? raw.orderId ?? raw.orderNumber,
    40,
    `GP-${seq}`,
  ).replace(/^#/, '');
  const trackingCode = cleanText(
    raw.tracking_code ?? raw.trackingCode ?? raw.trackingNumber ?? raw.trackingId ?? shippingObj.trackingCode,
    40,
  );
  const receiptNumber = cleanText(
    raw.receipt_number ?? raw.receiptNumber,
    40,
    `RCP-2026-${id.replace(/\D/g, '').slice(-4) || seq}`,
  );

  const formattedOrderDate = cleanText(
    raw.paidAt ?? raw.paymentAt ?? raw.paymentDateTime ?? raw.orderDate ?? raw.order_date ?? raw.created_at ?? raw.createdAt,
    60,
    `${now.toLocaleDateString('th-TH', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })} · ${now.toLocaleTimeString('th-TH', {hour: '2-digit', minute: '2-digit'})}`,
  );

  const formattedReceiptDate = cleanText(
    raw.receiptDate ?? raw.receipt_date,
    60,
    now.toLocaleDateString('th-TH', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }),
  );

  let customerPhone = cleanText(
    raw.customerPhone ??
      raw.customer_phone ??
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

  const combinedMatch = customerName.match(/^(.+?)\s*\((\d[\d\s-]{6,15})\)$/);
  if (combinedMatch) {
    customerName = combinedMatch[1].trim();
    if (customerPhone === '-') {
      customerPhone = combinedMatch[2].trim();
    }
  }

  const customerContact = cleanText(
    raw.customerContact ??
      raw.customer_contact ??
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
    raw.shipping_method ?? raw.shippingMethod ?? raw.deliveryMethod ?? shippingObj.method,
  );
  const shippingAddress = formatAddress(raw, customerObj, shippingObj, shippingMethod);

  const subtotal = items.reduce((s, i) => s + i.quantity * i.unitPriceTHB, 0);
  const discountTHB = toSafeNumber(raw.discountTHB ?? raw.discount_thb ?? raw.discount, 0, subtotal, 0);
  const defaultShipping =
    shippingMethod.includes('หน้าร้าน') || subtotal - discountTHB >= 2500 ? 0 : 50;

  const explicitTotalRaw = raw.total_amount ?? raw.totalAmount ?? raw.total;
  const hasExplicitTotal = explicitTotalRaw !== undefined && explicitTotalRaw !== null && explicitTotalRaw !== '';
  const parsedExplicitTotal = hasExplicitTotal
    ? toSafeNumber(explicitTotalRaw, 0, 10_000_000, subtotal)
    : undefined;

  const shippingFeeTHB =
    raw.shippingFeeTHB !== undefined || raw.shipping_fee_thb !== undefined || raw.shippingFee !== undefined
      ? toSafeNumber(
          raw.shippingFeeTHB ?? raw.shipping_fee_thb ?? raw.shippingFee,
          0,
          10000,
          defaultShipping,
        )
      : parsedExplicitTotal !== undefined && parsedExplicitTotal >= subtotal - discountTHB
        ? Math.max(0, parsedExplicitTotal - (subtotal - discountTHB))
        : defaultShipping;

  const rawStatusSource =
    raw.payment_status ?? raw.paymentStatus ?? raw.orderStatus ?? raw.status ?? raw.statusText;
  const paymentStatus = normalizePaymentStatus(rawStatusSource);
  const orderStatusText = cleanText(
    raw.orderStatusText ??
      raw.order_status_text ??
      raw.statusText ??
      raw.statusLabel ??
      (typeof raw.status === 'string' ? raw.status : ''),
    100,
  );

  const slipUrl = sanitizeSlipUrl(
    raw.slip_url ?? raw.slipUrl ?? raw.slipImage ?? raw.paymentSlip ?? raw.slip,
  );

  const source = cleanText(
    raw.source,
    100,
    originHeader?.includes('gg-six-sepia.vercel.app')
      ? 'gg-six-sepia.vercel.app'
      : 'gg-six-sepia.vercel.app',
  );

  const totalAmount =
    parsedExplicitTotal !== undefined
      ? parsedExplicitTotal
      : Math.max(0, subtotal - discountTHB + shippingFeeTHB);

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
    paymentMethod: normalizePaymentMethod(raw.payment_method ?? raw.paymentMethod),
    paymentStatus,
    items,
    discountTHB,
    discountLabel: cleanText(raw.discountLabel, 100) || undefined,
    shippingFeeTHB,
    ...(slipUrl ? {slipUrl} : {}),
    totalAmount,
    createdAt:
      typeof raw.created_at === 'string' && raw.created_at.trim()
        ? raw.created_at.trim()
        : typeof raw.createdAt === 'string' && raw.createdAt.trim()
          ? raw.createdAt.trim()
          : now.toISOString(),
    notes: cleanText(raw.notes, 300) || `รับคำสั่งซื้อจาก ${source}`,
    source,
  };
}

export async function readRequestBuffer(
  req: VercelRequest,
  maxBytes = MAX_REQUEST_BYTES,
): Promise<Buffer> {
  if (Buffer.isBuffer(req.body)) {
    if (req.body.length > maxBytes) {
      throw new Error('Payload too large');
    }
    return req.body;
  }
  if (typeof req.body === 'string') {
    const buf = Buffer.from(req.body, 'utf8');
    if (buf.length > maxBytes) {
      throw new Error('Payload too large');
    }
    return buf;
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      throw new Error('Payload too large');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

export async function parseRequestBody(
  req: VercelRequest,
  maxBytes = MAX_REQUEST_BYTES,
): Promise<unknown> {
  if (req.body !== undefined && !Buffer.isBuffer(req.body)) {
    if (typeof req.body === 'string') {
      return req.body.trim() ? JSON.parse(req.body) : {};
    }
    return req.body;
  }

  const rawBuf = await readRequestBuffer(req, maxBytes);
  const raw = rawBuf.toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

export function isPdfBuffer(buf: Buffer): boolean {
  if (buf.length < 5) return false;
  const head = buf.subarray(0, Math.min(buf.length, 1024)).toString('latin1');
  return head.includes('%PDF-');
}

export function decodeBase64Pdf(input: string): Buffer | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const cleaned = trimmed.replace(/^data:application\/pdf[^,]*;base64,/i, '').replace(/\s+/g, '');
  if (!cleaned) return null;
  const buf = Buffer.from(cleaned, 'base64');
  if (!buf.length) return null;
  return buf;
}

export interface ParsedMultipartPdf {
  pdfBuffer: Buffer;
  fileName: string;
  fields: Record<string, string>;
}

export function parseMultipartPdf(body: Buffer, contentType: string): ParsedMultipartPdf | null {
  const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!boundaryMatch) return null;
  const boundary = boundaryMatch[1] || boundaryMatch[2];
  if (!boundary) return null;

  const boundaryBuf = Buffer.from(`--${boundary}`, 'latin1');
  const fields: Record<string, string> = {};
  let pdfBuffer: Buffer | null = null;
  let fileName = 'order.pdf';

  let cursor = body.indexOf(boundaryBuf);
  while (cursor !== -1) {
    let partStart = cursor + boundaryBuf.length;
    if (body.subarray(partStart, partStart + 2).toString('latin1') === '--') {
      break;
    }
    if (body[partStart] === 0x0d && body[partStart + 1] === 0x0a) {
      partStart += 2;
    } else if (body[partStart] === 0x0a) {
      partStart += 1;
    }

    const nextBoundary = body.indexOf(boundaryBuf, partStart);
    if (nextBoundary === -1) break;

    let partEnd = nextBoundary;
    if (body[partEnd - 2] === 0x0d && body[partEnd - 1] === 0x0a) {
      partEnd -= 2;
    } else if (body[partEnd - 1] === 0x0a) {
      partEnd -= 1;
    }

    const part = body.subarray(partStart, partEnd);
    let headerEnd = part.indexOf('\r\n\r\n');
    let sepLen = 4;
    if (headerEnd === -1) {
      headerEnd = part.indexOf('\n\n');
      sepLen = 2;
    }

    if (headerEnd !== -1) {
      const headerText = part.subarray(0, headerEnd).toString('utf8');
      const content = part.subarray(headerEnd + sepLen);
      const nameMatch = headerText.match(/name="([^"]+)"/i);
      const fileMatch = headerText.match(/filename="([^"]*)"/i);
      const fieldName = nameMatch?.[1] || '';

      if (fileMatch) {
        const candidateName = path.basename(fileMatch[1] || 'order.pdf');
        if (
          headerText.toLowerCase().includes('application/pdf') ||
          candidateName.toLowerCase().endsWith('.pdf') ||
          isPdfBuffer(content)
        ) {
          pdfBuffer = content;
          fileName = candidateName || 'order.pdf';
        }
      } else if (fieldName) {
        fields[fieldName] = content.toString('utf8').trim();
      }
    }

    cursor = nextBoundary;
  }

  if (!pdfBuffer) return null;
  return {pdfBuffer, fileName, fields};
}

export function extractBase64PdfFromObject(obj: Record<string, unknown>): {
  base64: string;
  fileName?: string;
} | null {
  const candidates: unknown[] = [
    obj.pdfBase64,
    obj.pdfData,
    obj.fileBase64,
    obj.fileData,
    obj.documentBase64,
    obj.pdf,
    obj.dataUrl,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return {
        base64: candidate,
        fileName: typeof obj.fileName === 'string' ? obj.fileName : undefined,
      };
    }
  }

  const nestedCandidates = [obj.file, obj.document, obj.attachment];
  for (const nested of nestedCandidates) {
    if (nested && typeof nested === 'object') {
      const rec = nested as Record<string, unknown>;
      const dataStr = rec.base64 ?? rec.data ?? rec.content ?? rec.dataUrl;
      if (typeof dataStr === 'string' && dataStr.trim().length > 0) {
        return {
          base64: dataStr,
          fileName:
            typeof rec.name === 'string'
              ? rec.name
              : typeof rec.fileName === 'string'
                ? rec.fileName
                : undefined,
        };
      }
    }
  }

  return null;
}

export function sendJson(res: VercelResponse, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}
