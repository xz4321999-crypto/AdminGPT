import {
  applyCorsHeaders,
  extractConnectionKey,
  isSameHostOrigin,
  parseRequestBody,
  sendJson,
  updateOrderStatusInStore,
  verifyConnectionKey,
  type VercelRequest,
  type VercelResponse,
} from '../../_lib/orderCore.ts';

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

  const rawId = req.query?.id;
  const idValue = Array.isArray(rawId) ? rawId[0] : rawId;
  const targetId = typeof idValue === 'string' ? idValue.trim().slice(0, 60) : '';
  const nextStatus =
    body && typeof body === 'object' ? (body as Record<string, unknown>).paymentStatus : undefined;

  if (nextStatus !== 'paid' && nextStatus !== 'pending' && nextStatus !== 'cancelled') {
    sendJson(res, 400, {ok: false, error: 'สถานะการชำระเงินไม่ถูกต้อง'});
    return;
  }

  try {
    const updatedOrder = await updateOrderStatusInStore(targetId, nextStatus);
    if (!updatedOrder) {
      sendJson(res, 404, {ok: false, error: 'ไม่พบคำสั่งซื้อที่ระบุ'});
      return;
    }

    sendJson(res, 200, {ok: true, order_code: updatedOrder.id, order: updatedOrder});
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'ไม่สามารถอัปเดตสถานะการชำระเงินได้';
    sendJson(res, 500, {ok: false, error: message});
  }
}
