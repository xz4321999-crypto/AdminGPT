import {
  MAX_PDF_BYTES,
  MAX_REQUEST_BYTES,
  applyCorsHeaders,
  cleanText,
  decodeBase64Pdf,
  extractBase64PdfFromObject,
  extractConnectionKey,
  extractPdfUrlFromObject,
  fetchAllowlistedPdfUrl,
  getHeader,
  isAuthConfigured,
  isPdfBuffer,
  isSameHostOrigin,
  isSameOriginAdminBrowser,
  isSupabaseConfigured,
  normalizeIncomingOrder,
  parseRequestBody,
  readOrders,
  saveOrderPdf,
  saveOrderToHistory,
  sendJson,
  verifyConnectionKey,
  type VercelRequest,
  type VercelResponse,
} from './_lib/orderCore.ts';
import {handlePdfImportRequest} from './orders/import-pdf.ts';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const origin = applyCorsHeaders(req, res, 'GET, POST, PATCH, OPTIONS');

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

    // Direct binary/multipart PDF uploads (application/pdf or multipart/form-data)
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

    const extractedPdfBase64 = extractBase64PdfFromObject(bodyRecord);
    const extractedPdfUrl = extractedPdfBase64 ? null : extractPdfUrlFromObject(bodyRecord);
    const structuredOrder = normalizeIncomingOrder(body, origin);

    // If payload only carries a PDF without structured order fields, extract via Gemini
    if (!structuredOrder && (extractedPdfBase64 || extractedPdfUrl)) {
      await handlePdfImportRequest(req, res, body);
      return;
    }

    const explicitKeyHeader =
      getHeader(req, 'x-webhook-secret') ||
      getHeader(req, 'x-connection-key') ||
      getHeader(req, 'authorization');

    const isSameOriginManualCreate =
      isSameHostOrigin(req) &&
      !explicitKeyHeader &&
      bodyRecord.source !== 'gg-six-sepia.vercel.app' &&
      bodyRecord.sourceStore !== 'gg-six-sepia.vercel.app' &&
      bodyRecord.requireConnectionKey !== true;

    if (!isSameOriginManualCreate) {
      const providedKey = extractConnectionKey(req, body);
      if (!isAuthConfigured() || !verifyConnectionKey(providedKey)) {
        sendJson(res, 401, {
          success: false,
          ok: false,
          error: 'Unauthorized: รหัสเชื่อมต่อหรือ x-webhook-secret ไม่ถูกต้อง',
        });
        return;
      }
    }

    if (!structuredOrder) {
      sendJson(res, 400, {
        success: false,
        ok: false,
        error: 'ข้อมูลคำสั่งซื้อไม่ครบถ้วน (ต้องระบุ customer และ items อย่างน้อย 1 รายการ)',
      });
      return;
    }

    let finalOrder = structuredOrder;
    if (extractedPdfBase64 || extractedPdfUrl) {
      let pdfBuffer: Buffer | null = null;
      const pdfName = cleanText(
        extractedPdfBase64?.fileName ?? extractedPdfUrl?.fileName,
        120,
        `${structuredOrder.id}.pdf`,
      );
      if (extractedPdfBase64) {
        pdfBuffer = decodeBase64Pdf(extractedPdfBase64.base64);
      } else if (extractedPdfUrl) {
        pdfBuffer = await fetchAllowlistedPdfUrl(extractedPdfUrl.url);
      }
      if (pdfBuffer && pdfBuffer.length <= MAX_PDF_BYTES && isPdfBuffer(pdfBuffer)) {
        const pdfMeta = await saveOrderPdf(structuredOrder.id, pdfBuffer, pdfName);
        finalOrder = {
          ...structuredOrder,
          ...pdfMeta,
        };
      }
    }

    try {
      await saveOrderToHistory(finalOrder);
      sendJson(res, 200, {
        success: true,
        orderId: finalOrder.id,
        ok: true,
        order_code: finalOrder.id,
        order: finalOrder,
        storage: isSupabaseConfigured() ? 'supabase' : 'local',
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'ไม่สามารถบันทึกคำสั่งซื้อลงฐานข้อมูลได้';
      sendJson(res, 500, {success: false, ok: false, error: message});
    }
    return;
  }

  sendJson(res, 405, {ok: false, error: 'Method Not Allowed'});
}
