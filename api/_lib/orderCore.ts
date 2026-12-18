import crypto from 'node:crypto';
import fs from 'node:fs';
import type {IncomingMessage, ServerResponse} from 'node:http';
import path from 'node:path';
import {createClient, type SupabaseClient} from '@supabase/supabase-js';

export type PaymentStatus = 'paid' | 'pending' | 'cancelled';
export type FulfillmentStatus = 'pending' | 'shipping' | 'delivered' | 'cancelled';

export interface OrderItem {
  sku: string;
  name: string;
  category: string;
  option?: string;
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
  fulfillmentStatus?: FulfillmentStatus;
  items: OrderItem[];
  discountTHB: number;
  discountLabel?: string;
  shippingFeeTHB: number;
  notes?: string;
  source?: string;
  slipUrl?: string;
  pdfUrl?: string;
  pdfFileName?: string;
  pdfDataUrl?: string;
  hasPdf?: boolean;
  totalAmount?: number;
  createdAt?: string;
  updatedAt?: string;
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
export const ADMIN_ORIGIN = 'https://admingpt-swart.vercel.app';
export const MAX_PDF_BYTES = 5 * 1024 * 1024;
export const MAX_REQUEST_BYTES = 8 * 1024 * 1024;

const ORDERS_STORE_SYMBOL = Symbol.for('gearpro.orders');
const DELETED_ORDERS_SYMBOL = Symbol.for('gearpro.deletedOrders');
const BRIDGE_AUTH_SYMBOL = Symbol.for('gearpro.bridgeAuth');
const SUPABASE_CLIENT_SYMBOL = Symbol.for('gearpro.supabaseClient');
const PDF_STORE_SYMBOL = Symbol.for('gearpro.orderPdfs');
const KV_ORDERS_KEY = 'gearpro:orders:v1';
const KV_DELETED_ORDERS_KEY = 'gearpro:deleted-orders:v1';
const SUPABASE_PDF_BUCKET = 'order-pdfs';

interface StoredPdfEntry {
  buffer: Buffer;
  fileName: string;
}

function getGlobalPdfMap(): Map<string, StoredPdfEntry> {
  const rec = globalThis as Record<symbol, Map<string, StoredPdfEntry> | undefined>;
  if (!rec[PDF_STORE_SYMBOL]) {
    rec[PDF_STORE_SYMBOL] = new Map<string, StoredPdfEntry>();
  }
  return rec[PDF_STORE_SYMBOL]!;
}

function resolvePdfDirPath(): string {
  if (process.env.VERCEL) {
    return path.resolve('/tmp', 'gearpro-pdfs');
  }
  return path.resolve(process.cwd(), 'storage', 'pdfs');
}

export function safePdfStorageKey(orderCode: string): string {
  const clean = orderCode.replace(/^#/, '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  return clean || 'order';
}

export function buildOrderPdfApiUrl(orderCode: string): string {
  return `/api/orders/pdf?order_code=${encodeURIComponent(orderCode.replace(/^#/, ''))}`;
}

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

function resolveDeletedOrdersFilePath(): string {
  if (process.env.VERCEL) {
    return path.resolve('/tmp', 'gearpro-deleted-orders.json');
  }
  return path.resolve(process.cwd(), 'storage', 'deleted-orders.json');
}

function getGlobalOrders(): AdminOrder[] | undefined {
  return (globalThis as Record<symbol, AdminOrder[] | undefined>)[ORDERS_STORE_SYMBOL];
}

function setGlobalOrders(orders: AdminOrder[]): void {
  (globalThis as Record<symbol, AdminOrder[] | undefined>)[ORDERS_STORE_SYMBOL] = orders;
}

function getGlobalDeletedOrderIds(): string[] | undefined {
  return (globalThis as Record<symbol, string[] | undefined>)[DELETED_ORDERS_SYMBOL];
}

function setGlobalDeletedOrderIds(ids: string[]): void {
  (globalThis as Record<symbol, string[] | undefined>)[DELETED_ORDERS_SYMBOL] = ids;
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

function getRequestHosts(req: IncomingMessage): string[] {
  const raw = [getHeader(req, 'x-forwarded-host'), getHeader(req, 'host')];
  const hosts: string[] = [];
  for (const item of raw) {
    if (!item) continue;
    for (const part of item.split(',')) {
      const trimmed = part.trim().toLowerCase();
      if (trimmed) hosts.push(trimmed);
    }
  }
  return hosts;
}

export function isAllowedOrigin(origin: string | undefined, hostHeader: string | undefined): boolean {
  if (!origin) return true;
  if (origin === STOREFRONT_ORIGIN || origin === ADMIN_ORIGIN) return true;
  if (process.env.APP_URL && origin === process.env.APP_URL) return true;
  if (origin === 'http://localhost:3000' || origin === 'http://127.0.0.1:3000') return true;
  try {
    const parsed = new URL(origin);
    if (hostHeader && parsed.host.toLowerCase() === hostHeader.toLowerCase()) return true;
  } catch {
    return false;
  }
  return false;
}

export function isSameHostOrigin(req: IncomingMessage): boolean {
  const origin = getHeader(req, 'origin');
  const hosts = getRequestHosts(req);
  if (!origin || hosts.length === 0) return false;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    return hosts.includes(originHost);
  } catch {
    return false;
  }
}

export function isSameOriginAdminBrowser(req: IncomingMessage): boolean {
  const secFetchSite = getHeader(req, 'sec-fetch-site').toLowerCase();
  if (secFetchSite === 'same-origin') return true;
  if (isSameHostOrigin(req)) return true;

  const referer = getHeader(req, 'referer');
  const hosts = getRequestHosts(req);
  if (referer && hosts.length > 0) {
    try {
      const refHost = new URL(referer).host.toLowerCase();
      return hosts.includes(refHost);
    } catch {
      return false;
    }
  }
  return false;
}

export function applyCorsHeaders(
  req: VercelRequest,
  res: VercelResponse,
  allowedMethods = 'GET, POST, PATCH, OPTIONS',
): string | undefined {
  const origin = getHeader(req, 'origin') || undefined;
  const host = getHeader(req, 'host') || undefined;

  if (origin && isAllowedOrigin(origin, host)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }

  res.setHeader('Access-Control-Allow-Methods', allowedMethods);
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, x-webhook-secret, x-connection-key, Authorization',
  );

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

export function sortOrdersNewestFirst(orders: AdminOrder[]): AdminOrder[] {
  return [...orders]
    .map((order, idx) => ({
      order,
      idx,
      ts: order.createdAt && !Number.isNaN(Date.parse(order.createdAt)) ? Date.parse(order.createdAt) : 0,
    }))
    .sort((a, b) => {
      if (b.ts !== a.ts) return b.ts - a.ts;
      return a.idx - b.idx;
    })
    .map((entry) => entry.order);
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
      const prev = map.get(order.id);
      map.set(order.id, {
        ...(prev || {}),
        ...order,
        hasPdf: Boolean(
          order.hasPdf || prev?.hasPdf || order.pdfUrl || prev?.pdfUrl || prev?.pdfDataUrl,
        ),
        pdfUrl: order.pdfUrl || prev?.pdfUrl,
        pdfFileName: order.pdfFileName || prev?.pdfFileName,
        pdfDataUrl: order.pdfDataUrl || prev?.pdfDataUrl,
      });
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
  return sortOrdersNewestFirst(merged);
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
      const option = extractItemOption(rec, {});
      const quantity = Math.round(toSafeNumber(rec.quantity ?? rec.qty ?? 1, 1, 999, 1));
      const unitPriceTHB = toSafeNumber(
        rec.unitPriceTHB ?? rec.unitPrice ?? rec.priceTHB ?? rec.price ?? 0,
        0,
        1_000_000,
        0,
      );
      normalizedItems.push({
        sku,
        name,
        category,
        ...(option ? {option} : {}),
        quantity,
        unitPriceTHB,
      });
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
  const fulfillmentStatus = normalizeFulfillmentStatus(
    row.fulfillment_status ?? row.fulfillmentStatus ?? row.order_status_text ?? row.orderStatusText,
    paymentStatus,
  );
  const orderStatusText =
    cleanText(row.order_status_text ?? row.orderStatusText, 100) ||
    getFulfillmentStatusLabel(fulfillmentStatus);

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
    orderStatusText,
    orderDate: cleanText(row.order_date ?? row.orderDate, 60, dates.orderDate),
    receiptDate: cleanText(row.receipt_date ?? row.receiptDate, 60, dates.receiptDate),
    customerName: cleanText(row.customer_name ?? row.customerName, 140, 'ลูกค้าหน้าร้าน'),
    customerPhone: cleanText(row.phone ?? row.customerPhone, 40, '-'),
    customerContact: cleanText(row.customer_contact ?? row.customerContact, 120, '-'),
    shippingAddress: cleanText(row.address ?? row.shippingAddress, 300, '-'),
    shippingMethod,
    paymentMethod,
    paymentStatus,
    fulfillmentStatus,
    items: normalizedItems,
    discountTHB,
    shippingFeeTHB,
    ...(slipUrl ? {slipUrl} : {}),
    totalAmount: explicitTotal,
    createdAt: dates.createdAt,
    ...(typeof row.updated_at === 'string' && row.updated_at.trim()
      ? {updatedAt: row.updated_at.trim()}
      : typeof row.updatedAt === 'string' && row.updatedAt.trim()
        ? {updatedAt: row.updatedAt.trim()}
        : {}),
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

function isSupabaseNetworkError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('fetch failed') ||
    lower.includes('enotfound') ||
    lower.includes('econnrefused') ||
    lower.includes('etimedout') ||
    lower.includes('network')
  );
}

export async function readOrders(): Promise<AdminOrder[]> {
  const localOrders = readLocalOrders();
  const supabase = getSupabaseAdminClient();

  if (supabase) {
    try {
      const {data, error} = await supabase
        .from('orders')
        .select('*')
        .order('created_at', {ascending: false});

      if (error) {
        if (!isSupabaseNetworkError(error.message)) {
          throw new Error(`Supabase readOrders error: ${error.message}`);
        }
        console.warn('[orders] Supabase unreachable, falling back to local store:', error.message);
      } else {
        const mapped = (Array.isArray(data) ? data : [])
          .map((row) => mapSupabaseRowToAdminOrder(row as Record<string, unknown>))
          .filter((o): o is AdminOrder => o !== null);
        const deletedSet = new Set((await readDeletedOrderIds()).map((id) => canonicalOrderKey(id)));
        const filteredMapped = mapped.filter((o) => !deletedSet.has(canonicalOrderKey(o.id)));
        const filteredLocal = localOrders.filter((o) => !deletedSet.has(canonicalOrderKey(o.id)));

        const storedPdfKeys = await listStoredPdfKeys();

        // Preserve extra local-only metadata (like trackingCode, receiptNumber, pdfDataUrl) when matching same order_code
        const localById = new Map(filteredLocal.map((o) => [o.id, o]));
        const enriched = filteredMapped.map((sbOrder) => {
          const localMatch = localById.get(sbOrder.id);
          const sbUpdatedMs =
            sbOrder.updatedAt && !Number.isNaN(Date.parse(sbOrder.updatedAt))
              ? Date.parse(sbOrder.updatedAt)
              : 0;
          const localUpdatedMs =
            localMatch?.updatedAt && !Number.isNaN(Date.parse(localMatch.updatedAt))
              ? Date.parse(localMatch.updatedAt)
              : 0;
          const preferLocalStatus = Boolean(localMatch && localUpdatedMs > sbUpdatedMs);
          const hasStoredPdf =
            storedPdfKeys.has(safePdfStorageKey(sbOrder.id)) ||
            Boolean(localMatch?.hasPdf || localMatch?.pdfUrl || localMatch?.pdfDataUrl);
          return {
            ...(localMatch || {}),
            ...sbOrder,
            trackingCode: sbOrder.trackingCode || localMatch?.trackingCode,
            fulfillmentStatus: preferLocalStatus
              ? localMatch?.fulfillmentStatus || sbOrder.fulfillmentStatus
              : sbOrder.fulfillmentStatus || localMatch?.fulfillmentStatus,
            orderStatusText: preferLocalStatus
              ? localMatch?.orderStatusText || sbOrder.orderStatusText
              : sbOrder.orderStatusText || localMatch?.orderStatusText,
            paymentStatus: preferLocalStatus ? localMatch!.paymentStatus : sbOrder.paymentStatus,
            updatedAt: preferLocalStatus
              ? localMatch?.updatedAt || sbOrder.updatedAt
              : sbOrder.updatedAt || localMatch?.updatedAt,
            customerContact:
              sbOrder.customerContact !== '-'
                ? sbOrder.customerContact
                : localMatch?.customerContact || '-',
            notes: localMatch?.notes || sbOrder.notes,
            ...(hasStoredPdf
              ? {
                  hasPdf: true,
                  pdfUrl: buildOrderPdfApiUrl(sbOrder.id),
                  pdfFileName: localMatch?.pdfFileName || `${sbOrder.id}.pdf`,
                  ...(localMatch?.pdfDataUrl ? {pdfDataUrl: localMatch.pdfDataUrl} : {}),
                }
              : {}),
          };
        });

        const merged = mergeOrderLists(enriched, filteredLocal);
        writeLocalOrders(merged);
        return merged;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!isSupabaseNetworkError(msg)) {
        throw err;
      }
      console.warn('[orders] Supabase network error in readOrders, using local store');
    }
  }

  const deletedSet = new Set((await readDeletedOrderIds()).map((id) => canonicalOrderKey(id)));
  const activeLocalOrders = localOrders.filter((o) => !deletedSet.has(canonicalOrderKey(o.id)));

  const storedPdfKeys = await listStoredPdfKeys();
  const hydrateLocalPdf = (orders: AdminOrder[]): AdminOrder[] =>
    sortOrdersNewestFirst(
      orders
        .filter((o) => !deletedSet.has(canonicalOrderKey(o.id)))
        .map((order) => {
          const hasStoredPdf =
            storedPdfKeys.has(safePdfStorageKey(order.id)) ||
            Boolean(order.hasPdf || order.pdfUrl || order.pdfDataUrl);
          if (!hasStoredPdf) return order;
          return {
            ...order,
            hasPdf: true,
            pdfUrl: order.pdfUrl || buildOrderPdfApiUrl(order.id),
            pdfFileName: order.pdfFileName || `${order.id}.pdf`,
          };
        }),
    );

  const kv = getKvConfig();
  if (!kv) return hydrateLocalPdf(activeLocalOrders);

  try {
    const res = await fetch(`${kv.url}/get/${encodeURIComponent(KV_ORDERS_KEY)}`, {
      headers: {Authorization: `Bearer ${kv.token}`},
    });
    if (!res.ok) return hydrateLocalPdf(activeLocalOrders);
    const data = (await res.json()) as {result?: unknown};
    if (typeof data.result === 'string' && data.result.trim()) {
      const parsed = JSON.parse(data.result);
      if (Array.isArray(parsed)) {
        const merged = hydrateLocalPdf(mergeOrderLists(parsed as AdminOrder[], activeLocalOrders));
        writeLocalOrders(merged);
        return merged;
      }
    }
  } catch {
    // Fallback to local/memory orders
  }
  return hydrateLocalPdf(activeLocalOrders);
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
    try {
      const rowPayload = toSupabaseOrderRow(order);
      const {data: existingRow, error: lookupError} = await supabase
        .from('orders')
        .select('order_code')
        .eq('order_code', order.id)
        .maybeSingle();

      if (lookupError) {
        if (!isSupabaseNetworkError(lookupError.message)) {
          throw new Error(`Supabase lookup error: ${lookupError.message}`);
        }
        console.warn('[orders] Supabase unreachable on save, writing local store');
      } else if (existingRow) {
        const {data: updatedRow, error: updateError} = await supabase
          .from('orders')
          .update(rowPayload)
          .eq('order_code', order.id)
          .select('*')
          .maybeSingle();

        if (updateError) {
          if (!isSupabaseNetworkError(updateError.message)) {
            throw new Error(`Supabase update error: ${updateError.message}`);
          }
        } else if (updatedRow) {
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
          if (!isSupabaseNetworkError(insertError.message)) {
            throw new Error(`Supabase insert error: ${insertError.message}`);
          }
        } else if (insertedRow) {
          const mapped = mapSupabaseRowToAdminOrder(insertedRow as Record<string, unknown>);
          if (mapped) persistedOrder = {...order, ...mapped};
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!isSupabaseNetworkError(msg)) {
        throw err;
      }
      console.warn('[orders] Supabase network error on saveOrderToHistory, writing local store');
    }
  }

  await unmarkDeletedOrderId(persistedOrder.id);
  const existingLocal = readLocalOrders();
  const deduped = existingLocal.filter((o) => o.id !== persistedOrder.id);
  const updatedLocal = sortOrdersNewestFirst([persistedOrder, ...deduped]);
  await writeOrders(updatedLocal);
  return updatedLocal;
}

export async function saveOrderPdf(
  orderCode: string,
  pdfBuffer: Buffer,
  fileName = 'order.pdf',
): Promise<{
  hasPdf: boolean;
  pdfUrl: string;
  pdfFileName: string;
  pdfDataUrl?: string;
}> {
  const safeKey = safePdfStorageKey(orderCode);
  const safeFileName = cleanText(fileName, 120, `${safeKey}.pdf`);

  getGlobalPdfMap().set(safeKey, {buffer: pdfBuffer, fileName: safeFileName});

  try {
    const dir = resolvePdfDirPath();
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, {recursive: true});
    }
    fs.writeFileSync(path.join(dir, `${safeKey}.pdf`), pdfBuffer);
  } catch {
    // In-memory store remains active if filesystem is read-only
  }

  const supabase = getSupabaseAdminClient();
  if (supabase) {
    try {
      const storagePath = `${safeKey}.pdf`;
      let {error} = await supabase.storage.from(SUPABASE_PDF_BUCKET).upload(storagePath, pdfBuffer, {
        contentType: 'application/pdf',
        upsert: true,
      });
      if (
        error &&
        (error.message.toLowerCase().includes('not found') ||
          error.message.toLowerCase().includes('does not exist'))
      ) {
        await supabase.storage.createBucket(SUPABASE_PDF_BUCKET, {public: false});
        const retry = await supabase.storage.from(SUPABASE_PDF_BUCKET).upload(storagePath, pdfBuffer, {
          contentType: 'application/pdf',
          upsert: true,
        });
        error = retry.error;
      }
    } catch {
      // Keep local/memory PDF fallback if storage upload fails
    }
  }

  const pdfUrl = buildOrderPdfApiUrl(orderCode);
  const pdfDataUrl =
    pdfBuffer.length <= 1_500_000
      ? `data:application/pdf;base64,${pdfBuffer.toString('base64')}`
      : undefined;

  return {
    hasPdf: true,
    pdfUrl,
    pdfFileName: safeFileName,
    ...(pdfDataUrl ? {pdfDataUrl} : {}),
  };
}

