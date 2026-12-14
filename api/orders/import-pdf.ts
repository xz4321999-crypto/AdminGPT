import {
  MAX_PDF_BYTES,
  MAX_REQUEST_BYTES,
  STOREFRONT_ORIGIN,
  applyCorsHeaders,
  cleanText,
  decodeBase64Pdf,
  extractBase64PdfFromObject,
  extractConnectionKey,
  extractPdfUrlFromObject,
  fetchAllowlistedPdfUrl,
  getHeader,
  isAuthConfigured,
  isSameHostOrigin,
  parseMultipartPdf,
  parseRequestBody,
  readRequestBuffer,
  saveOrderPdf,
  saveOrderToHistory,
  sendJson,
  verifyConnectionKey,
  type VercelRequest,
  type VercelResponse,
} from '../_lib/orderCore.ts';
import {PdfExtractionError, extractOrderFromPdf} from '../_lib/pdfExtractor.ts';

export async function handlePdfImportRequest(
  req: VercelRequest,
  res: VercelResponse,
  preParsedJsonBody?: unknown,
): Promise<void> {
  const origin = applyCorsHeaders(req, res, 'POST, OPTIONS');
  const contentType = getHeader(req, 'content-type').toLowerCase();

  let pdfBuffer: Buffer | null = null;
  let pdfUrlToFetch: string | null = null;
  let fileName = 'order.pdf';
  let bodyRecord: Record<string, unknown> = {};
  let explicitKeyFromPayload = '';

  if (contentType.includes('application/pdf')) {
    try {
      pdfBuffer = await readRequestBuffer(req, MAX_PDF_BYTES);
    } catch {
      sendJson(res, 413, {ok: false, error: 'ไฟล์ PDF มีขนาดใหญ่เกิน 5 MB'});
      return;
    }
    const disposition = getHeader(req, 'content-disposition');
    const match = disposition.match(/filename="?([^";]+)"?/i);
    if (match?.[1]) {
      fileName = cleanText(match[1], 120, 'order.pdf');
    } else if (typeof req.query?.fileName === 'string') {
      fileName = cleanText(req.query.fileName, 120, 'order.pdf');
    }
  } else if (contentType.includes('multipart/form-data')) {
    let rawBuf: Buffer;
    try {
      rawBuf = await readRequestBuffer(req, MAX_REQUEST_BYTES);
    } catch {
      sendJson(res, 413, {ok: false, error: 'ไฟล์ PDF ที่ส่งมามีขนาดใหญ่เกินกำหนด'});
      return;
    }
    const parsedMultipart = parseMultipartPdf(rawBuf, getHeader(req, 'content-type'));
    if (!parsedMultipart) {
      sendJson(res, 400, {ok: false, error: 'ไม่พบไฟล์ PDF ในคำขอ multipart/form-data'});
      return;
    }
    pdfBuffer = parsedMultipart.pdfBuffer;
    fileName = parsedMultipart.fileName;
    bodyRecord = parsedMultipart.fields;
    explicitKeyFromPayload = parsedMultipart.fields.connectionKey || '';
  } else {
    let jsonBody = preParsedJsonBody;
    if (jsonBody === undefined) {
      try {
        jsonBody = await parseRequestBody(req, MAX_REQUEST_BYTES);
      } catch (err) {
        const isLarge = err instanceof Error && err.message.includes('large');
        sendJson(res, isLarge ? 413 : 400, {
          ok: false,
          error: isLarge ? 'ไฟล์ PDF มีขนาดใหญ่เกินกำหนด' : 'รูปแบบข้อมูล JSON ไม่ถูกต้อง',
        });
        return;
      }
    }

    if (!jsonBody || typeof jsonBody !== 'object') {
      sendJson(res, 400, {ok: false, error: 'รูปแบบข้อมูลไม่ถูกต้อง'});
      return;
    }

    bodyRecord = jsonBody as Record<string, unknown>;
    explicitKeyFromPayload =
      typeof bodyRecord.connectionKey === 'string' ? bodyRecord.connectionKey : '';

    const extracted = extractBase64PdfFromObject(bodyRecord);
    if (extracted) {
      pdfBuffer = decodeBase64Pdf(extracted.base64);
      if (!pdfBuffer) {
        sendJson(res, 400, {ok: false, error: 'ข้อมูล Base64 ของไฟล์ PDF ไม่ถูกต้อง'});
        return;
      }
      fileName = cleanText(extracted.fileName ?? bodyRecord.fileName, 120, 'order.pdf');
    } else {
      const urlCandidate = extractPdfUrlFromObject(bodyRecord);
      if (!urlCandidate) {
        sendJson(res, 400, {
          ok: false,
          error:
            'ไม่พบข้อมูลไฟล์ PDF (รองรับ pdfBase64, fileBase64, pdfUrl, application/pdf หรือ multipart/form-data)',
        });
        return;
      }
      pdfUrlToFetch = urlCandidate.url;
      fileName = cleanText(urlCandidate.fileName ?? bodyRecord.fileName, 120, 'order.pdf');
    }
  }

  const isSameOriginAdminUpload =
    isSameHostOrigin(req) &&
    bodyRecord.source !== 'gg-six-sepia.vercel.app' &&
    bodyRecord.requireConnectionKey !== true;

  if (!isSameOriginAdminUpload) {
    if (!isAuthConfigured()) {
      sendJson(res, 403, {
        ok: false,
        error:
          'ยังไม่ได้ตั้งค่า ADMIN_CONNECTION_KEY บน Environment Variables หรือตั้งค่ารหัสเชื่อมต่อ',
      });
      return;
    }

    const providedKey = explicitKeyFromPayload || extractConnectionKey(req, bodyRecord);
    if (!verifyConnectionKey(providedKey)) {
      sendJson(res, 401, {
        ok: false,
        error: 'รหัสเชื่อมต่อไม่ถูกต้อง ระบบปฏิเสธการรับไฟล์ PDF',
      });
      return;
    }
  }

  if (!pdfBuffer && pdfUrlToFetch) {
    pdfBuffer = await fetchAllowlistedPdfUrl(pdfUrlToFetch);
    if (!pdfBuffer) {
      sendJson(res, 400, {
        ok: false,
        error: 'ไม่สามารถดาวน์โหลดไฟล์ PDF จาก URL ที่ส่งมาได้ หรือโฮสต์ไม่ได้รับอนุญาต',
      });
      return;
    }
  }

  if (!pdfBuffer) {
    sendJson(res, 400, {ok: false, error: 'ไม่พบข้อมูลไฟล์ PDF'});
    return;
  }

  try {
    const extractedOrder = await extractOrderFromPdf({
      pdfBuffer,
      fileName,
      source: cleanText(bodyRecord.source, 100, STOREFRONT_ORIGIN.replace(/^https?:\/\//, '')),
      originHeader: origin,
      overrides: {
        id: cleanText(bodyRecord.id ?? bodyRecord.orderId ?? bodyRecord.order_code, 40) || undefined,
        trackingCode: cleanText(bodyRecord.trackingCode ?? bodyRecord.tracking_code, 40) || undefined,
        paymentStatus: cleanText(bodyRecord.paymentStatus ?? bodyRecord.payment_status, 40) || undefined,
        notes: cleanText(bodyRecord.notes, 300) || undefined,
      },
    });

    const pdfMeta = await saveOrderPdf(extractedOrder.id, pdfBuffer, fileName);
    const order = {
      ...extractedOrder,
      ...pdfMeta,
    };

    await saveOrderToHistory(order);
    sendJson(res, 201, {
      ok: true,
      order_code: order.id,
      order,
      extractedFromPdf: true,
      fileName,
    });
  } catch (err) {
    if (err instanceof PdfExtractionError) {
      sendJson(res, err.statusCode, {
        ok: false,
        code: err.code,
        error: err.message,
      });
      return;
    }
    const message =
      err instanceof Error ? err.message : 'เกิดข้อผิดพลาดระหว่างแปลงข้อมูลจากไฟล์ PDF';
    sendJson(res, 500, {
      ok: false,
      error: message,
    });
  }
}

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

  await handlePdfImportRequest(req, res);
}
