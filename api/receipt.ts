import {
  STORE_PUBLIC_IDENTITY,
  cleanText,
  computeOrderTotal,
  getOrderByCode,
  isSupabaseConfigured,
  normalizeOrderLookupCode,
  sendJson,
  type VercelRequest,
  type VercelResponse,
} from './_lib/orderCore.ts';

function extractOrderCodeQuery(req: VercelRequest): string {
  const query = req.query;
  const rawCandidate = query?.order_code ?? query?.orderCode ?? query?.id ?? query?.orderId;
  if (typeof rawCandidate === 'string' && rawCandidate.trim()) {
    return normalizeOrderLookupCode(rawCandidate);
  }
  if (Array.isArray(rawCandidate) && typeof rawCandidate[0] === 'string') {
    return normalizeOrderLookupCode(rawCandidate[0]);
  }

  if (req.url) {
    try {
      const parsed = new URL(req.url, 'http://localhost');
      const urlCandidate =
        parsed.searchParams.get('order_code') ??
        parsed.searchParams.get('orderCode') ??
        parsed.searchParams.get('id') ??
        parsed.searchParams.get('orderId');
      if (urlCandidate) {
        return normalizeOrderLookupCode(urlCandidate);
      }
    } catch {
      // Ignore invalid URL
    }
  }
  return '';
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  // Open CORS so storefront (https://gg-six-sepia.vercel.app/) and Admin clients can view receipts
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, x-connection-key, x-webhook-secret, Authorization',
  );

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'GET') {
    sendJson(res, 405, {ok: false, error: 'Method Not Allowed'});
    return;
  }

  const orderCode = extractOrderCodeQuery(req);
  if (!orderCode) {
    sendJson(res, 400, {
      ok: false,
      error: 'กรุณาระบุพารามิเตอร์ order_code เช่น /api/receipt?order_code=GP-1234',
    });
    return;
  }

  try {
    const order = await getOrderByCode(orderCode);
    if (!order) {
      sendJson(res, 404, {
        ok: false,
        order_code: orderCode,
        error: `ไม่พบข้อมูลคำสั่งซื้อ รหัสคำสั่งซื้อ: #${orderCode} — กรุณาตรวจสอบรหัสคำสั่งซื้อใหม่อีกครั้ง`,
      });
      return;
    }

    const subtotal = order.items.reduce(
      (sum, item) => sum + item.quantity * item.unitPriceTHB,
      0,
    );
    const totalAmount = computeOrderTotal(order);

    sendJson(res, 200, {
      ok: true,
      order_code: order.id,
      storage: isSupabaseConfigured() ? 'supabase' : 'local',
      store: STORE_PUBLIC_IDENTITY,
      receipt: {
        order_code: order.id,
        receipt_number: order.receiptNumber,
        tracking_code: order.trackingCode ?? null,
        customer_name: order.customerName,
        phone: order.customerPhone,
        address: order.shippingAddress,
        shipping_method: order.shippingMethod,
        payment_method: order.paymentMethod,
        payment_status: order.paymentStatus,
        fulfillment_status: order.fulfillmentStatus ?? null,
        order_status_text: order.orderStatusText ?? null,
        slip_url: order.slipUrl ?? null,
        has_pdf: Boolean(order.hasPdf || order.pdfUrl || order.pdfDataUrl),
        pdf_url: order.pdfUrl ?? null,
        items: order.items,
        subtotal,
        discount_thb: order.discountTHB,
        shipping_fee_thb: order.shippingFeeTHB,
        total_amount: totalAmount,
        order_date: order.orderDate,
        receipt_date: order.receiptDate,
        created_at: order.createdAt ?? null,
        updated_at: order.updatedAt ?? null,
      },
      order,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'ไม่สามารถดึงข้อมูลใบเสร็จจากฐานข้อมูลได้';
    sendJson(res, 500, {ok: false, error: message});
  }
}