export async function readOrderPdf(
  orderCode: string,
): Promise<{buffer: Buffer; fileName: string} | null> {
  const safeKey = safePdfStorageKey(orderCode);
  const cached = getGlobalPdfMap().get(safeKey);
  if (cached && cached.buffer.length > 0) {
    return cached;
  }

  const supabase = getSupabaseAdminClient();
  if (supabase) {
    try {
      const {data, error} = await supabase.storage
        .from(SUPABASE_PDF_BUCKET)
        .download(`${safeKey}.pdf`);
      if (!error && data) {
        const arrayBuf = await data.arrayBuffer();
        const buf = Buffer.from(arrayBuf);
        if (buf.length > 0) {
          const entry = {buffer: buf, fileName: `${safeKey}.pdf`};
          getGlobalPdfMap().set(safeKey, entry);
          return entry;
        }
      }
    } catch {
      // Fall back to local disk
    }
  }

  try {
    const filePath = path.join(resolvePdfDirPath(), `${safeKey}.pdf`);
    if (fs.existsSync(filePath)) {
      const buf = fs.readFileSync(filePath);
      if (buf.length > 0) {
        const entry = {buffer: buf, fileName: `${safeKey}.pdf`};
        getGlobalPdfMap().set(safeKey, entry);
        return entry;
      }
    }
  } catch {
    // Ignore disk read failure
  }

  return null;
}

