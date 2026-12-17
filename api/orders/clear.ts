import {
  applyCorsHeaders,
  sendJson,
  type VercelRequest,
  type VercelResponse,
} from '../_lib/orderCore.ts';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyCorsHeaders(req, res, 'OPTIONS');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  sendJson(res, 405, {
    success: false,
    ok: false,
    error: 'ไม่อนุญาตให้ลบหรือล้างประวัติคำสั่งซื้อ ระบบเก็บประวัติการสั่งซื้อทั้งหมดไว้แบบถาวร',
  });
}
