import {
  applyCorsHeaders,
  clearAllOrdersInStore,
  extractConnectionKey,
  isSameOriginAdminBrowser,
  isSupabaseConfigured,
  sendJson,
  verifyConnectionKey,
  type VercelRequest,
  type VercelResponse,
} from '../_lib/orderCore.ts';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyCorsHeaders(req, res, 'POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, {ok: false, error: 'Method Not Allowed'});
    return;
  }

  const sameOriginAdmin = isSameOriginAdminBrowser(req);
  if (!sameOriginAdmin) {
    const provided = extractConnectionKey(req);
    if (!verifyConnectionKey(provided)) {
      sendJson(res, 401, {
        success: false,
        ok: false,
        error: 'Unauthorized: รหัสเชื่อมต่อไม่ถูกต้อง',
      });
      return;
    }
  }

  try {
    await clearAllOrdersInStore();
    sendJson(res, 200, {
      success: true,
      ok: true,
      cleared: true,
      orders: [],
      storage: isSupabaseConfigured() ? 'supabase' : 'local',
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'ไม่สามารถล้างประวัติคำสั่งซื้อได้';
    sendJson(res, 500, {success: false, ok: false, error: message});
  }
}