export async function listStoredPdfKeys(): Promise<Set<string>> {
  const keys = new Set<string>(getGlobalPdfMap().keys());

  try {
    const dir = resolvePdfDirPath();
    if (fs.existsSync(dir)) {
      for (const name of fs.readdirSync(dir)) {
        if (name.toLowerCase().endsWith('.pdf')) {
          keys.add(name.slice(0, -4));
        }
      }
    }
  } catch {
    // Ignore disk list error
  }

  const supabase = getSupabaseAdminClient();
  if (supabase) {
    try {
      const {data, error} = await supabase.storage.from(SUPABASE_PDF_BUCKET).list('', {limit: 500});
      if (!error && Array.isArray(data)) {
        for (const item of data) {
          if (item && typeof item.name === 'string' && item.name.toLowerCase().endsWith('.pdf')) {
            keys.add(item.name.slice(0, -4));
          }
        }
      }
    } catch {
      // Ignore storage list error
    }
  }

  return keys;
}

export function normalizeOrderLookupCode(rawCode: unknown): string {
  if (typeof rawCode !== 'string') return '';
  let text = rawCode.trim();
  if (text.includes('%')) {
    try {
      text = decodeURIComponent(text);
    } catch {
      // Keep original text if malformed percent encoding
    }
  }
  return cleanText(text, 60).replace(/^#+/, '').trim();
}

function canonicalOrderKey(rawCode: unknown): string {
  return normalizeOrderLookupCode(rawCode).toLowerCase();
}

function compactOrderKey(rawCode: unknown): string {
  return canonicalOrderKey(rawCode).replace(/[\s_-]+/g, '');
}

export function isOrderMatchingCode(order: AdminOrder, candidateCode: unknown): boolean {
  const target = canonicalOrderKey(candidateCode);
  if (!target) return false;
  const fields = [order.id, order.receiptNumber, order.trackingCode].filter(
    (v): v is string => typeof v === 'string' && v.trim().length > 0,
  );
  if (fields.some((f) => canonicalOrderKey(f) === target)) {
    return true;
  }
  const targetCompact = compactOrderKey(candidateCode);
  if (targetCompact.length >= 4) {
    return fields.some((f) => compactOrderKey(f) === targetCompact);
  }
  return false;
}

export async function getOrderByCode(orderCode: string): Promise<AdminOrder | null> {
  const normalizedCode = normalizeOrderLookupCode(orderCode);
  if (!normalizedCode) return null;

  const storedPdfKeys = await listStoredPdfKeys();
  const withPdfFields = (order: AdminOrder): AdminOrder => {
    const hasStoredPdf =
      storedPdfKeys.has(safePdfStorageKey(order.id)) ||
      Boolean(order.hasPdf || order.pdfUrl || order.pdfDataUrl);
    if (!hasStoredPdf) return order;
    return {
      ...order,
      hasPdf: true,
      pdfUrl: order.pdfUrl || buildOrderPdfApiUrl(order.id),
      pdfFileName: order.pdfFileName || `${order.id}.pdf`,
    };
  };

  const supabase = getSupabaseAdminClient();
  if (supabase) {
    try {
      const {data, error} = await supabase
        .from('orders')
        .select('*')
        .in('order_code', [normalizedCode, `#${normalizedCode}`])
        .limit(1)
        .maybeSingle();

      if (error) {
        if (!isSupabaseNetworkError(error.message)) {
          throw new Error(`Supabase receipt query error: ${error.message}`);
        }
      } else if (data) {
        const mapped = mapSupabaseRowToAdminOrder(data as Record<string, unknown>);
        if (mapped) {
          const localMatch = readLocalOrders().find((o) => isOrderMatchingCode(o, normalizedCode));
          return withPdfFields({
            ...(localMatch || {}),
            ...mapped,
          });
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!isSupabaseNetworkError(msg)) {
        throw err;
      }
    }
  }

  // Fallback: search across full merged order history (handles case differences, receiptNumber, trackingCode)
  const allOrders = await readOrders();
  const found = allOrders.find((o) => isOrderMatchingCode(o, normalizedCode));
  return found ? withPdfFields(found) : null;
}

export interface OrderStatusUpdateInput {
  paymentStatus?: PaymentStatus;
  fulfillmentStatus?: FulfillmentStatus;
  orderStatusText?: string;
  updatedAt?: string;
  fallbackOrder?: AdminOrder;
}

export interface StorefrontWebhookResult {
  configured: boolean;
  sent: boolean;
  targetUrl?: string;
  httpStatus?: number;
  error?: string;
}

export async function notifyStorefrontStatusWebhook(payload: {
  order_id: string;
  status: string;
  status_label: string;
  payment_status: PaymentStatus;
  fulfillment_status?: FulfillmentStatus;
  updated_at: string;
}): Promise<StorefrontWebhookResult> {
  const rawUrl = (
    process.env.STOREFRONT_STATUS_WEBHOOK_URL ||
    process.env.STOREFRONT_WEBHOOK_URL ||
    ''
  ).trim();
  if (!rawUrl) {
    return {configured: false, sent: false};
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {configured: true, sent: false, error: 'Invalid STOREFRONT_STATUS_WEBHOOK_URL'};
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {configured: true, sent: false, error: 'Unsupported webhook protocol'};
  }

  const secret =
    (process.env.WEBHOOK_SECRET ||
      process.env.ADMIN_WEBHOOK_SECRET ||
      process.env.ADMIN_CONNECTION_KEY ||
      '').trim();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(parsed.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(secret
          ? {
              'x-webhook-secret': secret,
              'x-connection-key': secret,
            }
          : {}),
      },
      body: JSON.stringify({
        order_id: payload.order_id,
        orderId: payload.order_id,
        order_code: payload.order_id,
        status: payload.status,
        status_label: payload.status_label,
        payment_status: payload.payment_status,
        fulfillment_status: payload.fulfillment_status ?? payload.status,
        updated_at: payload.updated_at,
        timestamp: payload.updated_at,
      }),
      signal: controller.signal,
    });
    return {
      configured: true,
      sent: res.ok,
      targetUrl: parsed.origin + parsed.pathname,
      httpStatus: res.status,
      ...(res.ok ? {} : {error: `HTTP ${res.status}`}),
    };
  } catch (err) {
    return {
      configured: true,
      sent: false,
      targetUrl: parsed.origin + parsed.pathname,
      error: err instanceof Error ? err.message : 'Webhook request failed',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function updateOrderStatusInStore(
  orderCode: string,
  updateInput: PaymentStatus | OrderStatusUpdateInput,
): Promise<AdminOrder | null> {
  const normalizedCode = normalizeOrderLookupCode(orderCode);
  if (!normalizedCode) return null;

  const patch: OrderStatusUpdateInput =
    typeof updateInput === 'string' ? {paymentStatus: updateInput} : updateInput;

  const localOrders = readLocalOrders();
  const index = localOrders.findIndex((o) => isOrderMatchingCode(o, normalizedCode));
  let existingOrder = index !== -1 ? localOrders[index] : undefined;

  if (!existingOrder) {
    const allOrders = await readOrders();
    existingOrder = allOrders.find((o) => isOrderMatchingCode(o, normalizedCode));
  }

  if (!existingOrder && patch.fallbackOrder && isOrderMatchingCode(patch.fallbackOrder, normalizedCode)) {
    const saved = await saveOrderToHistory(patch.fallbackOrder);
    existingOrder = saved.find((o) => isOrderMatchingCode(o, normalizedCode)) || patch.fallbackOrder;
  }

  const resolvedOrderCode = existingOrder?.id
    ? existingOrder.id.replace(/^#+/, '').trim()
    : normalizedCode;

  const nextFulfillmentStatus: FulfillmentStatus | undefined =
    patch.fulfillmentStatus ??
    (patch.paymentStatus === 'cancelled'
      ? 'cancelled'
      : patch.paymentStatus === 'pending'
        ? 'pending'
        : existingOrder?.fulfillmentStatus);

  const nextPaymentStatus: PaymentStatus =
    patch.paymentStatus ??
    (nextFulfillmentStatus === 'cancelled'
      ? 'cancelled'
      : nextFulfillmentStatus === 'delivered'
        ? 'paid'
        : existingOrder?.paymentStatus ?? 'pending');

  const nextStatusText =
    cleanText(patch.orderStatusText, 100) ||
    (nextFulfillmentStatus
      ? getFulfillmentStatusLabel(nextFulfillmentStatus)
      : nextPaymentStatus === 'paid'
        ? 'ชำระเงินแล้ว'
        : nextPaymentStatus === 'cancelled'
          ? 'ยกเลิก'
          : 'รอดำเนินการ');

  const updatedAt =
    typeof patch.updatedAt === 'string' && !Number.isNaN(Date.parse(patch.updatedAt))
      ? new Date(patch.updatedAt).toISOString()
      : new Date().toISOString();

  const supabase = getSupabaseAdminClient();
  let updatedFromSupabase: AdminOrder | null = null;

  if (supabase) {
    try {
      const candidateOrderCodes = Array.from(
        new Set([
          resolvedOrderCode,
          `#${resolvedOrderCode}`,
          normalizedCode,
          `#${normalizedCode}`,
        ]),
      );
      const extendedPayload: Record<string, unknown> = {
        payment_status: nextPaymentStatus,
        ...(nextFulfillmentStatus ? {fulfillment_status: nextFulfillmentStatus} : {}),
        order_status_text: nextStatusText,
        updated_at: updatedAt,
      };
      let {data, error} = await supabase
        .from('orders')
        .update(extendedPayload)
        .in('order_code', candidateOrderCodes)
        .select('*')
        .limit(1)
        .maybeSingle();

      // Fall back gracefully to standard payment_status column if optional columns aren't in schema
      if (
        error &&
        (error.message.includes('column') ||
          error.message.includes('schema cache') ||
          error.code === 'PGRST204' ||
          error.code === '42703')
      ) {
        const retry = await supabase
          .from('orders')
          .update({payment_status: nextPaymentStatus})
          .in('order_code', candidateOrderCodes)
          .select('*')
          .limit(1)
          .maybeSingle();
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        if (!isSupabaseNetworkError(error.message)) {
          throw new Error(`Supabase status update error: ${error.message}`);
        }
      } else if (data) {
        updatedFromSupabase = mapSupabaseRowToAdminOrder(data as Record<string, unknown>);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!isSupabaseNetworkError(msg)) {
        throw err;
      }
    }
  }

  const latestLocalOrders = readLocalOrders();
  const latestIndex = latestLocalOrders.findIndex((o) => isOrderMatchingCode(o, resolvedOrderCode));
  if (latestIndex !== -1) {
    latestLocalOrders[latestIndex] = {
      ...latestLocalOrders[latestIndex],
      ...(updatedFromSupabase || {}),
      paymentStatus: nextPaymentStatus,
      ...(nextFulfillmentStatus ? {fulfillmentStatus: nextFulfillmentStatus} : {}),
      orderStatusText: nextStatusText,
      updatedAt,
    };
    await writeOrders(latestLocalOrders);
    return latestLocalOrders[latestIndex];
  }

  const baseOrder = updatedFromSupabase || existingOrder;
  if (baseOrder) {
    const mergedUpdated: AdminOrder = {
      ...baseOrder,
      paymentStatus: nextPaymentStatus,
      ...(nextFulfillmentStatus ? {fulfillmentStatus: nextFulfillmentStatus} : {}),
      orderStatusText: nextStatusText,
      updatedAt,
    };
    await writeOrders([mergedUpdated, ...latestLocalOrders]);
    return mergedUpdated;
  }

  return null;
}

function readLocalDeletedOrderIds(): string[] {
  const cached = getGlobalDeletedOrderIds();
  if (cached) return cached;
  try {
    const filePath = resolveDeletedOrdersFilePath();
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (Array.isArray(parsed)) {
        const ids = parsed.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
        setGlobalDeletedOrderIds(ids);
        return ids;
      }
    }
  } catch {
    // Ignore read errors
  }
  const empty: string[] = [];
  setGlobalDeletedOrderIds(empty);
  return empty;
}

function writeLocalDeletedOrderIds(ids: string[]): void {
  const capped = ids.slice(0, 500);
  setGlobalDeletedOrderIds(capped);
  try {
    const filePath = resolveDeletedOrdersFilePath();
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, {recursive: true});
    }
    fs.writeFileSync(filePath, JSON.stringify(capped, null, 2), 'utf8');
  } catch {
    // Memory cache remains active
  }
}

