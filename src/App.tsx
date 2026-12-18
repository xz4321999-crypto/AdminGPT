import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  FileText,
  FileUp,
  KeyRound,
  MapPin,
  PackageCheck,
  Phone,
  Plus,
  RefreshCw,
  Search,
  ShoppingBag,
  Truck,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {CreateOrderModal} from './components/CreateOrderModal';
import {ReceiptModal} from './components/ReceiptModal';
import {INITIAL_ADMIN_ORDERS, STORE_IDENTITY} from './data/orders';
import type {AdminOrder, FulfillmentStatus, PaymentStatus} from './types/orders';

const LEGACY_ORDER_HISTORY_STORAGE_KEY = 'gearpro_admin_order_history_v1';
const ORDER_HISTORY_STORAGE_KEY = 'gearpro_admin_order_history_v2';
const DELETED_ORDER_IDS_STORAGE_KEY = 'gearpro_admin_deleted_order_ids_v1';

function normalizeCodeKey(id: string): string {
  return id.replace(/^#+/, '').trim().toLowerCase();
}

function loadDeletedOrderIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(DELETED_ORDER_IDS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

function saveDeletedOrderIds(ids: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    const unique = Array.from(new Set(ids)).slice(0, 500);
    window.localStorage.setItem(DELETED_ORDER_IDS_STORAGE_KEY, JSON.stringify(unique));
  } catch {
    // Ignore storage quota errors
  }
}

function loadSavedOrderHistory(): AdminOrder[] {
  if (typeof window === 'undefined') return INITIAL_ADMIN_ORDERS;
  try {
    window.localStorage.removeItem(LEGACY_ORDER_HISTORY_STORAGE_KEY);
    const raw = window.localStorage.getItem(ORDER_HISTORY_STORAGE_KEY);
    if (!raw) return INITIAL_ADMIN_ORDERS;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const deletedSet = new Set(loadDeletedOrderIds().map(normalizeCodeKey));
      return (parsed as AdminOrder[]).filter(
        (o) => o && typeof o.id === 'string' && !deletedSet.has(normalizeCodeKey(o.id)),
      );
    }
  } catch {
    // Ignore storage read errors
  }
  return INITIAL_ADMIN_ORDERS;
}

function saveOrderHistory(list: AdminOrder[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ORDER_HISTORY_STORAGE_KEY, JSON.stringify(list));
  } catch {
    try {
      const compact = list.map(({pdfDataUrl: _drop, ...rest}) => rest);
      window.localStorage.setItem(ORDER_HISTORY_STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // Ignore storage quota errors
    }
  }
}

