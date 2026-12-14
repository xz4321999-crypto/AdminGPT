import {
  MAX_REQUEST_BYTES,
  applyCorsHeaders,
  extractBase64PdfFromObject,
  extractConnectionKey,
  extractPdfUrlFromObject,
  getHeader,
  isAuthConfigured,
  isSameHostOrigin,
  isSameOriginAdminBrowser,
  isSupabaseConfigured,
  normalizeIncomingOrder,
  parseRequestBody,
  readOrders,
  saveOrderToHistory,
  sendJson,
  verifyConnectionKey,
  type VercelRequest,
  type VercelResponse,
} from './_lib/orderCore.ts';
import {handlePdfImportRequest} from './orders/import-pdf.ts';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const origin = applyCorsHeaders(req, res, 'GET, POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method === 'GET') {
    const providedKey = extractConnectionKey(req);
    const hasExplicitKey = Boolean(providedKey);
    const sameOriginAdmin = isSameOriginAdminBrowser(req);

    if (hasExplicitKey) {
      if (!verifyConnectionKey(providedKey)) {
        sendJson(res, 401, {
          ok: false,
          error: 'รหัสเชื่อมต่อไม่ถูกต้อง กรุณาระบุรหัสเชื่อมต่อให้ถูกต้อง',
        });
        return;
      }
    } else if (!sameOriginAdmin) {
      if (!isAuthConfigured()) {
        sendJson(res, 403, {
          ok: false,
          error: 'ยังไม่ได้ตั้งค่า ADMIN_CONNECTION_KEY หรือรหัสเชื่อมต่อ',
        });
        return;
      }
      sendJson(res, 401, {
        ok: false,
        error: 'กรุณาระบุ Header x-connection-key หรือ x-webhook-secret ให้ถูกต้อง',
      });
      return;
    }

    try {
      const orders = await readOrders();
      sendJson(res, 200, {
        ok: true,
        orders,
        storage: isSupabaseConfigured() ? 'supabase' : 'local',
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'ไม่สามารถอ่านรายการคำสั่งซื้อจากฐานข้อมูลได้';
      sendJson(res, 500, {ok: false, error: message});
    }
    return;
  }

  if (req.method === 'POST') {
    const contentType = getHeader(req, 'content-type').toLowerCase();

    // Direct PDF uploads (application/pdf or multipart/form-data)
    if (contentType.includes('application/pdf') || contentType.includes('multipart/form-data')) {
      await handlePdfImportRequest(req, res);
      return;
    }

    let body: unknown;
    try {
      body = await parseRequestBody(req, MAX_REQUEST_BYTES);
    } catch (err) {
      const isLarge = err instanceof Error && err.message.includes('large');
      sendJson(res, isLarge ? 413 : 400, {
        ok: false,
        error: isLarge ? 'ข้อมูลที่ส่งมามีขนาดใหญ่เกินกำหนด' : 'รูปแบบข้อมูล JSON ไม่ถูกต้อง',
      });
      return;
    }

    const bodyRecord =
      body && typeof body === 'object' ? (body as Record<string, unknown>) : {};

    // Auto-detect JSON payload carrying a PDF file (base64 or allowlisted pdfUrl)
    if (extractBase64PdfFromObject(bodyRecord) || extractPdfUrlFromObject(bodyRecord)) {
      await handlePdfImportRequest(req, res, body);
      return;
    }

    const isSameOriginManualCreate =
      isSameHostOrigin(req) &&
      bodyRecord.source !== 'gg-six-sepia.vercel.app' &&
      bodyRecord.requireConnectionKey !== true;

    if (!isSameOriginManualCreate) {
      if (!isAuthConfigured()) {
        sendJson(res, 403, {
          ok: false,
          error:
            'ยังไม่ได้ตั้งค่า ADMIN_CONNECTION_KEY บน Environment Variables หรือตั้งค่ารหัสเชื่อมต่อ',
        });
        return;
      }

      const providedKey = extractConnectionKey(req, body);
      if (!verifyConnectionKey(providedKey)) {
        sendJson(res, 401, {
          ok: false,
          error: 'รหัสเชื่อมต่อไม่ถูกต้อง ระบบปฏิเสธการรับคำสั่งซื้อ',
        });
        return;
      }
    }

    const order = normalizeIncomingOrder(body, origin);
    if (!order) {
      sendJson(res, 400, {
        ok: false,
        error: 'ข้อมูลคำสั่งซื้อไม่ครบถ้วน (ต้องระบุ customer_name และ items อย่างน้อย 1 รายการ)',
      });
      return;
    }

    try {
      await saveOrderToHistory(order);
      sendJson(res, 201, {
        ok: true,
        order_code: order.id,
        order,
        storage: isSupabaseConfigured() ? 'supabase' : 'local',
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'ไม่สามารถบันทึกคำสั่งซื้อลงฐานข้อมูลได้';
      sendJson(res, 500, {ok: false, error: message});
    }
    return;
  }

  sendJson(res, 405, {ok: false, error: 'Method Not Allowed'});
}