export async function readDeletedOrderIds(): Promise<string[]> {
  const localIds = readLocalDeletedOrderIds();
  const kv = getKvConfig();
  if (!kv) return localIds;
  try {
    const res = await fetch(`${kv.url}/get/${encodeURIComponent(KV_DELETED_ORDERS_KEY)}`, {
      headers: {Authorization: `Bearer ${kv.token}`},
    });
    if (!res.ok) return localIds;
    const data = (await res.json()) as {result?: unknown};
    if (typeof data.result === 'string' && data.result.trim()) {
      const parsed = JSON.parse(data.result);
      if (Array.isArray(parsed)) {
        const merged = Array.from(
          new Set([...parsed.filter((v): v is string => typeof v === 'string'), ...localIds]),
        );
        writeLocalDeletedOrderIds(merged);
        return merged;
      }
    }
  } catch {
    // Fallback to local
  }
  return localIds;
}

async function writeDeletedOrderIds(ids: string[]): Promise<void> {
  const capped = Array.from(new Set(ids.filter((v) => v.trim().length > 0))).slice(0, 500);
  writeLocalDeletedOrderIds(capped);
  const kv = getKvConfig();
  if (!kv) return;
  try {
    await fetch(`${kv.url}/set/${encodeURIComponent(KV_DELETED_ORDERS_KEY)}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${kv.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(JSON.stringify(capped)),
    });
  } catch {
    // Local cache remains intact
  }
}

async function recordDeletedOrderId(orderCode: string): Promise<void> {
  const normalized = normalizeOrderLookupCode(orderCode);
  if (!normalized) return;
  const current = await readDeletedOrderIds();
  const key = canonicalOrderKey(normalized);
  const filtered = current.filter((v) => canonicalOrderKey(v) !== key);
  await writeDeletedOrderIds([normalized, ...filtered]);
}

async function unmarkDeletedOrderId(orderCode: string): Promise<void> {
  const normalized = normalizeOrderLookupCode(orderCode);
  if (!normalized) return;
  const current = await readDeletedOrderIds();
  const key = canonicalOrderKey(normalized);
  const filtered = current.filter((v) => canonicalOrderKey(v) !== key);
  if (filtered.length !== current.length) {
    await writeDeletedOrderIds(filtered);
  }
}

export async function deleteOrderFromStore(orderCode: string): Promise<{
  deletedId: string;
  removedFromStore: boolean;
}> {
  const normalizedCode = normalizeOrderLookupCode(orderCode);
  if (!normalizedCode) {
    throw new Error('กรุณาระบุรหัสคำสั่งซื้อที่ต้องการลบ');
  }

  const localOrders = readLocalOrders();
  const existingLocal = localOrders.find((o) => isOrderMatchingCode(o, normalizedCode));
  const existingViaLookup = !existingLocal ? await getOrderByCode(normalizedCode).catch(() => null) : null;
  const resolvedCode =
    existingLocal?.id?.replace(/^#+/, '').trim() ||
    existingViaLookup?.id?.replace(/^#+/, '').trim() ||
    normalizedCode;

  const candidateCodes = Array.from(
    new Set([resolvedCode, `#${resolvedCode}`, normalizedCode, `#${normalizedCode}`]),
  );

  let removedFromSupabase = false;
  const supabase = getSupabaseAdminClient();
  if (supabase) {
    try {
      const {data, error} = await supabase
        .from('orders')
        .delete()
        .in('order_code', candidateCodes)
        .select('order_code');
      if (error) {
        if (!isSupabaseNetworkError(error.message)) {
          throw new Error(`Supabase delete error: ${error.message}`);
        }
      } else if (Array.isArray(data) && data.length > 0) {
        removedFromSupabase = true;
      }

      if (!removedFromSupabase) {
        const {data: idData, error: idError} = await supabase
          .from('orders')
          .delete()
          .eq('id', resolvedCode)
          .select('order_code');
        if (!idError && Array.isArray(idData) && idData.length > 0) {
          removedFromSupabase = true;
        }
      }

      const pdfKeys = Array.from(
        new Set([safePdfStorageKey(resolvedCode), safePdfStorageKey(normalizedCode)]),
      ).map((k) => `${k}.pdf`);
      await supabase.storage.from(SUPABASE_PDF_BUCKET).remove(pdfKeys).catch(() => {});
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!isSupabaseNetworkError(msg)) {
        throw err;
      }
    }
  }

  for (const key of [safePdfStorageKey(resolvedCode), safePdfStorageKey(normalizedCode)]) {
    getGlobalPdfMap().delete(key);
    try {
      const pdfFile = path.join(resolvePdfDirPath(), `${key}.pdf`);
      if (fs.existsSync(pdfFile)) {
        fs.unlinkSync(pdfFile);
      }
    } catch {
      // Ignore file delete error
    }
  }

  const remaining = localOrders.filter(
    (o) => !isOrderMatchingCode(o, resolvedCode) && !isOrderMatchingCode(o, normalizedCode),
  );
  const removedFromLocal = remaining.length !== localOrders.length;
  if (removedFromLocal) {
    await writeOrders(remaining);
  }

  await recordDeletedOrderId(resolvedCode);
  return {
    deletedId: resolvedCode,
    removedFromStore: removedFromSupabase || removedFromLocal,
  };
}