function sortOrdersNewestFirst(list: AdminOrder[]): AdminOrder[] {
  return [...list]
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

function mergeOrderHistory(incoming: AdminOrder[], existing: AdminOrder[]): AdminOrder[] {
  const byId = new Map<string, AdminOrder>();
  for (const order of existing) {
    if (order && typeof order.id === 'string') {
      byId.set(order.id, order);
    }
  }
  for (const order of incoming) {
    if (order && typeof order.id === 'string') {
      const prev = byId.get(order.id);
      const prevUpdatedMs =
        prev?.updatedAt && !Number.isNaN(Date.parse(prev.updatedAt)) ? Date.parse(prev.updatedAt) : 0;
      const incomingUpdatedMs =
        order.updatedAt && !Number.isNaN(Date.parse(order.updatedAt))
          ? Date.parse(order.updatedAt)
          : 0;
      const keepPrevStatus = Boolean(prev && prevUpdatedMs > incomingUpdatedMs);

      byId.set(order.id, {
        ...order,
        paymentStatus: keepPrevStatus ? prev!.paymentStatus : order.paymentStatus,
        fulfillmentStatus: keepPrevStatus
          ? prev!.fulfillmentStatus
          : order.fulfillmentStatus || prev?.fulfillmentStatus,
        orderStatusText: keepPrevStatus
          ? prev!.orderStatusText
          : order.orderStatusText || prev?.orderStatusText,
        updatedAt: keepPrevStatus ? prev!.updatedAt : order.updatedAt || prev?.updatedAt,
        notes: order.notes || prev?.notes,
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
  const result: AdminOrder[] = [];
  for (const order of [...incoming, ...existing]) {
    if (!order || typeof order.id !== 'string' || seen.has(order.id)) continue;
    seen.add(order.id);
    const merged = byId.get(order.id);
    if (merged) result.push(merged);
  }
  return sortOrdersNewestFirst(result);
}

function isSafeSlipUrl(url?: string): boolean {
  if (!url) return false;
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(url)) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

interface BridgeStatus {
  configured: boolean;
  source: 'env' | 'claimed' | 'unconfigured';
}

type OrderStatusFilter = 'all' | FulfillmentStatus | 'paid';

function getEffectiveFulfillmentStatus(order: AdminOrder): FulfillmentStatus {
  if (order.fulfillmentStatus) return order.fulfillmentStatus;
  if (order.paymentStatus === 'cancelled') return 'cancelled';
  const text = (order.orderStatusText || '').toLowerCase();
  if (text.includes('จัดส่งสำเร็จ') || text.includes('delivered') || text.includes('completed')) {
    return 'delivered';
  }
  if (text.includes('กำลังจัดส่ง') || text.includes('shipping') || text.includes('shipped')) {
    return 'shipping';
  }
  return 'pending';
}

function getFulfillmentLabel(status: FulfillmentStatus): string {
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

export default function App() {
  const [orders, setOrders] = useState<AdminOrder[]>(() => loadSavedOrderHistory());
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<OrderStatusFilter>('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'web'>('all');
  const [selectedOrderForReceipt, setSelectedOrderForReceipt] = useState<AdminOrder | null>(null);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isImportingPdf, setIsImportingPdf] = useState(false);
  const [isDraggingPdf, setIsDraggingPdf] = useState(false);
  const [expandedNotesOrderIds, setExpandedNotesOrderIds] = useState<Record<string, boolean>>({});
  const [updatingOrderIds, setUpdatingOrderIds] = useState<Record<string, boolean>>({});
  const [pendingDeleteOrder, setPendingDeleteOrder] = useState<AdminOrder | null>(null);
  const [deletingOrderId, setDeletingOrderId] = useState<string | null>(null);
  const [toastAlert, setToastAlert] = useState<{
    id: number;
    tone: 'success' | 'error';
    title: string;
    message: string;
  } | null>(null);
  const [incomingBanner, setIncomingBanner] = useState<{
    message: string;
    tone: 'info' | 'error';
  } | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const knownOrderIdsRef = useRef<Set<string>>(new Set(loadSavedOrderHistory().map((o) => o.id)));
  const deletedOrderIdsRef = useRef<Set<string>>(new Set(loadDeletedOrderIds().map(normalizeCodeKey)));
  const hasCompletedInitialFetchRef = useRef(false);
  const [bridgeStatus, setBridgeStatus] = useState<BridgeStatus>({
    configured: true,
    source: 'claimed',
  });
  const [inlineSetupKey, setInlineSetupKey] = useState('');
  const [isSavingInlineKey, setIsSavingInlineKey] = useState(false);
  const [inlineSetupError, setInlineSetupError] = useState<string | null>(null);

  const blobToBase64 = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const commaIdx = result.indexOf(',');
        resolve(commaIdx !== -1 ? result.slice(commaIdx + 1) : result);
      };
      reader.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์ PDF ได้'));
      reader.readAsDataURL(blob);
    });

  const arrayBufferToBase64 = (buffer: ArrayBuffer): string => {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  };

  const fetchBridgeStatus = useCallback(async () => {
    try {
      const [statusRes, setupRes] = await Promise.all([
        fetch('/api/bridge/status'),
        fetch('/api/bridge/setup'),
      ]);

      if (setupRes.ok) {
        const setupData = (await setupRes.json()) as Partial<BridgeStatus>;
        if (typeof setupData.configured === 'boolean') {
          setBridgeStatus({
            configured: setupData.configured,
            source: setupData.source || 'env',
          });
          return;
        }
      }

      if (statusRes.ok) {
        const statusData = (await statusRes.json()) as {ok?: boolean; status?: string};
        if (statusData.ok === true && statusData.status === 'ready') {
          setBridgeStatus({configured: true, source: 'env'});
        }
      }
    } catch {
      // Ignore network errors
    }
  }, []);

  const fetchOrdersFromServer = useCallback(async (showSpinner = false) => {
    if (showSpinner) setIsSyncing(true);
    try {
      const res = await fetch('/api/orders', {cache: 'no-store'});
      if (!res.ok) {
        if (showSpinner) {
          setIncomingBanner({
            message: 'ไม่สามารถดึงรายการคำสั่งซื้อจาก /api/orders ได้ในขณะนี้',
            tone: 'error',
          });
        }
        return;
      }
      const data = await res.json();
      if (Array.isArray(data.deletedOrderIds)) {
        const nextDeleted = new Set(deletedOrderIdsRef.current);
        for (const id of data.deletedOrderIds as string[]) {
          if (typeof id === 'string' && id.trim()) {
            nextDeleted.add(normalizeCodeKey(id));
          }
        }
        // Any active order currently returned by server supersedes old tombstones if re-created
        if (Array.isArray(data.orders)) {
          for (const o of data.orders as AdminOrder[]) {
            if (o?.id) nextDeleted.delete(normalizeCodeKey(o.id));
          }
        }
        deletedOrderIdsRef.current = nextDeleted;
        saveDeletedOrderIds(Array.from(nextDeleted));
      }

      if (Array.isArray(data.orders)) {
        const incoming = (data.orders as AdminOrder[]).filter(
          (o) => o?.id && !deletedOrderIdsRef.current.has(normalizeCodeKey(o.id)),
        );
        if (hasCompletedInitialFetchRef.current) {
          const newlyArrived = incoming.filter((o) => o?.id && !knownOrderIdsRef.current.has(o.id));
          if (newlyArrived.length > 0) {
            const latest = newlyArrived[0];
            setIncomingBanner({
              message:
                newlyArrived.length === 1
                  ? `มีคำสั่งซื้อใหม่เข้ามา: #${latest.id} · ${latest.customerName} (฿${(
                      latest.totalAmount ??
                      latest.items.reduce((s, i) => s + i.quantity * i.unitPriceTHB, 0)
                    ).toLocaleString()})`
                  : `มีคำสั่งซื้อใหม่เข้ามา ${newlyArrived.length} รายการ (ล่าสุด #${latest.id})`,
              tone: 'info',
            });
          }
        }
        for (const o of incoming) {
          if (o?.id) knownOrderIdsRef.current.add(o.id);
        }
        hasCompletedInitialFetchRef.current = true;
        setOrders((prev) =>
          mergeOrderHistory(
            incoming,
            prev.filter((o) => o?.id && !deletedOrderIdsRef.current.has(normalizeCodeKey(o.id))),
          ),
        );
      }
    } catch {
      if (showSpinner) {
        setIncomingBanner({
          message: 'ไม่สามารถเชื่อมต่อ /api/orders ได้',
          tone: 'error',
        });
      }
    } finally {
      if (showSpinner) setIsSyncing(false);
    }
  }, []);

  useEffect(() => {
    for (const o of orders) {
      if (o?.id) knownOrderIdsRef.current.add(o.id);
    }
    saveOrderHistory(orders);
  }, [orders]);

  const ingestPdfOrder = useCallback(
    async (options: {
      pdfBase64?: string;
      pdfUrl?: string;
      file?: Blob;
      buffer?: ArrayBuffer;
      fileName?: string;
      connectionKey?: string;
      source?: string;
    }) => {
      setIsImportingPdf(true);
      try {
        let base64 = options.pdfBase64?.trim() || '';
        const pdfUrl = options.pdfUrl?.trim() || '';
        if (!base64 && options.file) {
          base64 = await blobToBase64(options.file);
        } else if (!base64 && options.buffer) {
          base64 = arrayBufferToBase64(options.buffer);
        }

        if (!base64 && !pdfUrl) {
          setIncomingBanner({
            message: 'ไม่พบข้อมูลไฟล์ PDF ที่ต้องการนำเข้า',
            tone: 'error',
          });
          return;
        }

        const headers: Record<string, string> = {'Content-Type': 'application/json'};
        if (options.connectionKey) {
          headers['x-connection-key'] = options.connectionKey;
        }

        const res = await fetch('/api/orders/import-pdf', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            ...(base64 ? {pdfBase64: base64} : {}),
            ...(pdfUrl ? {pdfUrl} : {}),
            fileName: options.fileName || 'order.pdf',
            ...(options.source ? {source: options.source} : {}),
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          order?: AdminOrder;
          error?: string;
        };

        if (!res.ok || !data.order) {
          setIncomingBanner({
            message: data.error || 'ไม่สามารถแปลงข้อมูลจากไฟล์ PDF เป็นคำสั่งซื้อได้',
            tone: 'error',
          });
          return;
        }

        const saved = data.order;
        setOrders((prev) => [saved, ...prev.filter((o) => o.id !== saved.id)]);
        setIncomingBanner({
          message: `แปลงข้อมูลจากไฟล์ PDF สำเร็จ: #${saved.id} · ${saved.customerName} (${saved.items.length} รายการ) และเก็บไฟล์ PDF ไว้ที่ปุ่ม "ดู / พิมพ์ใบเสร็จ" แล้ว`,
          tone: 'info',
        });
      } catch {
        setIncomingBanner({
          message: 'เกิดข้อผิดพลาดระหว่างส่งไฟล์ PDF ไปประมวลผล',
          tone: 'error',
        });
      } finally {
        setIsImportingPdf(false);
      }
    },
    [],
  );

  const handlePdfFilesSelected = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList).filter(
        (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'),
      );
      if (files.length === 0) {
        setIncomingBanner({
          message: 'กรุณาเลือกไฟล์นามสกุล .pdf เท่านั้น',
          tone: 'error',
        });
        return;
      }

      for (const file of files) {
        await ingestPdfOrder({
          file,
          fileName: file.name,
        });
      }
    },
    [ingestPdfOrder],
  );

  const handlePdfInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void handlePdfFilesSelected(e.target.files);
      e.target.value = '';
    }
  };

  const handlePdfDragOver = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    if (!isDraggingPdf) setIsDraggingPdf(true);
  };

  const handlePdfDragLeave = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    if (e.currentTarget === e.target) {
      setIsDraggingPdf(false);
    }
  };

  const handlePdfDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDraggingPdf(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handlePdfFilesSelected(e.dataTransfer.files);
    }
  };

  const ingestExternalOrderPayload = useCallback(
    async (payload: unknown, connectionKey?: string) => {
      try {
        const headers: Record<string, string> = {'Content-Type': 'application/json'};
        if (connectionKey) {
          headers['x-connection-key'] = connectionKey;
        }
        const res = await fetch('/api/orders', {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) {
          setIncomingBanner({
            message: data.error || 'รหัสเชื่อมต่อไม่ถูกต้อง ระบบปฏิเสธคำสั่งซื้อ',
            tone: 'error',
          });
          return;
        }
        if (data.order) {
          const saved = data.order as AdminOrder;
          setOrders((prev) => [saved, ...prev.filter((o) => o.id !== saved.id)]);
          setIncomingBanner({
            message: `ได้รับคำสั่งซื้อใหม่ ${saved.id} จาก ${saved.customerName} (${saved.source || 'gg-six-sepia.vercel.app'})`,
            tone: 'info',
          });
        }
      } catch {
        // Ignore malformed/unreachable external payload
      }
    },
    [],
  );

  // Load bridge status & persisted orders on mount + auto-refresh every 4 seconds & on focus
  useEffect(() => {
    fetchBridgeStatus();
    fetchOrdersFromServer(false);
    const interval = window.setInterval(() => {
      fetchOrdersFromServer(false);
    }, 4000);
    const handleFocus = () => {
      fetchOrdersFromServer(false);
    };
    const handleVisibility = () => {
      if (!document.hidden) {
        fetchOrdersFromServer(false);
      }
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [fetchBridgeStatus, fetchOrdersFromServer]);

  // Listen for URL query (?order=JSON&key=... or ?receipt=GP-XXXX) or postMessage (JSON or PDF) from https://gg-six-sepia.vercel.app/
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const receiptCodeParam = params.get('receipt') || params.get('order_code');
    if (receiptCodeParam) {
      fetch(`/api/receipt?order_code=${encodeURIComponent(receiptCodeParam)}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data: {ok?: boolean; order?: AdminOrder} | null) => {
          if (data?.ok && data.order) {
            const loaded = data.order;
            setOrders((prev) => mergeOrderHistory([loaded], prev));
            setSelectedOrderForReceipt(loaded);
          }
        })
        .catch(() => {
          // Ignore deep-link fetch errors
        });
    }

    const orderParam = params.get('order') || params.get('data') || params.get('payload');
    const keyParam = params.get('key') || params.get('secret') || undefined;
    if (orderParam) {
      try {
        const parsed = JSON.parse(orderParam) as Record<string, unknown>;
        const embeddedKey =
          typeof parsed?.connectionKey === 'string' ? parsed.connectionKey : keyParam;
        ingestExternalOrderPayload(
          {
            ...(typeof parsed === 'object' && parsed !== null ? parsed : {}),
            source: 'gg-six-sepia.vercel.app',
          },
          embeddedKey,
        );
        params.delete('order');
        params.delete('data');
        params.delete('payload');
        params.delete('key');
        params.delete('secret');
        const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
        window.history.replaceState({}, '', nextUrl);
      } catch {
        // Ignore invalid query JSON
      }
    }

    const handleMessage = (event: MessageEvent) => {
      if (
        event.origin !== 'https://gg-six-sepia.vercel.app' &&
        event.origin !== window.location.origin
      ) {
        return;
      }
      if (!event.data || typeof event.data !== 'object') return;
      const msg = event.data as Record<string, unknown>;
      const nestedRecord =
        typeof msg.order === 'object' && msg.order !== null
          ? (msg.order as Record<string, unknown>)
          : typeof msg.data === 'object' && msg.data !== null
            ? (msg.data as Record<string, unknown>)
            : null;
      const msgKey =
        typeof msg.connectionKey === 'string'
          ? msg.connectionKey
          : typeof msg.secret === 'string'
            ? msg.secret
            : typeof nestedRecord?.connectionKey === 'string'
              ? (nestedRecord.connectionKey as string)
              : undefined;

      const pickStr = (obj: Record<string, unknown> | null, keys: string[]): string | undefined => {
        if (!obj) return undefined;
        for (const k of keys) {
          const v = obj[k];
          if (typeof v === 'string' && v.trim()) return v.trim();
        }
        return undefined;
      };

      const pdfStr =
        pickStr(msg, ['pdfBase64', 'receiptPdfBase64', 'receipt_pdf_base64', 'fileBase64', 'pdfData', 'pdf']) ||
        pickStr(nestedRecord, ['pdfBase64', 'receiptPdfBase64', 'receipt_pdf_base64', 'fileBase64', 'pdfData', 'pdf']);
      const pdfUrlStr =
        pickStr(msg, ['pdfUrl', 'pdf_url', 'receiptPdfUrl', 'fileUrl', 'file_url']) ||
        pickStr(nestedRecord, ['pdfUrl', 'pdf_url', 'receiptPdfUrl', 'fileUrl', 'file_url']);
      const pdfBlob =
        msg.file instanceof Blob
          ? msg.file
          : nestedRecord?.file instanceof Blob
            ? (nestedRecord.file as Blob)
            : undefined;
      const pdfBuffer =
        msg.pdfBytes instanceof ArrayBuffer
          ? msg.pdfBytes
          : nestedRecord?.pdfBytes instanceof ArrayBuffer
            ? (nestedRecord.pdfBytes as ArrayBuffer)
            : undefined;
      const pdfFileName =
        pickStr(msg, ['receiptPdfFileName', 'fileName', 'filename', 'pdfFileName']) ||
        pickStr(nestedRecord, ['receiptPdfFileName', 'fileName', 'filename', 'pdfFileName']) ||
        'storefront-order.pdf';

      const orderCandidate = nestedRecord || msg;
      const hasStructuredOrder = Boolean(
        orderCandidate &&
          (orderCandidate.customerName ||
            orderCandidate.customer_name ||
            orderCandidate.fullName ||
            orderCandidate.firstName) &&
          (Array.isArray(orderCandidate.items) ||
            Array.isArray(orderCandidate.cart) ||
            Array.isArray(orderCandidate.orderItems)),
      );

      if (
        !hasStructuredOrder &&
        (msg.type === 'GEARPRO_ORDER_PDF' || pdfStr || pdfUrlStr || pdfBlob || pdfBuffer)
      ) {
        void ingestPdfOrder({
          pdfBase64: pdfStr,
          pdfUrl: pdfUrlStr,
          file: pdfBlob,
          buffer: pdfBuffer,
          fileName: pdfFileName,
          connectionKey: msgKey,
          source: 'gg-six-sepia.vercel.app',
        });
        return;
      }

      const payload =
        msg.type === 'GEARPRO_ORDER' && msg.order
          ? {
              ...(typeof msg.order === 'object' && msg.order !== null
                ? (msg.order as Record<string, unknown>)
                : {}),
              ...(pdfStr ? {receiptPdfBase64: pdfStr, receiptPdfFileName: pdfFileName} : {}),
              ...(pdfUrlStr ? {pdfUrl: pdfUrlStr, receiptPdfFileName: pdfFileName} : {}),
            }
          : msg;
      const payloadKey =
        msgKey ||
        (typeof (payload as Record<string, unknown>)?.connectionKey === 'string'
          ? ((payload as Record<string, unknown>).connectionKey as string)
          : undefined);
      if (typeof payload === 'object' && payload !== null) {
        ingestExternalOrderPayload(
          {
            ...(payload as Record<string, unknown>),
            source: 'gg-six-sepia.vercel.app',
          },
          payloadKey,
        );
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [ingestExternalOrderPayload, ingestPdfOrder]);

  const handleInlineSetupSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!inlineSetupKey.trim()) return;
    setIsSavingInlineKey(true);
    setInlineSetupError(null);
    try {
      const res = await fetch('/api/bridge/setup', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({key: inlineSetupKey.trim()}),
      });
      const data = await res.json();
      if (!res.ok) {
        setInlineSetupError(data.error || 'ไม่สามารถตั้งค่ารหัสเชื่อมต่อได้');
        return;
      }
      setInlineSetupKey('');
      await fetchBridgeStatus();
      setIncomingBanner({
        message: 'ตั้งค่ารหัสเชื่อมต่อระหว่างสองเว็บสำเร็จแล้ว พร้อมรับคำสั่งซื้ออย่างปลอดภัย',
        tone: 'info',
      });
    } catch {
      setInlineSetupError('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้');
    } finally {
      setIsSavingInlineKey(false);
    }
  };

  const calcOrderTotal = (order: AdminOrder) => {
    if (typeof order.totalAmount === 'number' && Number.isFinite(order.totalAmount)) {
      return Math.max(0, order.totalAmount);
    }
    const subtotal = order.items.reduce((sum, i) => sum + i.quantity * i.unitPriceTHB, 0);
    return Math.max(0, subtotal - order.discountTHB + order.shippingFeeTHB);
  };

  const summary = useMemo(() => {
    const activeOrders = orders.filter((o) => getEffectiveFulfillmentStatus(o) !== 'cancelled');
    const paidOrders = activeOrders.filter((o) => o.paymentStatus === 'paid');
    const pendingOrders = activeOrders.filter((o) => getEffectiveFulfillmentStatus(o) === 'pending');
    const shippingOrders = activeOrders.filter((o) => getEffectiveFulfillmentStatus(o) === 'shipping');
    const deliveredOrders = activeOrders.filter((o) => getEffectiveFulfillmentStatus(o) === 'delivered');
    const cancelledOrders = sortOrdersNewestFirst(
      orders.filter((o) => getEffectiveFulfillmentStatus(o) === 'cancelled'),
    );
    const totalRevenue = paidOrders.reduce((sum, o) => sum + calcOrderTotal(o), 0);
    const webOrdersCount = activeOrders.filter((o) => o.source === 'gg-six-sepia.vercel.app').length;
    const cancelledItemCount = cancelledOrders.reduce(
      (sum, o) => sum + o.items.reduce((itemSum, item) => itemSum + item.quantity, 0),
      0,
    );
    return {
      totalRevenue,
      totalCount: orders.length,
      activeCount: activeOrders.length,
      paidCount: paidOrders.length,
      pendingCount: pendingOrders.length,
      shippingCount: shippingOrders.length,
      deliveredCount: deliveredOrders.length,
      cancelledCount: cancelledOrders.length,
      cancelledItemCount,
      cancelledOrders,
      webOrdersCount,
    };
  }, [orders]);

  const matchesSearchQuery = useCallback((order: AdminOrder, rawQuery: string): boolean => {
    const q = rawQuery.trim().toLowerCase();
    if (!q) return true;
    const qCode = q.replace(/^#+/, '').replace(/\s+/g, '');
    const qCompact = qCode.replace(/[-_]+/g, '');

    const codeFields = [order.id, order.receiptNumber, order.trackingCode].filter(
      (v): v is string => typeof v === 'string' && v.trim().length > 0,
    );
    const matchesCode = codeFields.some((code) => {
      const normalized = code.replace(/^#+/, '').trim().toLowerCase();
      if (normalized.includes(q) || (qCode && normalized.includes(qCode))) {
        return true;
      }
      if (qCompact.length >= 3) {
        return normalized.replace(/[\s\-_]+/g, '').includes(qCompact);
      }
      return false;
    });
    if (matchesCode) return true;

    const itemMatch = order.items.some(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.sku.toLowerCase().includes(q) ||
        (item.option?.toLowerCase().includes(q) ?? false),
    );
    return (
      order.customerName.toLowerCase().includes(q) ||
      order.customerPhone.toLowerCase().includes(q) ||
      order.customerContact.toLowerCase().includes(q) ||
      order.shippingAddress.toLowerCase().includes(q) ||
      (order.notes?.toLowerCase().includes(q) ?? false) ||
      itemMatch
    );
  }, []);

  const filteredOrders = useMemo(() => {
    const matched = orders.filter((order) => {
      const effectiveFulfillment = getEffectiveFulfillmentStatus(order);
      if (statusFilter === 'all') {
        // Cancelled orders/product codes are removed from the main active list into "สินค้าที่ยกเลิก"
        if (effectiveFulfillment === 'cancelled') return false;
      } else if (statusFilter === 'paid') {
        if (order.paymentStatus !== 'paid' || effectiveFulfillment === 'cancelled') return false;
      } else if (effectiveFulfillment !== statusFilter) {
        return false;
      }
      if (sourceFilter === 'web' && order.source !== 'gg-six-sepia.vercel.app') return false;
      return matchesSearchQuery(order, searchQuery);
    });
    return sortOrdersNewestFirst(matched);
  }, [orders, searchQuery, statusFilter, sourceFilter, matchesSearchQuery]);

  const matchesOutsideActiveFilters = useMemo(() => {
    const q = searchQuery.trim();
    if (!q || filteredOrders.length > 0) return [];
    return sortOrdersNewestFirst(orders.filter((order) => matchesSearchQuery(order, q)));
  }, [orders, searchQuery, filteredOrders.length, matchesSearchQuery]);

  const recentOrderCodes = useMemo(
    () => sortOrdersNewestFirst(orders).slice(0, 6),
    [orders],
  );

  useEffect(() => {
    if (!toastAlert) return;
    const timer = window.setTimeout(() => {
      setToastAlert(null);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [toastAlert]);

  const handleUpdateOrderStatus = async (
    orderId: string,
    patch: {
      fulfillmentStatus?: FulfillmentStatus;
      paymentStatus?: PaymentStatus;
      orderStatusText?: string;
    },
  ) => {
    const nowIso = new Date().toISOString();
    const targetLabel =
      patch.orderStatusText ||
      (patch.fulfillmentStatus
        ? getFulfillmentLabel(patch.fulfillmentStatus)
        : patch.paymentStatus === 'paid'
          ? 'ชำระเงินแล้ว'
          : patch.paymentStatus === 'cancelled'
            ? 'ยกเลิก'
            : 'รอดำเนินการ');

    const applyPatch = (o: AdminOrder): AdminOrder => {
      const nextFulfillment = patch.fulfillmentStatus ?? getEffectiveFulfillmentStatus(o);
      const nextPayment: PaymentStatus =
        patch.paymentStatus ??
        (nextFulfillment === 'cancelled'
          ? 'cancelled'
          : nextFulfillment === 'delivered'
            ? 'paid'
            : o.paymentStatus);
      const nextText = patch.orderStatusText ?? getFulfillmentLabel(nextFulfillment);
      return {
        ...o,
        paymentStatus: nextPayment,
        fulfillmentStatus: nextFulfillment,
        orderStatusText: nextText,
        updatedAt: nowIso,
      };
    };

    const targetOrder = orders.find((o) => o.id === orderId);
    const orderSnapshot = targetOrder
      ? (({pdfDataUrl: _drop, ...rest}) => rest)(targetOrder)
      : undefined;

    setUpdatingOrderIds((prev) => ({...prev, [orderId]: true}));
    setOrders((prev) => prev.map((o) => (o.id === orderId ? applyPatch(o) : o)));
    setSelectedOrderForReceipt((prev) => (prev && prev.id === orderId ? applyPatch(prev) : prev));

    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/status`, {
        method: 'PATCH',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          ...patch,
          order_id: orderId,
          updatedAt: nowIso,
          ...(orderSnapshot ? {orderSnapshot} : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        success?: boolean;
        error?: string;
        statusLabel?: string;
        updated_at?: string;
        order?: AdminOrder;
        webhook?: {configured?: boolean; sent?: boolean};
      };

      if (!res.ok) {
        setToastAlert({
          id: Date.now(),
          tone: 'error',
          title: 'อัปเดตสถานะไม่สำเร็จ',
          message:
            data.error ||
            `ไม่สามารถบันทึกสถานะ รหัสคำสั่งซื้อ #${orderId.replace(/^#+/, '')} ลงฐานข้อมูลได้`,
        });
        return;
      }

      if (data.order) {
        const updated = {
          ...data.order,
          updatedAt: data.order.updatedAt || data.updated_at || nowIso,
        };
        setOrders((prev) => prev.map((o) => (o.id === updated.id ? {...o, ...updated} : o)));
        setSelectedOrderForReceipt((prev) =>
          prev && prev.id === updated.id ? {...prev, ...updated} : prev,
        );
      }

      const confirmedLabel = data.statusLabel || targetLabel;
      const formattedTime = new Date(data.updated_at || nowIso).toLocaleTimeString('th-TH', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      const isMovedToCancelled = patch.fulfillmentStatus === 'cancelled';
      setToastAlert({
        id: Date.now(),
        tone: 'success',
        title: isMovedToCancelled ? 'ย้ายเข้าหมวดสินค้าที่ยกเลิกแล้ว' : 'อัปเดตสถานะออเดอร์สำเร็จ',
        message: isMovedToCancelled
          ? `นำรหัส #${orderId.replace(/^#+/, '')} ออกจากรายการหลักและเก็บในหมวด "สินค้าที่ยกเลิก" แล้ว (${formattedTime})${
              data.webhook?.sent ? ' · แจ้งเว็บหลักสำเร็จ' : ''
            }`
          : `#${orderId} เปลี่ยนเป็น "${confirmedLabel}" แล้ว (${formattedTime})${
              data.webhook?.sent ? ' · แจ้งเว็บหลักสำเร็จ' : ''
            }`,
      });
    } catch {
      setToastAlert({
        id: Date.now(),
        tone: 'error',
        title: 'เกิดข้อผิดพลาดในการเชื่อมต่อ',
        message: `บันทึกสถานะ #${orderId} บนหน้าจอไว้ชั่วคราว แต่ไม่สามารถเชื่อมต่อฐานข้อมูลกลางได้`,
      });
    } finally {
      setUpdatingOrderIds((prev) => ({...prev, [orderId]: false}));
    }
  };

  const handleMarkAsPaid = async (orderId: string) => {
    await handleUpdateOrderStatus(orderId, {
      paymentStatus: 'paid',
    });
  };

  const handleConfirmDeleteOrder = async () => {
    if (!pendingDeleteOrder) return;
    const target = pendingDeleteOrder;
    const targetKey = normalizeCodeKey(target.id);
    setDeletingOrderId(target.id);

    deletedOrderIdsRef.current.add(targetKey);
    saveDeletedOrderIds(Array.from(deletedOrderIdsRef.current));
    setOrders((prev) => prev.filter((o) => normalizeCodeKey(o.id) !== targetKey));
    setSelectedOrderForReceipt((prev) =>
      prev && normalizeCodeKey(prev.id) === targetKey ? null : prev,
    );
    setPendingDeleteOrder(null);

    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(target.id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as {error?: string};
        setToastAlert({
          id: Date.now(),
          tone: 'error',
          title: 'ลบรายการไม่สำเร็จจากเซิร์ฟเวอร์',
          message:
            data.error || `นำ #${target.id.replace(/^#+/, '')} ออกจากหน้าจอแล้ว แต่ไม่สามารถลบจากฐานข้อมูลกลางได้`,
        });
        return;
      }

      setToastAlert({
        id: Date.now(),
        tone: 'success',
        title: 'ลบคำสั่งซื้อออกจากประวัติแล้ว',
        message: `ลบรายการ #${target.id.replace(/^#+/, '')} (${target.customerName}) เรียบร้อยแล้ว`,
      });
    } catch {
      setToastAlert({
        id: Date.now(),
        tone: 'error',
        title: 'เกิดข้อผิดพลาดในการเชื่อมต่อ',
        message: `นำ #${target.id.replace(/^#+/, '')} ออกจากหน้าจอชั่วคราว แต่เชื่อมต่อฐานข้อมูลไม่สำเร็จ`,
      });
    } finally {
      setDeletingOrderId(null);
    }
  };

  const toggleOrderNotes = (orderId: string) => {
    setExpandedNotesOrderIds((prev) => ({
      ...prev,
      [orderId]: !prev[orderId],
    }));
  };

  const handleCreateOrder = async (newOrder: AdminOrder) => {
    const orderWithSource: AdminOrder = {...newOrder, source: 'admin-dashboard'};
    try {
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(orderWithSource),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.order) {
          const saved = data.order as AdminOrder;
          setOrders((prev) => [saved, ...prev.filter((o) => o.id !== saved.id)]);
          setSelectedOrderForReceipt(saved);
          return;
        }
      }
    } catch {
      // Fallback to local state update
    }
    setOrders((prev) => [orderWithSource, ...prev.filter((o) => o.id !== orderWithSource.id)]);
    setSelectedOrderForReceipt(orderWithSource);
  };

  const renderOrderStatusBadge = (order: AdminOrder) => {
    const fulfillment = getEffectiveFulfillmentStatus(order);
    if (fulfillment === 'delivered') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#10b981] whitespace-nowrap">
          <PackageCheck className="w-4 h-4 shrink-0" />
          <span>จัดส่งสำเร็จ</span>
        </span>
      );
    }
    if (fulfillment === 'shipping') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#00e5ff] whitespace-nowrap">
          <Truck className="w-4 h-4 shrink-0" />
          <span>กำลังจัดส่ง</span>
        </span>
      );
    }
    if (fulfillment === 'cancelled') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#d946ef] whitespace-nowrap">
          <XCircle className="w-4 h-4 shrink-0" />
          <span>ยกเลิก</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#f0b940] whitespace-nowrap">
        <Clock className="w-4 h-4 shrink-0" />
        <span>รอดำเนินการ</span>
      </span>
    );
  };

  const renderStatusActions = (order: AdminOrder) => {
    const fulfillment = getEffectiveFulfillmentStatus(order);
    const isUpdating = Boolean(updatingOrderIds[order.id]);
    const isShipping = fulfillment === 'shipping';
    const isDelivered = fulfillment === 'delivered';
    const isCancelled = fulfillment === 'cancelled';

    return (
      <div className="space-y-1.5 pt-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={isUpdating || isShipping}
            onClick={() =>
              handleUpdateOrderStatus(order.id, {
                fulfillmentStatus: 'shipping',
                orderStatusText: 'กำลังจัดส่ง',
              })
            }
            className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors whitespace-nowrap ${
              isShipping
                ? 'bg-[#00e5ff] text-[#091522] border border-[#00e5ff] cursor-default'
                : 'border border-[#00e5ff]/55 bg-[#00e5ff]/10 text-[#00e5ff] hover:bg-[#00e5ff]/20 cursor-pointer disabled:opacity-60'
            }`}
          >
            {isShipping ? '✓ กำลังจัดส่ง' : 'กำลังจัดส่ง'}
          </button>

          <button
            type="button"
            disabled={isUpdating || isDelivered}
            onClick={() =>
              handleUpdateOrderStatus(order.id, {
                fulfillmentStatus: 'delivered',
                paymentStatus: 'paid',
                orderStatusText: 'จัดส่งสำเร็จ',
              })
            }
            className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors whitespace-nowrap ${
              isDelivered
                ? 'bg-[#10b981] text-[#091522] border border-[#10b981] cursor-default'
                : 'border border-[#10b981]/55 bg-[#10b981]/10 text-[#10b981] hover:bg-[#10b981]/20 cursor-pointer disabled:opacity-60'
            }`}
          >
            {isDelivered ? '✓ จัดส่งสำเร็จ' : 'จัดส่งสำเร็จ'}
          </button>

          <button
            type="button"
            disabled={isUpdating || isCancelled}
            onClick={() =>
              handleUpdateOrderStatus(order.id, {
                fulfillmentStatus: 'cancelled',
                paymentStatus: 'cancelled',
                orderStatusText: 'ยกเลิก',
              })
            }
            className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors whitespace-nowrap ${
              isCancelled
                ? 'bg-[#d946ef] text-white border border-[#d946ef] cursor-default'
                : 'border border-[#d946ef]/50 text-[#d946ef] hover:bg-[#d946ef]/15 cursor-pointer disabled:opacity-60'
            }`}
          >
            {isCancelled ? '✓ ยกเลิก' : 'ยกเลิก'}
          </button>
        </div>

        {(order.paymentStatus === 'pending' && !isCancelled) || fulfillment !== 'pending' ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {order.paymentStatus === 'pending' && !isCancelled && (
              <button
                type="button"
                disabled={isUpdating}
                onClick={() => handleMarkAsPaid(order.id)}
                className="px-2 py-0.5 rounded border border-[#f0b940]/55 bg-[#f0b940]/10 text-[#f0b940] text-[11px] font-semibold hover:bg-[#f0b940]/20 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                อนุมัติยอดชำระ
              </button>
            )}
            {fulfillment !== 'pending' && (
              <button
                type="button"
                disabled={isUpdating}
                onClick={() =>
                  handleUpdateOrderStatus(order.id, {
                    fulfillmentStatus: 'pending',
                    ...(isCancelled ? {paymentStatus: 'pending'} : {}),
                    orderStatusText: 'รอดำเนินการ',
                  })
                }
                className="px-2 py-0.5 rounded border border-[#CBD5E1]/30 text-[#CBD5E1] text-[11px] hover:text-white hover:border-[#f0b940]/50 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                ตั้งเป็นรอดำเนินการ
              </button>
            )}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#091522] text-white">
      {/* Top Bar Contract: 3 clean zones + subtle RGB hairline accent */}
      <header className="no-print sticky top-0 z-40 bg-[#091522]/95 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Title with Store Logo */}
          <div className="flex items-center gap-3 whitespace-nowrap shrink-0">
            <img
              src={STORE_IDENTITY.logoPath}
              alt="GEAR PRO STORE Logo"
              referrerPolicy="no-referrer"
              className="w-10 h-10 rounded-md border border-[#f0b940]/70 object-contain bg-[#091522] shrink-0"
            />
            <span className="font-bold text-lg tracking-wide text-white whitespace-nowrap shrink-0">
              GEAR PRO STORE
            </span>
          </div>

          {/* Zone 2: Clean single-line navigation filters & storefront link */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium" aria-label="Primary">
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className={`py-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                statusFilter === 'all' ? 'text-[#f0b940]' : 'text-[#CBD5E1] hover:text-white'
              }`}
            >
              ประวัติการสั่งซื้อ
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('pending')}
              className={`py-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                statusFilter === 'pending' ? 'text-[#f0b940]' : 'text-[#CBD5E1] hover:text-white'
              }`}
            >
              รอดำเนินการ
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('shipping')}
              className={`py-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                statusFilter === 'shipping' ? 'text-[#00e5ff]' : 'text-[#CBD5E1] hover:text-white'
              }`}
            >
              กำลังจัดส่ง
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('delivered')}
              className={`py-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                statusFilter === 'delivered' ? 'text-[#10b981]' : 'text-[#CBD5E1] hover:text-white'
              }`}
            >
              จัดส่งสำเร็จ
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('cancelled')}
              className={`py-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                statusFilter === 'cancelled' ? 'text-[#d946ef]' : 'text-[#CBD5E1] hover:text-white'
              }`}
            >
              สินค้าที่ยกเลิก{summary.cancelledCount > 0 ? ` (${summary.cancelledCount})` : ''}
            </button>
            <a
              href={STORE_IDENTITY.website}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 py-1.5 text-[#CBD5E1] hover:text-[#00e5ff] whitespace-nowrap shrink-0 transition-colors"
            >
              <span>หน้าร้านออนไลน์</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </nav>

          {/* Zone 3: 1 Primary Action Button */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => setIsCreateModalOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#f0b940] text-[#091522] text-xs sm:text-sm font-bold hover:bg-[#f5cc6d] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>สร้างคำสั่งซื้อใหม่</span>
            </button>
          </div>
        </div>
        <div className="h-[3px] w-full rgb-hairline-top" />
      </header>

      {/* Main Content Workspace */}
      <main className="no-print flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
        {/* Page Heading & Storefront Webhook Controls */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-[#f0b940]/25 pb-5">
          <div>
            <p className="text-xs font-mono text-[#00e5ff]">
              ADMIN ORDER & A4 RECEIPT CONSOLE
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold text-white mt-1">
              แดชบอร์ดจัดการคำสั่งซื้อและออกใบเสร็จรับเงิน
            </h1>
            <p className="text-sm text-[#CBD5E1] mt-1">
              {STORE_IDENTITY.location} · รองรับรับคำสั่งซื้อและไฟล์ PDF อัตโนมัติจากเว็บ gg-six-sepia.vercel.app และออกใบเสร็จ PDF ขนาด A4
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <input
              ref={pdfInputRef}
              type="file"
              accept="application/pdf,.pdf"
              multiple
              onChange={handlePdfInputChange}
              className="hidden"
            />
            <button
              type="button"
              disabled={isImportingPdf}
              onClick={() => pdfInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#132942] border border-[#00e5ff]/55 text-xs font-semibold text-[#00e5ff] hover:bg-[#193554] hover:border-[#00e5ff] transition-colors cursor-pointer disabled:opacity-60"
            >
              <FileUp className={`w-3.5 h-3.5 ${isImportingPdf ? 'animate-pulse' : ''}`} />
              <span>{isImportingPdf ? 'กำลังอ่านไฟล์ PDF...' : 'นำเข้าไฟล์ PDF'}</span>
            </button>
            <button
              type="button"
              onClick={() => fetchOrdersFromServer(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#132942] border border-[#f0b940]/35 text-xs font-medium text-[#CBD5E1] hover:text-white hover:border-[#00e5ff] transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin text-[#00e5ff]' : ''}`} />
              <span>ซิงก์คำสั่งซื้อ</span>
            </button>
          </div>
        </div>

        {!bridgeStatus.configured && (
          <form
            onSubmit={handleInlineSetupSubmit}
            className="p-5 rounded-xl bg-[#132942] border border-[#f0b940] flex flex-col lg:flex-row lg:items-center justify-between gap-4"
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-bold text-[#f0b940]">
                <KeyRound className="w-4 h-4 shrink-0" />
                <span>ตั้งค่ารหัสเชื่อมต่อระหว่างสองเว็บ (ครั้งแรกก่อนรับข้อมูล)</span>
              </div>
              <p className="text-xs text-[#CBD5E1]">
                กรุณากำหนดรหัสเชื่อมต่อเพื่อบังคับยืนยันตัวตนทุกครั้งที่เว็บ gg-six-sepia.vercel.app ส่งข้อมูลเข้ามา
              </p>
              {inlineSetupError && (
                <p className="text-xs text-[#d946ef]">{inlineSetupError}</p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <input
                type="text"
                required
                minLength={6}
                value={inlineSetupKey}
                onChange={(e) => setInlineSetupKey(e.target.value)}
                placeholder="กรอกรหัสเชื่อมต่อ..."
                className="w-56 px-3.5 py-2 rounded-md bg-[#091522] border border-[#f0b940]/45 text-sm font-mono text-white placeholder-[#CBD5E1]/50 focus:outline-none focus:border-[#00e5ff]"
              />
              <button
                type="submit"
                disabled={isSavingInlineKey}
                className="px-4 py-2 rounded-md bg-[#f0b940] text-[#091522] text-xs font-bold hover:bg-[#f5cc6d] transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
              >
                {isSavingInlineKey ? 'กำลังบันทึก...' : 'บันทึกรหัสเชื่อมต่อ'}
              </button>
            </div>
          </form>
        )}

        {incomingBanner && (
          <div
            className={`p-4 rounded-xl bg-[#132942] border flex items-center justify-between gap-4 text-xs sm:text-sm ${
              incomingBanner.tone === 'error'
                ? 'border-[#d946ef] text-[#f5d0fe]'
                : 'border-[#00e5ff] text-[#00e5ff]'
            }`}
          >
            <span>{incomingBanner.message}</span>
            <button
              type="button"
              onClick={() => setIncomingBanner(null)}
              className="text-xs text-[#CBD5E1] hover:text-white cursor-pointer shrink-0"
            >
              รับทราบ
            </button>
          </div>
        )}

        {/* 4 Summary Cards */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4" aria-label="Order Summary">
          <div className="p-5 rounded-xl bg-[#132942] border border-[#f0b940]/45 space-y-2">
            <div className="flex items-center justify-between text-xs text-[#CBD5E1]">
              <span>ยอดขายรวม (ชำระเงินแล้ว)</span>
              <Wallet className="w-4 h-4 text-[#f0b940]" />
            </div>
            <div className="text-2xl sm:text-3xl font-mono tabular-nums font-bold text-[#f0b940]">
              ฿{summary.totalRevenue.toLocaleString()}
            </div>
            <div className="text-xs text-[#CBD5E1]">ไม่รวมรายการที่ยกเลิกและรอตรวจสอบ</div>
          </div>

          <div className="p-5 rounded-xl bg-[#132942] border border-[#f0b940]/30 space-y-2">
            <div className="flex items-center justify-between text-xs text-[#CBD5E1]">
              <span>จำนวนคำสั่งซื้อ (ใช้งานอยู่)</span>
              <ShoppingBag className="w-4 h-4 text-[#00e5ff]" />
            </div>
            <div className="text-2xl sm:text-3xl font-mono tabular-nums font-bold text-white">
              {summary.activeCount} รายการ
            </div>
            <div className="text-xs text-[#CBD5E1]">
              {summary.cancelledCount > 0
                ? `แยกเก็บในหมวดสินค้าที่ยกเลิก ${summary.cancelledCount} รายการ`
                : 'อุปกรณ์เสริมและเกมมิ่งเกียร์'}
            </div>
          </div>

          <div className="p-5 rounded-xl bg-[#132942] border border-[#00e5ff]/40 space-y-2">
            <div className="flex items-center justify-between text-xs text-[#CBD5E1]">
              <span>ชำระเงินแล้ว</span>
              <CheckCircle2 className="w-4 h-4 text-[#00e5ff]" />
            </div>
            <div className="text-2xl sm:text-3xl font-mono tabular-nums font-bold text-[#00e5ff]">
              {summary.paidCount} รายการ
            </div>
            <div className="text-xs text-[#CBD5E1]">พร้อมออกใบเสร็จและจัดส่ง</div>
          </div>

          <div className="p-5 rounded-xl bg-[#132942] border border-[#f0b940]/35 space-y-2">
            <div className="flex items-center justify-between text-xs text-[#CBD5E1]">
              <span>รอตรวจสอบยอดโอน</span>
              <Clock className="w-4 h-4 text-[#f0b940]" />
            </div>
            <div className="text-2xl sm:text-3xl font-mono tabular-nums font-bold text-[#f0b940]">
              {summary.pendingCount} รายการ
            </div>
            <div className="text-xs text-[#CBD5E1]">รอเช็กสลิป PromptPay / ธนาคาร</div>
          </div>
        </section>

        {/* Search & Filter Controls */}
        <section
          onDragOver={handlePdfDragOver}
          onDragLeave={handlePdfDragLeave}
          onDrop={handlePdfDrop}
          className={`rounded-xl bg-[#132942] border overflow-hidden transition-colors ${
            isDraggingPdf ? 'border-[#00e5ff] ring-2 ring-[#00e5ff]/40' : 'border-[#f0b940]/40'
          }`}
        >
          <div className="h-[2px] w-full rgb-hairline-top opacity-90" />
          <div className="px-5 pt-5 pb-3 border-b border-[#f0b940]/15 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-white">
                {statusFilter === 'cancelled' ? 'หมวดสินค้าที่ยกเลิก' : 'ประวัติการสั่งซื้อ'}
              </h2>
              <p className="text-xs text-[#CBD5E1]">
                {statusFilter === 'cancelled'
                  ? 'รหัสสินค้าและคำสั่งซื้อที่ถูกยกเลิก จะถูกย้ายออกจากรายการหลักมาเก็บแยกไว้ในหมวดนี้ถาวร'
                  : 'เก็บและจัดเรียงคำสั่งซื้อที่ใช้งานอยู่จากหน้าร้าน gg-six-sepia.vercel.app (รายการที่ยกเลิกจะถูกแยกไปหมวดสินค้าที่ยกเลิก)'}
              </p>
            </div>
            <span className="text-xs font-mono text-[#00e5ff]">
              แสดง {filteredOrders.length} จาก{' '}
              {statusFilter === 'cancelled' ? summary.cancelledCount : summary.activeCount} รายการ
            </span>
          </div>
          <div className="p-5 border-b border-[#f0b940]/25 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-[#CBD5E1] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ค้นหาเลขที่คำสั่งซื้อ, ชื่อ-นามสกุล, เบอร์โทร, ที่อยู่ หรือสินค้า..."
                className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-[#091522] border border-[#f0b940]/35 text-sm text-white placeholder-[#CBD5E1]/60 focus:outline-none focus:border-[#00e5ff]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-lg bg-[#091522] border border-[#f0b940]/25">
                {(
                  [
                    {id: 'all', label: `ทั้งหมด (${summary.activeCount})`},
                    {id: 'pending', label: `รอดำเนินการ (${summary.pendingCount})`},
                    {id: 'shipping', label: `กำลังจัดส่ง (${summary.shippingCount})`},
                    {id: 'delivered', label: `จัดส่งสำเร็จ (${summary.deliveredCount})`},
                    {id: 'paid', label: `ชำระเงินแล้ว (${summary.paidCount})`},
                    {id: 'cancelled', label: `สินค้าที่ยกเลิก (${summary.cancelledCount})`},
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`px-3 py-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      statusFilter === tab.id
                        ? tab.id === 'cancelled'
                          ? 'bg-[#d946ef] text-white font-bold'
                          : 'bg-[#f0b940] text-[#091522] font-bold'
                        : tab.id === 'cancelled'
                          ? 'text-[#f0abfc] hover:text-white'
                          : 'text-[#CBD5E1] hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setSourceFilter((prev) => (prev === 'all' ? 'web' : 'all'))}
                className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  sourceFilter === 'web'
                    ? 'bg-[#00e5ff] text-[#091522] border-[#00e5ff] font-bold'
                    : 'bg-[#091522] text-[#CBD5E1] border-[#f0b940]/25 hover:border-[#00e5ff]'
                }`}
              >
                จากเว็บหน้าร้าน ({summary.webOrdersCount})
              </button>
            </div>
          </div>

          {/* Desktop Orders Table */}
          {filteredOrders.length === 0 ? (
            orders.length === 0 ? (
              <div className="p-12 text-center space-y-4">
                <ShoppingBag className="w-10 h-10 text-[#f0b940]/60 mx-auto" />
                <div className="space-y-1">
                  <p className="text-base font-semibold text-white">
                    {isDraggingPdf
                      ? 'วางไฟล์ PDF ตรงนี้เพื่อแปลงเป็นประวัติการสั่งซื้อ'
                      : 'ยังไม่มีประวัติการสั่งซื้อ — รอรับคำสั่งซื้อหรือไฟล์ PDF ใหม่'}
                  </p>
                  <p className="text-xs text-[#CBD5E1] max-w-md mx-auto">
                    ระบบพร้อมรับคำสั่งซื้อและไฟล์ PDF จากเว็บ{' '}
                    <span className="text-[#00e5ff]">gg-six-sepia.vercel.app</span> อัตโนมัติ หรืออัปโหลด/ลากไฟล์ PDF มาวางที่นี่เพื่อแปลงข้อมูลลงประวัติการสั่งซื้อทันที
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                  <button
                    type="button"
                    disabled={isImportingPdf}
                    onClick={() => pdfInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#00e5ff] text-[#091522] text-xs font-bold hover:bg-[#67e8f9] cursor-pointer disabled:opacity-60"
                  >
                    <FileUp className="w-3.5 h-3.5" />
                    <span>{isImportingPdf ? 'กำลังอ่านไฟล์ PDF...' : 'นำเข้าไฟล์ PDF'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsCreateModalOpen(true)}
                    className="px-4 py-2 rounded-md bg-[#f0b940] text-[#091522] text-xs font-bold hover:bg-[#f5cc6d] cursor-pointer"
                  >
                    สร้างคำสั่งซื้อใหม่
                  </button>
                </div>
              </div>
            ) : !searchQuery.trim() && statusFilter === 'all' && summary.activeCount === 0 && summary.cancelledCount > 0 ? (
              <div className="p-10 sm:p-12 text-center space-y-3">
                <p className="text-base font-semibold text-white">
                  ไม่มีรายการคำสั่งซื้อที่ใช้งานอยู่ในตารางหลัก
                </p>
                <p className="text-xs text-[#CBD5E1]">
                  คำสั่งซื้อที่ถูกยกเลิกทั้งหมด ({summary.cancelledCount} รายการ) ถูกแยกไปเก็บในหมวด{' '}
                  <span className="text-[#f0abfc] font-semibold">สินค้าที่ยกเลิก</span> ด้านล่างแล้ว
                </p>
                <button
                  type="button"
                  onClick={() => setStatusFilter('cancelled')}
                  className="px-4 py-2 rounded-md bg-[#d946ef] text-white text-xs font-bold cursor-pointer"
                >
                  เปิดดูหมวดสินค้าที่ยกเลิก ({summary.cancelledCount})
                </button>
              </div>
            ) : (
              <div className="p-10 sm:p-12 text-center space-y-4">
                <p className="text-base font-semibold text-white">
                  {matchesOutsideActiveFilters.length > 0
                    ? `พบรหัสคำสั่งซื้อที่ค้นหาอยู่ในสถานะอื่น (${matchesOutsideActiveFilters.length} รายการ)`
                    : 'ไม่พบคำสั่งซื้อที่ตรงกับเงื่อนไข — กรุณาดูรหัสคำสั่งซื้อ'}
                </p>

                {matchesOutsideActiveFilters.length > 0 ? (
                  <div className="space-y-3">
                    <p className="text-xs text-[#CBD5E1]">
                      รายการที่ตรงกับคำค้นหาถูกกรองออกโดยตัวกรองสถานะ/แหล่งที่มาปัจจุบัน
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {matchesOutsideActiveFilters.slice(0, 5).map((match) => (
                        <button
                          key={match.id}
                          type="button"
                          onClick={() => {
                            setStatusFilter('all');
                            setSourceFilter('all');
                            setSearchQuery(match.id.replace(/^#+/, ''));
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#091522] border border-[#00e5ff]/50 text-xs font-mono text-[#00e5ff] hover:bg-[#00e5ff]/15 cursor-pointer"
                        >
                          <span>#{match.id.replace(/^#+/, '')}</span>
                          <span className="text-[#CBD5E1] font-sans">
                            ({getFulfillmentLabel(getEffectiveFulfillmentStatus(match))})
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <p className="text-xs text-[#CBD5E1]">
                      ตรวจสอบรหัสคำสั่งซื้อ (เช่น <span className="font-mono text-[#f0b940]">ORD-...</span> หรือ{' '}
                      <span className="font-mono text-[#f0b940]">GP-...</span> ไม่ต้องใส่เครื่องหมาย # ก็ได้)
                    </p>
                    {recentOrderCodes.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] text-[#94a3b8]">รหัสคำสั่งซื้อที่มีในระบบล่าสุด:</div>
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          {recentOrderCodes.map((entry) => (
                            <button
                              key={entry.id}
                              type="button"
                              onClick={() => {
                                setStatusFilter('all');
                                setSourceFilter('all');
                                setSearchQuery(entry.id.replace(/^#+/, ''));
                              }}
                              className="px-2.5 py-1 rounded bg-[#091522] border border-[#f0b940]/35 text-[11px] font-mono text-[#f0b940] hover:border-[#00e5ff] hover:text-[#00e5ff] transition-colors cursor-pointer"
                            >
                              #{entry.id.replace(/^#+/, '')} · {entry.customerName}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setStatusFilter('all');
                    setSourceFilter('all');
                  }}
                  className="px-4 py-2 rounded-md bg-[#f0b940] text-[#091522] text-xs font-bold cursor-pointer"
                >
                  แสดงคำสั่งซื้อทั้งหมด
                </button>
              </div>
            )
          ) : (
            <>
              <div className="hidden lg:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#091522]/75 border-b border-[#f0b940]/25 text-xs font-medium text-[#f0b940]">
                      <th className="py-3.5 px-5">รหัสคำสั่งซื้อ / วันที่</th>
                      <th className="py-3.5 px-4">ข้อมูลลูกค้าและที่อยู่จัดส่ง</th>
                      <th className="py-3.5 px-4">รายการของในคลังที่จัดซื้อ</th>
                      <th className="py-3.5 px-4 text-right">ยอดรวมสุทธิ</th>
                      <th className="py-3.5 px-4">สถานะออเดอร์</th>
                      <th className="py-3.5 px-5 text-right">ออกเอกสาร</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f0b940]/15 text-sm">
                    {filteredOrders.map((order) => {
                      const total = calcOrderTotal(order);
                      const orderHasPdf = Boolean(order.hasPdf || order.pdfUrl || order.pdfDataUrl);
                      return (
                        <tr
                          key={order.id}
                          className="hover:bg-[#091522]/45 transition-colors"
                        >
                          <td className="py-4 px-5 align-top whitespace-nowrap space-y-1">
                            <div className="font-mono font-bold text-white">#{order.id.replace(/^#/, '')}</div>
                            <div className="text-xs font-mono text-[#CBD5E1]">
                              {order.receiptNumber}
                            </div>
                            {order.trackingCode && (
                              <div className="text-[11px] font-mono text-[#00e5ff]">
                                ติดตาม: {order.trackingCode}
                              </div>
                            )}
                            <div className="text-xs text-[#CBD5E1]">{order.orderDate}</div>
                            {order.source === 'gg-six-sepia.vercel.app' && (
                              <div className="text-[11px] text-[#00e5ff]/85 pt-0.5">
                                จากเว็บ gg-six-sepia.vercel.app
                              </div>
                            )}
                            {orderHasPdf && (
                              <div className="text-[11px] font-mono text-[#00e5ff]">
                                แนบไฟล์ PDF ต้นฉบับแล้ว
                              </div>
                            )}
                          </td>

                          <td className="py-4 px-4 align-top max-w-[280px] space-y-1.5">
                            <div className="font-semibold text-white">{order.customerName}</div>
                            <div className="flex items-center gap-1.5 text-xs font-mono text-[#00e5ff]">
                              <Phone className="w-3.5 h-3.5 shrink-0" />
                              <span>{order.customerPhone}</span>
                            </div>
                            {order.customerContact && order.customerContact !== '-' && (
                              <div className="text-xs text-[#CBD5E1]">
                                ติดต่อ: {order.customerContact}
                              </div>
                            )}
                            <div className="flex items-start gap-1.5 text-xs text-[#CBD5E1] leading-relaxed">
                              <MapPin className="w-3.5 h-3.5 text-[#f0b940] shrink-0 mt-0.5" />
                              <span>{order.shippingAddress}</span>
                            </div>
                            <div className="text-[11px] text-[#CBD5E1]/80">
                              {order.shippingMethod}
                            </div>
                            {order.notes && order.notes !== '-' && (
                              <div className="pt-0.5">
                                <button
                                  type="button"
                                  onClick={() => toggleOrderNotes(order.id)}
                                  aria-expanded={Boolean(expandedNotesOrderIds[order.id])}
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#f0b940] hover:text-[#00e5ff] transition-colors cursor-pointer"
                                >
                                  <span>เพิ่มเติม</span>
                                  {expandedNotesOrderIds[order.id] ? (
                                    <ChevronUp className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  )}
                                </button>
                                {expandedNotesOrderIds[order.id] && (
                                  <div className="mt-1.5 text-[11px] text-[#f0b940]/95 bg-[#091522]/85 px-2.5 py-2 rounded-md border border-[#f0b940]/25 leading-relaxed">
                                    หมายเหตุ: {order.notes}
                                  </div>
                                )}
                              </div>
                            )}
                          </td>

                          <td className="py-4 px-4 align-top min-w-[270px]">
                            <ul className="space-y-1.5 text-xs text-[#CBD5E1]">
                              {order.items.map((item, idx) => (
                                <li
                                  key={`${item.sku}-${idx}`}
                                  className="flex items-start justify-between gap-3 pb-1 border-b border-[#f0b940]/10 last:border-b-0 last:pb-0"
                                >
                                  <div className="min-w-0">
                                    <div className="text-white/95 font-medium truncate max-w-[230px]">
                                      {item.name}
                                    </div>
                                    {item.option && (
                                      <div className="text-[11px] text-[#00e5ff]">
                                        ตัวเลือก: {item.option}
                                      </div>
                                    )}
                                    <div className="text-[11px] font-mono text-[#CBD5E1]/80">
                                      [{item.sku}] · {item.category} · ฿{item.unitPriceTHB.toLocaleString()}
                                    </div>
                                  </div>
                                  <div className="text-right shrink-0 font-mono tabular-nums">
                                    <div className="text-[#f0b940] font-semibold">
                                      x{item.quantity}
                                    </div>
                                    <div className="text-[11px] text-[#CBD5E1]">
                                      ฿{(item.unitPriceTHB * item.quantity).toLocaleString()}
                                    </div>
                                  </div>
                                </li>
                              ))}
                            </ul>
                          </td>

                          <td className="py-4 px-4 align-top text-right whitespace-nowrap space-y-0.5">
                            <div className="font-mono tabular-nums font-bold text-[#f0b940]">
                              ฿{total.toLocaleString()}
                            </div>
                            <div className="text-[11px] text-[#CBD5E1]">{order.paymentMethod}</div>
                            {order.discountTHB > 0 && (
                              <div className="text-[11px] font-mono text-[#00e5ff]">
                                ส่วนลด -฿{order.discountTHB.toLocaleString()}
                              </div>
                            )}
                            {order.shippingFeeTHB === 0 ? (
                              <div className="text-[11px] text-[#00e5ff]/80">ค่าจัดส่ง ฟรี</div>
                            ) : (
                              <div className="text-[11px] font-mono text-[#CBD5E1]/80">
                                ค่าจัดส่ง +฿{order.shippingFeeTHB.toLocaleString()}
                              </div>
                            )}
                            {order.slipUrl && isSafeSlipUrl(order.slipUrl) && (
                              <div className="pt-1">
                                <a
                                  href={order.slipUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] text-[#00e5ff] hover:underline"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  <span>ดูสลิปโอนเงิน</span>
                                </a>
                              </div>
                            )}
                          </td>

                          <td className="py-4 px-4 align-top">
                            <div className="space-y-1.5 min-w-[230px]">
                              {renderOrderStatusBadge(order)}
                              <div className="text-[11px] text-[#CBD5E1]">
                                การชำระเงิน:{' '}
                                <span
                                  className={
                                    order.paymentStatus === 'paid'
                                      ? 'text-[#00e5ff] font-medium'
                                      : order.paymentStatus === 'cancelled'
                                        ? 'text-[#d946ef]'
                                        : 'text-[#f0b940]'
                                  }
                                >
                                  {order.paymentStatus === 'paid'
                                    ? 'ชำระเงินแล้ว'
                                    : order.paymentStatus === 'cancelled'
                                      ? 'ยกเลิก'
                                      : 'รอตรวจสอบ'}
                                </span>
                              </div>
                              {order.updatedAt && !Number.isNaN(Date.parse(order.updatedAt)) && (
                                <div className="text-[10px] font-mono text-[#94a3b8]">
                                  อัปเดต:{' '}
                                  {new Date(order.updatedAt).toLocaleTimeString('th-TH', {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                    second: '2-digit',
                                  })}
                                </div>
                              )}
                              {renderStatusActions(order)}
                            </div>
                          </td>

                          <td className="py-4 px-5 align-top text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setSelectedOrderForReceipt(order)}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#f0b940] text-[#091522] text-xs font-bold hover:bg-[#f5cc6d] hover:shadow-[0_0_12px_rgba(0,229,255,0.35)] transition-all cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <FileText className="w-3.5 h-3.5" />
                                <span>{orderHasPdf ? 'ดู / พิมพ์ใบเสร็จ (PDF)' : 'ดู / พิมพ์ใบเสร็จ'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setPendingDeleteOrder(order)}
                                disabled={deletingOrderId === order.id}
                                aria-label={`ลบคำสั่งซื้อ #${order.id.replace(/^#+/, '')}`}
                                title="ลบรายการนี้"
                                className="inline-flex items-center justify-center w-8 h-8 rounded-md border border-[#d946ef]/45 bg-[#091522]/70 text-[#f0abfc] hover:bg-[#d946ef]/20 hover:border-[#d946ef] hover:text-white transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile / Tablet Card View */}
              <div className="lg:hidden divide-y divide-[#f0b940]/20">
                {filteredOrders.map((order) => {
                  const total = calcOrderTotal(order);
                  const orderHasPdf = Boolean(order.hasPdf || order.pdfUrl || order.pdfDataUrl);
                  return (
                    <div key={order.id} className="p-4 sm:p-5 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="font-mono text-sm font-bold text-white">
                            #{order.id.replace(/^#/, '')} ·{' '}
                            <span className="text-[#CBD5E1] font-normal">{order.receiptNumber}</span>
                          </div>
                          {order.trackingCode && (
                            <div className="text-[11px] font-mono text-[#00e5ff]">
                              รหัสติดตาม: {order.trackingCode}
                            </div>
                          )}
                          <div className="text-xs text-[#CBD5E1]">{order.orderDate}</div>
                          {order.source === 'gg-six-sepia.vercel.app' && (
                            <div className="text-[11px] text-[#00e5ff]/85 mt-0.5">
                              จากเว็บ gg-six-sepia.vercel.app
                            </div>
                          )}
                          {orderHasPdf && (
                            <div className="text-[11px] font-mono text-[#00e5ff] mt-0.5">
                              แนบไฟล์ PDF ต้นฉบับแล้ว
                            </div>
                          )}
                        </div>
                        <div className="text-right space-y-1">
                          {renderOrderStatusBadge(order)}
                          <div className="text-[11px] text-[#CBD5E1]">
                            {order.paymentStatus === 'paid'
                              ? 'ชำระเงินแล้ว'
                              : order.paymentStatus === 'cancelled'
                                ? 'ยกเลิก'
                                : 'รอตรวจสอบยอด'}
                          </div>
                          {order.updatedAt && !Number.isNaN(Date.parse(order.updatedAt)) && (
                            <div className="text-[10px] font-mono text-[#94a3b8]">
                              อัปเดต:{' '}
                              {new Date(order.updatedAt).toLocaleTimeString('th-TH', {
                                hour: '2-digit',
                                minute: '2-digit',
                                second: '2-digit',
                              })}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="p-3 rounded-lg bg-[#091522]/70 border border-[#f0b940]/15 space-y-1 text-xs">
                        <div className="text-sm font-semibold text-white">{order.customerName}</div>
                        <div className="flex items-center gap-1.5 font-mono text-[#00e5ff]">
                          <Phone className="w-3.5 h-3.5 shrink-0" />
                          <span>{order.customerPhone}</span>
                        </div>
                        {order.customerContact && order.customerContact !== '-' && (
                          <div className="text-[#CBD5E1]">ติดต่อ: {order.customerContact}</div>
                        )}
                        <div className="flex items-start gap-1.5 text-[#CBD5E1]">
                          <MapPin className="w-3.5 h-3.5 text-[#f0b940] shrink-0 mt-0.5" />
                          <span>{order.shippingAddress}</span>
                        </div>
                        <div className="text-[11px] text-[#CBD5E1]/80">{order.shippingMethod}</div>
                        {order.notes && order.notes !== '-' && (
                          <div className="pt-0.5">
                            <button
                              type="button"
                              onClick={() => toggleOrderNotes(order.id)}
                              aria-expanded={Boolean(expandedNotesOrderIds[order.id])}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#f0b940] hover:text-[#00e5ff] transition-colors cursor-pointer"
                            >
                              <span>เพิ่มเติม</span>
                              {expandedNotesOrderIds[order.id] ? (
                                <ChevronUp className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5" />
                              )}
                            </button>
                            {expandedNotesOrderIds[order.id] && (
                              <div className="mt-1.5 text-[11px] text-[#f0b940]/95 bg-[#091522]/85 px-2.5 py-2 rounded-md border border-[#f0b940]/25 leading-relaxed">
                                หมายเหตุ: {order.notes}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="p-3 rounded-lg bg-[#091522] border border-[#f0b940]/20 space-y-1.5 text-xs">
                        <div className="text-[11px] font-semibold text-[#f0b940]">
                          รายการของในคลังที่จัดซื้อ
                        </div>
                        {order.items.map((item, idx) => (
                          <div
                            key={`${item.sku}-${idx}`}
                            className="flex items-start justify-between gap-2 pb-1 border-b border-[#f0b940]/10 last:border-b-0 last:pb-0"
                          >
                            <div className="min-w-0">
                              <div className="text-white break-words">{item.name}</div>
                              {item.option && (
                                <div className="text-[11px] text-[#00e5ff]">
                                  ตัวเลือก: {item.option}
                                </div>
                              )}
                              <div className="text-[11px] font-mono text-[#CBD5E1]/80">
                                [{item.sku}] · {item.category} · ฿{item.unitPriceTHB.toLocaleString()}
                              </div>
                            </div>
                            <div className="text-right font-mono shrink-0">
                              <div className="text-[#f0b940]">x{item.quantity}</div>
                              <div className="text-[11px] text-[#CBD5E1]">
                                ฿{(item.unitPriceTHB * item.quantity).toLocaleString()}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-end justify-between gap-3 pt-1">
                        <div className="space-y-0.5">
                          <div className="text-xs text-[#CBD5E1]">{order.paymentMethod}</div>
                          {order.discountTHB > 0 && (
                            <div className="text-[11px] font-mono text-[#00e5ff]">
                              ส่วนลด -฿{order.discountTHB.toLocaleString()}
                            </div>
                          )}
                          {order.shippingFeeTHB === 0 ? (
                            <div className="text-[11px] text-[#00e5ff]/80">ค่าจัดส่ง ฟรี</div>
                          ) : (
                            <div className="text-[11px] font-mono text-[#CBD5E1]/80">
                              ค่าจัดส่ง +฿{order.shippingFeeTHB.toLocaleString()}
                            </div>
                          )}
                          <div className="text-base font-mono tabular-nums font-bold text-[#f0b940]">
                            ฿{total.toLocaleString()}
                          </div>
                          {order.slipUrl && isSafeSlipUrl(order.slipUrl) && (
                            <a
                              href={order.slipUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] text-[#00e5ff] hover:underline pt-0.5"
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span>ดูสลิปโอนเงิน</span>
                            </a>
                          )}
                        </div>

                        <div className="flex flex-col items-end gap-2">
                          {renderStatusActions(order)}
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setSelectedOrderForReceipt(order)}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#f0b940] text-[#091522] text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              <span>{orderHasPdf ? 'ดู / พิมพ์ใบเสร็จ (PDF)' : 'ดู / พิมพ์ใบเสร็จ'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingDeleteOrder(order)}
                              disabled={deletingOrderId === order.id}
                              aria-label={`ลบคำสั่งซื้อ #${order.id.replace(/^#+/, '')}`}
                              title="ลบรายการนี้"
                              className="inline-flex items-center justify-center w-8 h-8 rounded-md border border-[#d946ef]/45 bg-[#091522]/70 text-[#f0abfc] hover:bg-[#d946ef]/20 hover:border-[#d946ef] hover:text-white transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>

        {/* Dedicated Cancelled Category Section ("หมวดสินค้าที่ยกเลิก") */}
        {summary.cancelledCount > 0 && statusFilter !== 'cancelled' && (
          <section
            aria-label="หมวดสินค้าที่ยกเลิก"
            className="rounded-xl bg-[#132942] border border-[#d946ef]/45 overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[#d946ef]/25 bg-[#091522]/55 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <XCircle className="w-5 h-5 text-[#d946ef] shrink-0" />
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-white">
                    หมวดสินค้าที่ยกเลิก ({summary.cancelledCount} คำสั่งซื้อ · {summary.cancelledItemCount} ชิ้น)
                  </h2>
                  <p className="text-xs text-[#CBD5E1]">
                    สินค้าและรหัสคำสั่งซื้อที่ถูกยกเลิก จะถูกนำออกจากรายการหลักและแยกเก็บไว้ในหมวดนี้ถาวร
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setStatusFilter('cancelled')}
                className="px-3.5 py-1.5 rounded-md border border-[#d946ef]/60 bg-[#d946ef]/15 text-[#f5d0fe] text-xs font-semibold hover:bg-[#d946ef]/25 transition-colors cursor-pointer whitespace-nowrap"
              >
                เปิดดูเฉพาะหมวดสินค้าที่ยกเลิก
              </button>
            </div>

            <div className="divide-y divide-[#d946ef]/15">
              {summary.cancelledOrders.map((order) => {
                const isUpdating = Boolean(updatingOrderIds[order.id]);
                const total = calcOrderTotal(order);
                return (
                  <div
                    key={`cancelled-${order.id}`}
                    className="p-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-[#091522]/35 transition-colors"
                  >
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-bold text-[#f5d0fe]">
                          #{order.id.replace(/^#/, '')}
                        </span>
                        <span className="text-xs text-[#CBD5E1]">· {order.customerName}</span>
                        <span className="text-xs font-mono text-[#94a3b8]">({order.customerPhone})</span>
                        {order.updatedAt && !Number.isNaN(Date.parse(order.updatedAt)) && (
                          <span className="text-[11px] font-mono text-[#d946ef]/90">
                            ยกเลิกเมื่อ{' '}
                            {new Date(order.updatedAt).toLocaleTimeString('th-TH', {
                              hour: '2-digit',
                              minute: '2-digit',
                              second: '2-digit',
                            })}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {order.items.map((item, idx) => (
                          <div
                            key={`cancelled-item-${order.id}-${item.sku}-${idx}`}
                            className="px-2.5 py-1 rounded bg-[#091522] border border-[#d946ef]/30 text-xs flex items-center gap-2"
                          >
                            <span className="font-mono text-[#f0b940] font-semibold">
                              [{item.sku}]
                            </span>
                            <span className="text-white/90">{item.name}</span>
                            {item.option && (
                              <span className="text-[#00e5ff] text-[11px]">({item.option})</span>
                            )}
                            <span className="font-mono text-[#CBD5E1]">
                              x{item.quantity} · ฿{(item.unitPriceTHB * item.quantity).toLocaleString()}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <span className="font-mono text-sm font-bold text-[#d946ef] mr-2">
                        ฿{total.toLocaleString()}
                      </span>
                      <button
                        type="button"
                        disabled={isUpdating}
                        onClick={() =>
                          handleUpdateOrderStatus(order.id, {
                            fulfillmentStatus: 'pending',
                            paymentStatus: 'pending',
                            orderStatusText: 'รอดำเนินการ',
                          })
                        }
                        className="px-3 py-1.5 rounded-md border border-[#00e5ff]/50 bg-[#00e5ff]/10 text-[#00e5ff] text-xs font-semibold hover:bg-[#00e5ff]/20 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                      >
                        กู้คืนเป็นรอดำเนินการ
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedOrderForReceipt(order)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-[#f0b940]/45 text-[#f0b940] text-xs font-semibold hover:bg-[#f0b940]/15 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>ดูใบเสร็จ</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingDeleteOrder(order)}
                        disabled={deletingOrderId === order.id}
                        aria-label={`ลบคำสั่งซื้อ #${order.id.replace(/^#+/, '')}`}
                        title="ลบรายการนี้"
                        className="inline-flex items-center justify-center w-8 h-8 rounded-md border border-[#d946ef]/45 bg-[#091522]/70 text-[#f0abfc] hover:bg-[#d946ef]/20 hover:border-[#d946ef] hover:text-white transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="no-print bg-[#060f19]">
        <div className="h-[2px] w-full rgb-hairline-top opacity-75" />
        <div className="py-6 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-[#CBD5E1]">
          <div>
            <span className="font-semibold text-white">{STORE_IDENTITY.name}</span> · {STORE_IDENTITY.location}
          </div>
          <div className="flex items-center gap-4">
            <span>LINE: {STORE_IDENTITY.lineId}</span>
            <span>โทร: {STORE_IDENTITY.phones[0]}</span>
            <a
              href={STORE_IDENTITY.website}
              target="_blank"
              rel="noreferrer"
              className="text-[#00e5ff] hover:underline"
            >
              gg-six-sepia.vercel.app
            </a>
          </div>
        </div>
      </footer>

      {/* A4 Receipt Preview & PDF / Print Modal */}
      <ReceiptModal
        order={selectedOrderForReceipt}
        onClose={() => setSelectedOrderForReceipt(null)}
        onMarkAsPaid={handleMarkAsPaid}
      />

      {/* Create New Order Modal */}
      <CreateOrderModal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        onCreateOrder={handleCreateOrder}
        nextSequenceNumber={
          Math.max(
            90,
            ...orders.map((o) => {
              const tail = Number(o.id.split('-').pop());
              return Number.isFinite(tail) && tail >= 1000 ? tail - 1000 + 1 : 90;
            }),
          ) + 1
        }
      />
      {/* Status Update Confirmation Toast (Never uses window.alert) */}
      {toastAlert && (
        <div
          key={toastAlert.id}
          role="status"
          aria-live="polite"
          className={`no-print fixed bottom-5 right-5 z-50 max-w-sm w-[calc(100vw-2.5rem)] rounded-xl bg-[#132942] border shadow-2xl p-4 flex items-start gap-3 transition-all ${
            toastAlert.tone === 'success'
              ? 'border-[#10b981] shadow-[0_8px_30px_rgba(16,185,129,0.28)]'
              : 'border-[#d946ef] shadow-[0_8px_30px_rgba(217,70,239,0.28)]'
          }`}
        >
          {toastAlert.tone === 'success' ? (
            <CheckCircle2 className="w-5 h-5 text-[#10b981] shrink-0 mt-0.5" />
          ) : (
            <XCircle className="w-5 h-5 text-[#d946ef] shrink-0 mt-0.5" />
          )}
          <div className="flex-1 min-w-0 space-y-0.5">
            <div className="text-xs sm:text-sm font-bold text-white">{toastAlert.title}</div>
            <div className="text-xs text-[#CBD5E1] leading-relaxed">{toastAlert.message}</div>
          </div>
          <button
            type="button"
            onClick={() => setToastAlert(null)}
            aria-label="ปิดการแจ้งเตือน"
            className="text-[#CBD5E1] hover:text-white cursor-pointer shrink-0 p-0.5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Manual Single-Order Delete Confirmation Dialog */}
      {pendingDeleteOrder && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-order-dialog-title"
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-md rounded-xl bg-[#132942] border border-[#d946ef]/60 shadow-2xl p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <XCircle className="w-5 h-5 text-[#d946ef] shrink-0" />
                <h3 id="delete-order-dialog-title" className="text-base font-bold text-white">
                  ยืนยันลบคำสั่งซื้อออกจากประวัติ
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPendingDeleteOrder(null)}
                aria-label="ปิดหน้าต่างยืนยัน"
                className="text-[#CBD5E1] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-lg bg-[#091522] border border-[#f0b940]/25 space-y-1 text-xs">
              <div className="font-mono font-bold text-[#f0b940]">
                รหัสคำสั่งซื้อ: #{pendingDeleteOrder.id.replace(/^#+/, '')}
              </div>
              <div className="text-white font-medium">{pendingDeleteOrder.customerName}</div>
              <div className="text-[#CBD5E1]">
                ยอดรวม ฿{calcOrderTotal(pendingDeleteOrder).toLocaleString()} ·{' '}
                {pendingDeleteOrder.items.length} รายการสินค้า
              </div>
            </div>

            <p className="text-xs text-[#CBD5E1] leading-relaxed">
              ระบบจะลบเฉพาะรายการคำสั่งซื้อนี้ตามที่คุณเลือก (ประวัติคำสั่งซื้ออื่นของลูกค้าทั้งหมดยังคงถูกเก็บไว้ถาวรทั้งในคอมพิวเตอร์และโทรศัพท์)
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setPendingDeleteOrder(null)}
                className="px-4 py-2 rounded-md border border-[#CBD5E1]/30 text-xs font-medium text-[#CBD5E1] hover:text-white cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteOrder}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#d946ef] text-white text-xs font-bold hover:bg-[#c026d3] transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>ยืนยันลบรายการนี้</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
