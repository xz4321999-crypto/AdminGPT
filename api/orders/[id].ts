import {
  applyCorsHeaders,
  deleteOrderFromStore,
  extractConnectionKey,
  getOrderByCode,
  isSameHostOrigin,
  isSameOriginAdminBrowser,
  normalizeOrderLookupCode,
  sendJson,
  verifyConnectionKey,
  type VercelRequest,
  type VercelResponse,
} from '../_lib/orderCore.ts';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyCorsHeaders(req, res, 'GET, DELETE, OPTIONS');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'GET' && req.method !== 'DELETE') {
    sendJson(res, 405, {ok: false, error: 'Method Not Allowed'});
    return;
  }

  const provided = extractConnectionKey(req);
  if (provided && !verifyConnectionKey(provided)) {
    sendJson(res, 401, {ok: false, error: 'รหัสเชื่อมต่อไม่ถูกต้อง'});
    return;
  }

  if (req.method === 'DELETE') {
    const sameOriginAdmin = isSameOriginAdminBrowser(req) || isSameHostOrigin(req);
    if (!sameOriginAdmin && !provided) {
      sendJson(res, 401, {ok: false, error: 'รหัสเชื่อมต่อไม่ถูกต้อง'});
      return;
    }
  }

  const rawId = req.query?.id ?? req.query?.order_code ?? req.query?.orderCode;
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

  try {
    const result = await deleteOrderFromStore(targetId);
    sendJson(res, 200, {
      ok: true,
      success: true,
      deletedId: result.deletedId,
      removedFromStore: result.removedFromStore,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'ไม่สามารถลบคำสั่งซื้อได้';
    sendJson(res, 500, {ok: false, error: message});
  }
}