export const deleteOrderByIdOrCode = deleteOrderFromStore;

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

export function normalizeFulfillmentStatus(
  val: unknown,
  fallbackPayment: PaymentStatus = 'pending',
): FulfillmentStatus {
  const s = typeof val === 'string' ? val.trim().toLowerCase() : '';
  if (
    s.includes('ยกเลิก') ||
    s === 'cancelled' ||
    s === 'canceled' ||
    s === 'rejected'
  ) {
    return 'cancelled';
  }
  if (
    s.includes('จัดส่งสำเร็จ') ||
    s.includes('ส่งสำเร็จ') ||
    s.includes('รับสินค้าแล้ว') ||
    s === 'delivered' ||
    s === 'completed'
  ) {
    return 'delivered';
  }
  if (
    s.includes('กำลังจัดส่ง') ||
    s.includes('กำลังส่ง') ||
    s.includes('จัดส่งแล้ว') ||
    s === 'shipping' ||
    s === 'shipped' ||
    s === 'in_transit' ||
    s === 'dispatched'
  ) {
    return 'shipping';
  }
  if (s.includes('รอดำเนินการ') || s.includes('รอตรวจสอบ') || s === 'pending') {
    return 'pending';
  }
  if (fallbackPayment === 'cancelled') return 'cancelled';
  return 'pending';
}

