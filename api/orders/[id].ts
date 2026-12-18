import {
  applyCorsHeaders,
  deleteOrderByIdOrCode,
  extractConnectionKey,
  getOrderByCode,
  isSameHostOrigin,
  isSameOriginAdminBrowser,
  normalizeOrderLookupCode,
  parseRequestBody,
  sendJson,
  verifyConnectionKey,
  type VercelRequest,
  type VercelResponse,
} from '../_lib/orderCore.ts';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyCorsHeaders(req, res, 'GET, PATCH, DELETE, OPTIONS');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'GET' && req.method !== 'DELETE' && req.method !== 'PATCH') {
    sendJson(res, 405, {ok: false, error: 'Method Not Allowed'});
    return;
  }

  const headerKey = extractConnectionKey(req);
  if (headerKey && !verifyConnectionKey(headerKey)) {
    sendJson(res, 401, {
      ok: false,
      error: 'Unauthorized: รหัสเชื่อมต่อหรือ x-webhook-secret ไม่ถูกต้อง',
    });
    return;
  }

  let body: unknown = {};
  if (req.method === 'DELETE' || req.method === 'PATCH') {
    try {
      body = await parseRequestBody(req);
    } catch {
      if (req.method === 'DELETE') {
        body = {};
      } else {
        sendJson(res, 400, {ok: false, error: 'รูปแบบข้อมูล JSON ไม่ถูกต้อง'});
        return;
      }
    }
  }

  const provided = headerKey || extractConnectionKey(req, body);
  if (provided && !verifyConnectionKey(provided)) {
    sendJson(res, 401, {
      ok: false,
      error: 'Unauthorized: รหัสเชื่อมต่อหรือ x-webhook-secret ไม่ถูกต้อง',
    });
    return;
  }

  if (req.method === 'DELETE' || req.method === 'PATCH') {
    const sameOriginAdmin = isSameOriginAdminBrowser(req) || isSameHostOrigin(req);
    if (!sameOriginAdmin && !provided) {
      sendJson(res, 401, {
        ok: false,
        error: 'Unauthorized: กรุณาระบุ header x-webhook-secret หรือ x-connection-key ให้ถูกต้อง',
      });
      return;
    }
  }

  const rec = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const rawId =
    req.query?.id ??
    req.query?.order_code ??
    req.query?.orderCode ??
    rec.order_id ??
    rec.orderId ??
    rec.order_code;
  const idValue = Array.isArray(rawId) ? rawId[0] : rawId;
  const targetId = normalizeOrderLookupCode(idValue);

  if (!targetId) {
    sendJson(res, 400, {ok: false, error: 'กรุณาระบุรหัสคำสั่งซื้อ'});
    return;
  }

  if (req.method === 'GET') {
    try {
      const order = await getOrderByCode(targetId);
      if (!order) {
        sendJson(res, 404, {
          ok: false,
          order_code: targetId,
          error: `ไม่พบคำสั่งซื้อ รหัสคำสั่งซื้อ: #${targetId}`,
        });
        return;
      }
      sendJson(res, 200, {ok: true, order});
    } catch (err) {
      const message = err instanceof Error ? err.message : 'ไม่สามารถดึงข้อมูลคำสั่งซื้อได้';
      sendJson(res, 500, {ok: false, error: message});
    }
    return;
  }

  if (req.method === 'PATCH' && rec.action !== 'delete' && rec.deleted !== true && rec.deleted !== 'true') {
    sendJson(res, 400, {ok: false, error: 'สำหรับการอัปเดตสถานะกรุณาใช้ /api/orders/[id]/status หรือส่ง action: "delete"'});
    return;
  }

  try {
    const result = await deleteOrderByIdOrCode(targetId);
    sendJson(res, 200, {
      ok: true,
      success: true,
      deleted: true,
      orderId: result.deletedId,
      deletedId: result.deletedId,
      removedFromStore: result.removedFromStore,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'ไม่สามารถลบคำสั่งซื้อได้';
    sendJson(res, 500, {ok: false, error: message});
  }
}
