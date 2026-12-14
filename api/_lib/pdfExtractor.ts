import {GoogleGenAI, ThinkingLevel, Type} from '@google/genai';
import {
  MAX_PDF_BYTES,
  cleanText,
  isPdfBuffer,
  normalizeIncomingOrder,
  toSafeNumber,
  type AdminOrder,
} from './orderCore.ts';

export class PdfExtractionError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode = 500, code = 'PDF_EXTRACTION_ERROR') {
    super(message);
    this.name = 'PdfExtractionError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

interface ExtractedPdfOrderRaw {
  id?: string;
  receiptNumber?: string;
  trackingCode?: string;
  orderDate?: string;
  receiptDate?: string;
  customerName?: string;
  customerPhone?: string;
  customerContact?: string;
  shippingAddress?: string;
  shippingMethod?: string;
  paymentMethod?: string;
  paymentStatus?: string;
  orderStatusText?: string;
  items?: Array<{
    sku?: string;
    name?: string;
    category?: string;
    quantity?: number;
    unitPriceTHB?: number;
  }>;
  discountTHB?: number;
  discountLabel?: string;
  shippingFeeTHB?: number;
  grandTotalTHB?: number;
  notes?: string;
}

const EXTRACTION_SYSTEM_INSTRUCTION = [
  'You are a strict order document extractor for GEAR PRO STORE (https://gg-six-sepia.vercel.app/).',
  'Read the attached Thai or English PDF receipt, invoice, order confirmation, or packing slip and extract every order field faithfully as written in the PDF.',
  'Never invent, guess, or fabricate customer names, phone numbers, addresses, tracking numbers, item names, SKUs, quantities, prices, or payment statuses that are not in the document.',
  'If the PDF combines name and phone such as "สมชาย ใจดี (0812345678)", separate customerName and customerPhone cleanly.',
  'If the PDF places delivery address inside parentheses of the shipping method such as "จัดส่งพัสดุทั่วไทย (123/4 ...)", put the address text in shippingAddress.',
  'For paymentStatus: return "paid" if the PDF says จ่ายเงินแล้ว / ชำระเงินแล้ว / ชำระแล้ว / โอนแล้ว / Paid; return "cancelled" if ยกเลิก / Cancelled; otherwise return "pending". Also preserve the exact Thai/English status wording in orderStatusText.',
  'For each product row in items, extract sku (if missing leave empty string), exact product name, category if present, integer quantity, and per-unit price in THB (if only row total is printed, divide row total by quantity).',
  'If shipping is stated as ฟรี / Free / 0 or subtotal - discount equals grandTotalTHB, set shippingFeeTHB to 0.',
].join(' ');

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getHttpStatusFromError(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const rec = err as Record<string, unknown>;
  if (typeof rec.status === 'number') return rec.status;
  if (typeof rec.statusCode === 'number') return rec.statusCode;
  if (typeof rec.code === 'number') return rec.code;
  return undefined;
}

function mapGeminiError(err: unknown): PdfExtractionError {
  if (err instanceof PdfExtractionError) return err;

  const status = getHttpStatusFromError(err);
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();

  if (
    status === 400 ||
    status === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('permission_denied') ||
    lower.includes('api key not valid')
  ) {
    return new PdfExtractionError(
      'GEMINI_API_KEY ไม่ถูกต้องหรือไม่มีสิทธิ์ใช้งาน กรุณาตรวจสอบคีย์ใน Settings > Secrets',
      502,
      'GEMINI_AUTH_ERROR',
    );
  }

  if (status === 429 || lower.includes('resource_exhausted') || lower.includes('quota')) {
    return new PdfExtractionError(
      'โควตาการใช้งาน Gemini API เต็มชั่วคราว กรุณารอสักครู่แล้วลองส่งไฟล์ PDF ใหม่อีกครั้ง',
      429,
      'GEMINI_QUOTA_EXCEEDED',
    );
  }

  if (status === 404 || lower.includes('not_found')) {
    return new PdfExtractionError(
      'ไม่พบโมเดลวิเคราะห์เอกสาร PDF ที่รองรับ กรุณาติดต่อผู้ดูแลระบบ',
      502,
      'GEMINI_MODEL_NOT_FOUND',
    );
  }

  return new PdfExtractionError(
    `ไม่สามารถอ่านข้อมูลจากไฟล์ PDF ได้: ${cleanText(msg, 180) || 'เกิดข้อผิดพลาดในการประมวลผล'}`,
    502,
    'GEMINI_UPSTREAM_ERROR',
  );
}

export interface ExtractOrderFromPdfOptions {
  pdfBuffer: Buffer;
  fileName?: string;
  source?: string;
  originHeader?: string;
  overrides?: {
    id?: string;
    trackingCode?: string;
    paymentStatus?: string;
    notes?: string;
  };
}

export async function extractOrderFromPdf(
  options: ExtractOrderFromPdfOptions,
): Promise<AdminOrder> {
  const {pdfBuffer, fileName = 'order.pdf', source, originHeader, overrides} = options;

  if (!pdfBuffer || pdfBuffer.length === 0) {
    throw new PdfExtractionError('ไม่พบข้อมูลไฟล์ PDF ที่ส่งมา', 400, 'EMPTY_PDF');
  }

  if (pdfBuffer.length > MAX_PDF_BYTES) {
    throw new PdfExtractionError(
      'ไฟล์ PDF มีขนาดเกิน 5 MB กรุณาลดขนาดไฟล์แล้วลองใหม่อีกครั้ง',
      413,
      'PDF_TOO_LARGE',
    );
  }

  if (!isPdfBuffer(pdfBuffer)) {
    throw new PdfExtractionError(
      'ไฟล์ที่ส่งมาไม่ใช่เอกสาร PDF ที่ถูกต้อง (ไม่พบส่วนหัว %PDF-)',
      400,
      'INVALID_PDF_FORMAT',
    );
  }

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new PdfExtractionError(
      'ยังไม่ได้ตั้งค่า GEMINI_API_KEY บนเซิร์ฟเวอร์ กรุณาเพิ่ม GEMINI_API_KEY ใน Settings > Secrets เพื่ออ่านข้อมูลจากไฟล์ PDF',
      500,
      'MISSING_GEMINI_API_KEY',
    );
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: 22000,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const base64Pdf = pdfBuffer.toString('base64');
  const safeFileName = cleanText(fileName, 120, 'order.pdf');

  const modelCandidates: Array<{model: string; thinkingLevel: ThinkingLevel}> = [
    {model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW},
    {model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.LOW},
    {model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL},
  ];

  let rawJsonText = '';
  let lastError: unknown;

  for (let attempt = 0; attempt < modelCandidates.length; attempt++) {
    const candidate = modelCandidates[attempt];
    try {
      const response = await ai.models.generateContent({
        model: candidate.model,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: 'application/pdf',
                data: base64Pdf,
              },
            },
            {
              text: `Extract the exact order and receipt information from this PDF document (${safeFileName}) for GEAR PRO STORE order history. Follow every field strictly from the PDF.`,
            },
          ],
        },
        config: {
          systemInstruction: EXTRACTION_SYSTEM_INSTRUCTION,
          thinkingConfig: {thinkingLevel: candidate.thinkingLevel},
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              id: {
                type: Type.STRING,
                description: 'Order ID or order number without leading # if present, else empty string.',
              },
              receiptNumber: {
                type: Type.STRING,
                description: 'Receipt or invoice number shown in PDF, else empty string.',
              },
              trackingCode: {
                type: Type.STRING,
                description: 'Tracking number shown in PDF (e.g. TH-911583), else empty string.',
              },
              orderDate: {
                type: Type.STRING,
                description: 'Order or payment date and time exactly as shown in PDF.',
              },
              receiptDate: {
                type: Type.STRING,
                description: 'Receipt issue date shown in PDF, else empty string.',
              },
              customerName: {
                type: Type.STRING,
                description: 'Customer or recipient full name from the PDF.',
              },
              customerPhone: {
                type: Type.STRING,
                description: 'Customer phone number from the PDF.',
              },
              customerContact: {
                type: Type.STRING,
                description: 'Customer email, LINE ID, or contact handle from the PDF, else empty string.',
              },
              shippingAddress: {
                type: Type.STRING,
                description: 'Full delivery address from the PDF.',
              },
              shippingMethod: {
                type: Type.STRING,
                description: 'Shipping or store pickup method from the PDF.',
              },
              paymentMethod: {
                type: Type.STRING,
                description: 'Payment method from the PDF (e.g. PromptPay QR Code, โอนผ่านธนาคาร, เงินสด).',
              },
              paymentStatus: {
                type: Type.STRING,
                description: 'Normalized status: "paid", "pending", or "cancelled".',
              },
              orderStatusText: {
                type: Type.STRING,
                description: 'Exact payment or order status text printed in the PDF.',
              },
              items: {
                type: Type.ARRAY,
                description: 'All purchased inventory line items printed in the PDF.',
                items: {
                  type: Type.OBJECT,
                  properties: {
                    sku: {type: Type.STRING, description: 'Product SKU/code if shown, else empty string.'},
                    name: {type: Type.STRING, description: 'Product name as printed in PDF.'},
                    category: {type: Type.STRING, description: 'Product category if shown, else empty string.'},
                    quantity: {type: Type.INTEGER, description: 'Purchased quantity.'},
                    unitPriceTHB: {type: Type.NUMBER, description: 'Unit price in THB.'},
                  },
                  required: ['name', 'quantity', 'unitPriceTHB'],
                },
              },
              discountTHB: {
                type: Type.NUMBER,
                description: 'Discount amount in THB (0 if none).',
              },
              discountLabel: {
                type: Type.STRING,
                description: 'Promo or discount description if shown, else empty string.',
              },
              shippingFeeTHB: {
                type: Type.NUMBER,
                description: 'Shipping fee in THB (0 if free or pickup).',
              },
              grandTotalTHB: {
                type: Type.NUMBER,
                description: 'Grand total printed in the PDF (0 if not printed).',
              },
              notes: {
                type: Type.STRING,
                description: 'Additional order notes or remarks from the PDF, else empty string.',
              },
            },
            required: ['customerName', 'items', 'paymentStatus'],
          },
        },
      });

      rawJsonText = (response.text ?? '').trim();
      lastError = undefined;
      break;
    } catch (err) {
      lastError = err;
      const status = getHttpStatusFromError(err);
      const errMsg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
      const isRetryable =
        status === 404 ||
        status === 429 ||
        status === 500 ||
        status === 502 ||
        status === 503 ||
        status === 504 ||
        errMsg.includes('deadline_exceeded') ||
        errMsg.includes('unavailable') ||
        errMsg.includes('timeout') ||
        errMsg.includes('abort') ||
        errMsg.includes('econnreset');
      if (isRetryable && attempt < modelCandidates.length - 1) {
        await sleep(300 * Math.pow(2, attempt));
        continue;
      }
      throw mapGeminiError(err);
    }
  }

  if (lastError) {
    throw mapGeminiError(lastError);
  }

  if (!rawJsonText) {
    throw new PdfExtractionError(
      'ไม่สามารถดึงข้อความคำสั่งซื้อจากไฟล์ PDF นี้ได้ กรุณาตรวจสอบว่าไฟล์ไม่ว่างเปล่า',
      422,
      'EMPTY_EXTRACTION_RESULT',
    );
  }

  let parsed: ExtractedPdfOrderRaw;
  try {
    parsed = JSON.parse(rawJsonText) as ExtractedPdfOrderRaw;
  } catch {
    throw new PdfExtractionError(
      'ข้อมูลที่อ่านได้จาก PDF ไม่สมบูรณ์ กรุณาลองส่งไฟล์ใหม่อีกครั้ง',
      422,
      'MALFORMED_EXTRACTION_JSON',
    );
  }

  const parsedItems = Array.isArray(parsed.items) ? parsed.items : [];
  const subtotal = parsedItems.reduce(
    (sum, item) =>
      sum +
      Math.max(1, Math.round(toSafeNumber(item.quantity, 1, 999, 1))) *
        toSafeNumber(item.unitPriceTHB, 0, 1_000_000, 0),
    0,
  );
  const discountTHB = toSafeNumber(parsed.discountTHB, 0, subtotal, 0);
  const grandTotalTHB = toSafeNumber(parsed.grandTotalTHB, 0, 10_000_000, 0);

  let inferredShippingFee =
    typeof parsed.shippingFeeTHB === 'number' && Number.isFinite(parsed.shippingFeeTHB)
      ? Math.max(0, parsed.shippingFeeTHB)
      : undefined;

  if (inferredShippingFee === undefined && grandTotalTHB > 0) {
    const diff = Math.round(grandTotalTHB - (subtotal - discountTHB));
    if (diff >= 0 && diff <= 10_000) {
      inferredShippingFee = diff;
    }
  }
  if (inferredShippingFee === undefined) {
    inferredShippingFee = 0;
  }

  const normalizedPayload: Record<string, unknown> = {
    ...parsed,
    ...(overrides?.id ? {id: overrides.id} : {}),
    ...(overrides?.trackingCode ? {trackingCode: overrides.trackingCode} : {}),
    ...(overrides?.paymentStatus ? {paymentStatus: overrides.paymentStatus} : {}),
    shippingFeeTHB: inferredShippingFee,
    ...(grandTotalTHB > 0 ? {totalAmount: grandTotalTHB} : {}),
    source: cleanText(source, 100, 'gg-six-sepia.vercel.app'),
    notes:
      cleanText(overrides?.notes, 300) ||
      cleanText(parsed.notes, 300) ||
      `นำเข้าข้อมูลจากไฟล์ PDF (${safeFileName})`,
  };

  const order = normalizeIncomingOrder(normalizedPayload, originHeader);
  if (!order) {
    throw new PdfExtractionError(
      'ไม่พบข้อมูลชื่อลูกค้าหรือรายการสินค้าในไฟล์ PDF กรุณาตรวจสอบไฟล์ที่อัปโหลด',
      422,
      'INCOMPLETE_PDF_ORDER_DATA',
    );
  }

  return order;
}