export function getFulfillmentStatusLabel(status: FulfillmentStatus): string {
  switch (status) {
    case 'shipping':
      return 'กำลังจัดส่ง';
    case 'delivered':
      return 'จัดส่งสำเร็จ';
    case 'cancelled':
      return 'ยกเลิก';
    case 'pending':
    default:
      return 'รอดำเนินการ';
  }
}

function extractItemOption(
  item: Record<string, unknown>,
  productObj: Record<string, unknown>,
): string | undefined {
  const candidate =
    item.option ??
    item.variant ??
    item.selectedOption ??
    item.selectedVariant ??
    item.variantName ??
    item.color ??
    item.size ??
    item.model ??
    item.options ??
    productObj.option ??
    productObj.variant ??
    productObj.selectedOption;

  if (typeof candidate === 'string') {
    const cleaned = cleanText(candidate, 120);
    return cleaned || undefined;
  }
  if (Array.isArray(candidate)) {
    const joined = candidate
      .map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
      .filter(Boolean)
      .join(' · ');
    const cleaned = cleanText(joined, 120);
    return cleaned || undefined;
  }
  if (candidate && typeof candidate === 'object') {
    const parts = Object.entries(candidate as Record<string, unknown>)
      .map(([k, v]) => {
        const val = typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
        return val ? `${k}: ${val}` : '';
      })
      .filter(Boolean)
      .join(' · ');
    const cleaned = cleanText(parts, 120);
    return cleaned || undefined;
  }
  return undefined;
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
  if (lower === 'shipping' || lower === 'delivery') {
    return 'จัดส่งพัสดุ (Flash / Kerry · ตัดรอบ 15:00 น.)';
  }
  return s;
}

