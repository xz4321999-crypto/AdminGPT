import {
  applyCorsHeaders,
  cleanText,
  extractConnectionKey,
  isAuthConfigured,
  isSameOriginAdminBrowser,
  readOrderPdf,
  sendJson,
  verifyConnectionKey,
  type VercelRequest,
  type VercelResponse,
} from '../_lib/orderCore.ts';

function getOrderCodeParam(req: VercelRequest): string {
  const raw = req.query?.order_code ?? req.query?.orderCode ?? req.query?.id;
  if (typeof raw === 'string' && raw.trim()) {
    return cleanText(raw, 60).replace(/^#/, '');
  }
  if (Array.isArray(raw) && typeof raw[0] === 'string') {
    return cleanText(raw[0], 60).replace(/^#/, '');
  }
  if (req.url) {
    try {
      const parsed = new URL(req.url, 'http://localhost');
      const val =
        parsed.searchParams.get('order_code') ??
        parsed.searchParams.get('orderCode') ??
        parsed.searchParams.get('id');
      if (val) return cleanText(val, 60).replace(/^#/, '');
    } catch {
      // Ignore malformed URL
    }
  }
  return '';
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyCorsHeaders(req, res, 'GET, OPTIONS');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'GET') {
    sendJson(res, 405, {ok: false, error: 'Method Not Allowed'});
    return;
  }

  const providedKey = extractConnectionKey(req);
  const hasExplicitKey = Boolean(providedKey);
  const sameOriginAdmin = isSameOriginAdminBrowser(req);

  if (hasExplicitKey) {
    if (!verifyConnectionKey(providedKey)) {
      sendJson(res, 401, {ok: false, error: 'รหัสเชื่อมต่อไม่ถูกต้อง'});
      return;
    }
  } else if (!sameOriginAdmin) {
    if (!isAuthConfigured()) {
      sendJson(res, 403, {ok: false, error: 'ยังไม่ได้ตั้งค่า ADMIN_CONNECTION_KEY'});
      return;
    }
    sendJson(res, 401, {ok: false, error: 'กรุณาระบุ Header x-connection-key ให้ถูกต้อง'});
    return;
  }

  const orderCode = getOrderCodeParam(req);
  if (!orderCode) {
    sendJson(res, 400, {ok: false, error: 'กรุณาระบุ order_code'});
    return;
  }

  const found = await readOrderPdf(orderCode);
  if (!found) {
    sendJson(res, 404, {ok: false, error: `ไม่พบไฟล์ PDF สำหรับคำสั่งซื้อ ${orderCode}`});
    return;
  }

  const safeAsciiName = found.fileName.replace(/[^a-zA-Z0-9._-]/g, '_') || `${orderCode}.pdf`;
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${safeAsciiName}"`);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('Content-Length', String(found.buffer.length));
  res.end(found.buffer);
}
