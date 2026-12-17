import {
  applyCorsHeaders,
  cleanText,
  extractConnectionKey,
  getFulfillmentStatusLabel,
  isSameHostOrigin,
  normalizeFulfillmentStatus,
  normalizeIncomingOrder,
  normalizeOrderLookupCode,
  notifyStorefrontStatusWebhook,
  parseRequestBody,
  sendJson,
  updateOrderStatusInStore,
  verifyConnectionKey,
  type FulfillmentStatus,
  type PaymentStatus,
  type VercelRequest,
  type VercelResponse,
} from '../../_lib/orderCore.ts';

function isKnownFulfillmentInput(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  const s = val.trim().toLowerCase();
  return [
    'pending',
    'shipping',
    'shipped',
    'in_transit',
    'dispatched',
    'delivered',
    'completed',
    'cancelled',
    'canceled',
    'รอดำเนินการ',
    'รอตรวจสอบ',
    'กำลังจัดส่ง',
    'กำลังส่ง',
    'จัดส่งแล้ว',
    'จัดส่งสำเร็จ',
    'ส่งสำเร็จ',
    'รับสินค้าแล้ว',
    'ยกเลิก',
  ].some((token) => s === token || s.includes(token));
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyCorsHeaders(req, res, 'PATCH, OPTIONS');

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
    const provided = extractConnectionKey(req);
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

  const rec = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const rawId = req.query?.id ?? rec.order_id ?? rec.orderId ?? rec.order_code;
  const idValue = Array.isArray(rawId) ? rawId[0] : rawId;
  const targetId = normalizeOrderLookupCode(idValue);
  const rawPaymentStatus = rec.paymentStatus ?? rec.payment_status;
  const rawFulfillmentInput = rec.fulfillmentStatus ?? rec.fulfillment_status ?? rec.status;
  const rawStatusText = cleanText(rec.orderStatusText ?? rec.order_status_text, 100);
  const fallbackOrder = rec.orderSnapshot ? normalizeIncomingOrder(rec.orderSnapshot) ?? undefined : undefined;

  let paymentStatus: PaymentStatus | undefined;
  if (
    rawPaymentStatus === 'paid' ||
    rawPaymentStatus === 'pending' ||
    rawPaymentStatus === 'cancelled'
  ) {
    paymentStatus = rawPaymentStatus;
  } else if (
    typeof rec.status === 'string' &&
    (rec.status.trim().toLowerCase() === 'paid' || rec.status.includes('ชำระเงินแล้ว'))
  ) {
    paymentStatus = 'paid';
  }

  let fulfillmentStatus: FulfillmentStatus | undefined;
  if (isKnownFulfillmentInput(rawFulfillmentInput)) {
    fulfillmentStatus = normalizeFulfillmentStatus(rawFulfillmentInput);
  }

  if (!paymentStatus && !fulfillmentStatus) {
    sendJson(res, 400, {
      ok: false,
      error: 'สถานะคำสั่งซื้อไม่ถูกต้อง (รองรับ pending, shipping, delivered, cancelled, paid)',
    });
    return;
  }

  const orderStatusText =
    rawStatusText ||
    (fulfillmentStatus ? getFulfillmentStatusLabel(fulfillmentStatus) : undefined);

  const updatedAt = new Date().toISOString();

  try {
    const updatedOrder = await updateOrderStatusInStore(targetId, {
      ...(paymentStatus ? {paymentStatus} : {}),
      ...(fulfillmentStatus ? {fulfillmentStatus} : {}),
      ...(orderStatusText ? {orderStatusText} : {}),
      updatedAt,
      ...(fallbackOrder ? {fallbackOrder} : {}),
    });
    if (!updatedOrder) {
      sendJson(res, 404, {
        ok: false,
        order_code: targetId,
        error: `ไม่พบคำสั่งซื้อ รหัสคำสั่งซื้อ: #${targetId} — กรุณาตรวจสอบรหัสคำสั่งซื้อใหม่อีกครั้ง`,
      });
      return;
    }

    const effectiveFulfillment: FulfillmentStatus =
      updatedOrder.fulfillmentStatus ??
      (updatedOrder.paymentStatus === 'cancelled'
        ? 'cancelled'
        : updatedOrder.paymentStatus === 'paid'
          ? 'delivered'
          : 'pending');
    const effectiveStatus = updatedOrder.fulfillmentStatus || updatedOrder.paymentStatus;
    const effectiveLabel =
      updatedOrder.orderStatusText || getFulfillmentStatusLabel(effectiveFulfillment);
    const effectiveUpdatedAt = updatedOrder.updatedAt || updatedAt;

    const webhook = await notifyStorefrontStatusWebhook({
      order_id: updatedOrder.id,
      status: effectiveStatus,
      status_label: effectiveLabel,
      payment_status: updatedOrder.paymentStatus,
      fulfillment_status: updatedOrder.fulfillmentStatus,
      updated_at: effectiveUpdatedAt,
    });

    sendJson(res, 200, {
      success: true,
      ok: true,
      order_id: updatedOrder.id,
      orderId: updatedOrder.id,
      order_code: updatedOrder.id,
      status: effectiveStatus,
      statusLabel: effectiveLabel,
      updated_at: effectiveUpdatedAt,
      updatedAt: effectiveUpdatedAt,
      order: updatedOrder,
      webhook,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'ไม่สามารถอัปเดตสถานะคำสั่งซื้อได้';
    sendJson(res, 500, {ok: false, error: message});
  }
}