function normalizePaymentMethod(val: unknown): string {
  const s = cleanText(val, 100);
  if (!s) return 'PromptPay QR Code';
  const lower = s.toLowerCase();
  if (lower === 'promptpay' || lower.includes('promptpay') || lower.includes('พร้อมเพย์')) {
    return 'PromptPay QR Code';
  }
  if (
    lower === 'bank' ||
    lower === 'transfer' ||
    lower.includes('กสิกร') ||
    lower.includes('kbank')
  ) {
    return 'โอนผ่านธนาคารกสิกรไทย';
  }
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
      customerObj.customerName ??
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
    customerObj.shippingAddress ??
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

function unwrapIncomingOrderPayload(body: unknown): Record<string, unknown> | null {
  if (!body || typeof body !== 'object') return null;
  const outer = body as Record<string, unknown>;
  const nested =
    outer.order && typeof outer.order === 'object'
      ? (outer.order as Record<string, unknown>)
      : outer.data && typeof outer.data === 'object'
        ? (outer.data as Record<string, unknown>)
        : outer.payload && typeof outer.payload === 'object'
          ? (outer.payload as Record<string, unknown>)
          : null;

  if (!nested) return outer;

  return {
    ...outer,
    ...nested,
    ...(typeof outer.source === 'string' && !nested.source ? {source: outer.source} : {}),
  };
}

export function normalizeIncomingOrder(body: unknown, originHeader?: string): AdminOrder | null {
  const raw = unwrapIncomingOrderPayload(body);
  if (!raw) return null;
  const customerObj =
    raw.customer && typeof raw.customer === 'object'
      ? (raw.customer as Record<string, unknown>)
      : {};
  const shippingObj =
    raw.shipping && typeof raw.shipping === 'object'
      ? (raw.shipping as Record<string, unknown>)
      : {};
  const summaryObj =
    raw.summary && typeof raw.summary === 'object'
      ? (raw.summary as Record<string, unknown>)
      : {};
  const paymentObj =
    raw.payment && typeof raw.payment === 'object'
      ? (raw.payment as Record<string, unknown>)
      : {};

  let customerName = formatFullName(raw, customerObj, shippingObj);
  if (!customerName) return null;

  let itemsSource: unknown =
    raw.items ??
    raw.cart ??
    raw.cartItems ??
    raw.orderItems ??
    raw.order_items ??
    raw.products ??
    raw.lineItems ??
    raw.line_items ??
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
      item.name ??
        item.productName ??
        item.product_name ??
        item.title ??
        item.itemName ??
        productObj.name ??
        productObj.title,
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
      item.category ??
        item.categoryLabelTh ??
        item.categoryLabelEn ??
        item.type ??
        productObj.categoryLabelTh ??
        productObj.category ??
        productObj.categoryLabelEn,
      80,
      'อุปกรณ์เสริมคอมพิวเตอร์',
    );
    const option = extractItemOption(item, productObj);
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
    const rawLineTotal = toSafeNumber(
      item.totalPrice ?? item.total_price ?? item.subtotal,
      0,
      10_000_000,
      0,
    );
    const unitPriceTHB =
      rawUnitPrice !== undefined
        ? toSafeNumber(rawUnitPrice, 0, 1_000_000, 0)
        : quantity > 0
          ? Math.round(rawLineTotal / quantity)
          : 0;

    items.push({
      sku,
      name,
      category,
      ...(option ? {option} : {}),
      quantity,
      unitPriceTHB,
    });
  }

  if (items.length === 0) return null;

  const now = new Date();
  const seq = Math.floor(1000 + Math.random() * 9000);
  const id = cleanText(
    raw.order_code ?? raw.orderCode ?? raw.orderId ?? raw.id ?? raw.orderNumber,
    40,
    `GP-${seq}`,
  ).replace(/^#/, '');
  const trackingCode = cleanText(
    raw.tracking_code ??
      raw.trackingCode ??
      raw.trackingNumber ??
      raw.trackingId ??
      shippingObj.trackingCode,
    40,
  );
  const receiptNumber = cleanText(
    raw.receipt_number ?? raw.receiptNumber,
    40,
    `RCP-${id.replace(/\D/g, '').length >= 4 ? `2026-${id.replace(/\D/g, '').slice(-4)}` : id}`,
  );

  const rawDateCandidate =
    paymentObj.paidAt ??
    raw.paidAt ??
    raw.paymentAt ??
    raw.paymentDateTime ??
    raw.orderDate ??
    raw.order_date ??
    raw.created_at ??
    raw.createdAt;

  const isIsoDateInput =
    typeof rawDateCandidate === 'string' &&
    /^\d{4}-\d{2}-\d{2}(?:[T\s].*)?$/.test(rawDateCandidate.trim()) &&
    !Number.isNaN(Date.parse(rawDateCandidate.trim()));

  const parsedIsoDates = formatIsoDatesForOrder(isIsoDateInput ? rawDateCandidate : undefined);

  const formattedOrderDate = isIsoDateInput
    ? parsedIsoDates.orderDate
    : cleanText(rawDateCandidate, 60, parsedIsoDates.orderDate);

  const formattedReceiptDate = cleanText(
    raw.receiptDate ?? raw.receipt_date,
    60,
    parsedIsoDates.receiptDate,
  );

  let customerPhone = cleanText(
    raw.customerPhone ??
      raw.customer_phone ??
      raw.phone ??
      raw.tel ??
      raw.mobile ??
      raw.phoneNumber ??
      customerObj.phone ??
      customerObj.phoneNumber ??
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
      customerObj.contact ??
      shippingObj.email,
    120,
    '-',
  );
  const shippingMethod = normalizeShippingMethod(
    raw.shipping_method ??
      raw.shippingMethod ??
      raw.deliveryMethod ??
      shippingObj.method ??
      summaryObj.shippingMethod,
  );
  const shippingAddress = formatAddress(raw, customerObj, shippingObj, shippingMethod);

  const subtotal = items.reduce((s, i) => s + i.quantity * i.unitPriceTHB, 0);
  const bundleDiscountVal = toSafeNumber(
    raw.bundleDiscount ?? summaryObj.bundleDiscount,
    0,
    subtotal,
    0,
  );
  const discountTHB = toSafeNumber(
    raw.discountTHB ??
      raw.discount_thb ??
      raw.discount ??
      summaryObj.discountTHB ??
      summaryObj.discount ??
      bundleDiscountVal,
    0,
    subtotal,
    0,
  );
  const defaultShipping =
    shippingMethod.includes('หน้าร้าน') || subtotal - discountTHB >= 2500 ? 0 : 50;

  const explicitTotalRaw =
    raw.total_amount ??
    raw.totalAmount ??
    raw.total ??
    summaryObj.total ??
    summaryObj.grandTotal ??
    summaryObj.netTotal ??
    summaryObj.totalAmount ??
    summaryObj.amount;
  const hasExplicitTotal =
    explicitTotalRaw !== undefined && explicitTotalRaw !== null && explicitTotalRaw !== '';
  const parsedExplicitTotal = hasExplicitTotal
    ? toSafeNumber(explicitTotalRaw, 0, 10_000_000, subtotal)
    : undefined;

  const hasExplicitShippingFee =
    raw.shippingFeeTHB !== undefined ||
    raw.shipping_fee_thb !== undefined ||
    raw.shippingFee !== undefined ||
    summaryObj.shippingFeeTHB !== undefined ||
    summaryObj.shippingFee !== undefined ||
    summaryObj.shipping !== undefined;

  const shippingFeeTHB = hasExplicitShippingFee
    ? toSafeNumber(
        raw.shippingFeeTHB ??
          raw.shipping_fee_thb ??
          raw.shippingFee ??
          summaryObj.shippingFeeTHB ??
          summaryObj.shippingFee ??
          summaryObj.shipping,
        0,
        10000,
        defaultShipping,
      )
    : parsedExplicitTotal !== undefined && parsedExplicitTotal >= subtotal - discountTHB
      ? Math.max(0, parsedExplicitTotal - (subtotal - discountTHB))
      : defaultShipping;

  const rawPaymentStatusSource =
    raw.payment_status ??
    raw.paymentStatus ??
    paymentObj.status ??
    paymentObj.paymentStatus ??
    raw.orderStatus ??
    raw.status ??
    raw.statusText;
  const paymentStatus =
    rawPaymentStatusSource !== undefined &&
    rawPaymentStatusSource !== null &&
    String(rawPaymentStatusSource).trim() !== ''
      ? normalizePaymentStatus(rawPaymentStatusSource)
      : raw.transferConfirmed === true
        ? 'paid'
        : 'pending';

  const fulfillmentStatus = normalizeFulfillmentStatus(
    raw.fulfillmentStatus ??
      raw.fulfillment_status ??
      raw.orderStatus ??
      raw.status ??
      raw.statusText,
    paymentStatus,
  );

  const orderStatusText =
    cleanText(
      raw.orderStatusText ??
        raw.order_status_text ??
        raw.statusText ??
        raw.statusLabel ??
        (raw.transferConfirmed === true ? 'จ่ายเงินแล้ว · กำลังตรวจสอบและแพ็กพัสดุ' : ''),
      100,
    ) || getFulfillmentStatusLabel(fulfillmentStatus);

  const slipUrl = sanitizeSlipUrl(
    raw.slip_url ??
      raw.slipUrl ??
      raw.paymentSlipDataUrl ??
      raw.slipImage ??
      raw.paymentSlip ??
      raw.slip ??
      paymentObj.slipUrl ??
      paymentObj.slip_url ??
      paymentObj.slip ??
      paymentObj.slipImage,
  );

  const rawSourceStore = raw.sourceStore ?? raw.source_store ?? raw.source;
  const source = cleanText(
    rawSourceStore,
    100,
    originHeader?.includes('gg-six-sepia.vercel.app')
      ? 'gg-six-sepia.vercel.app'
      : 'gg-six-sepia.vercel.app',
  );

  const rawPaymentMethodInput =
    typeof raw.payment === 'string'
      ? raw.payment
      : (raw.payment_method ??
          raw.paymentMethod ??
          paymentObj.method ??
          paymentObj.paymentMethod ??
          paymentObj.type ??
          paymentObj.channel);

  const totalAmount =
    parsedExplicitTotal !== undefined
      ? parsedExplicitTotal
      : Math.max(0, subtotal - discountTHB + shippingFeeTHB);

  const freeGift = cleanText(raw.freeGiftName, 120);
  const rawNoteText = cleanText(
    customerObj.note ?? customerObj.notes ?? customerObj.remark ?? raw.notes ?? raw.note,
    300,
  );
  const baseNotes = rawNoteText || `รับคำสั่งซื้อจาก ${source}`;
  const combinedNotes =
    freeGift && !baseNotes.includes(freeGift) ? `${baseNotes} · ของแถม: ${freeGift}` : baseNotes;

  const discountLabel =
    cleanText(raw.discountLabel ?? summaryObj.discountLabel, 100) ||
    (bundleDiscountVal > 0 ? 'ส่วนลดชุด Bundle 15%' : undefined);

  const rawCreatedCandidate =
    raw.created_at ?? raw.createdAt ?? (isIsoDateInput ? rawDateCandidate : undefined);
  const createdAt =
    typeof rawCreatedCandidate === 'string' &&
    rawCreatedCandidate.trim() &&
    !Number.isNaN(Date.parse(rawCreatedCandidate))
      ? new Date(rawCreatedCandidate.trim()).toISOString()
      : now.toISOString();

  return {
    id,
    receiptNumber,
    ...(trackingCode ? {trackingCode} : {}),
    orderStatusText,
    orderDate: formattedOrderDate,
    receiptDate: formattedReceiptDate,
    customerName,
    customerPhone,
    customerContact,
    shippingAddress,
    shippingMethod,
    paymentMethod: normalizePaymentMethod(rawPaymentMethodInput),
    paymentStatus,
    fulfillmentStatus,
    items,
    discountTHB,
    ...(discountLabel ? {discountLabel} : {}),
    shippingFeeTHB,
    ...(slipUrl ? {slipUrl} : {}),
    totalAmount,
    createdAt,
    notes: combinedNotes.slice(0, 300),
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
  const pickPdfFileName = (rec: Record<string, unknown>): string | undefined => {
    const candidate =
      rec.receiptPdfFileName ??
      rec.receipt_pdf_file_name ??
      rec.fileName ??
      rec.filename ??
      rec.pdfFileName;
    return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : undefined;
  };

  const candidates: unknown[] = [
    obj.pdfBase64,
    obj.receiptPdfBase64,
    obj.receipt_pdf_base64,
    obj.pdf_base64,
    obj.pdfData,
    obj.receiptPdfData,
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
        fileName: pickPdfFileName(obj),
      };
    }
  }

  const nestedCandidates = [obj.file, obj.document, obj.attachment, obj.order, obj.data, obj.payload];
  for (const nested of nestedCandidates) {
    if (nested && typeof nested === 'object') {
      const rec = nested as Record<string, unknown>;
      const dataStr =
        rec.base64 ??
        rec.data ??
        rec.content ??
        rec.dataUrl ??
        rec.pdfBase64 ??
        rec.receiptPdfBase64 ??
        rec.pdf;
      if (typeof dataStr === 'string' && dataStr.trim().length > 0) {
        return {
          base64: dataStr,
          fileName:
            typeof rec.name === 'string'
              ? rec.name
              : pickPdfFileName(rec) || pickPdfFileName(obj),
        };
      }
    }
  }

  return null;
}

export function extractPdfUrlFromObject(obj: Record<string, unknown>): {
  url: string;
  fileName?: string;
} | null {
  const candidates: unknown[] = [
    obj.pdfUrl,
    obj.pdf_url,
    obj.receiptPdfUrl,
    obj.receipt_pdf_url,
    obj.documentUrl,
    obj.document_url,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && /^https:\/\//i.test(candidate.trim())) {
      return {
        url: candidate.trim(),
        fileName:
          typeof obj.receiptPdfFileName === 'string'
            ? obj.receiptPdfFileName
            : typeof obj.fileName === 'string'
              ? obj.fileName
              : undefined,
      };
    }
  }

  for (const nested of [obj.order, obj.data, obj.payload]) {
    if (nested && typeof nested === 'object') {
      const found = extractPdfUrlFromObject(nested as Record<string, unknown>);
      if (found) return found;
    }
  }
  return null;
}

export async function fetchAllowlistedPdfUrl(urlStr: string): Promise<Buffer | null> {
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;

  const host = parsed.hostname.toLowerCase();
  const isAllowedHost =
    host === 'gg-six-sepia.vercel.app' ||
    host.endsWith('.supabase.co');
  if (!isAllowedHost) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(parsed.toString(), {
      method: 'GET',
      redirect: 'error',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const arr = await res.arrayBuffer();
    const buf = Buffer.from(arr);
    if (buf.length === 0 || buf.length > MAX_PDF_BYTES || !isPdfBuffer(buf)) {
      return null;
    }
    return buf;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function sendJson(res: VercelResponse, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}
