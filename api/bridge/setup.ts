import crypto from 'node:crypto';
import fs from 'node:fs';
import type {IncomingMessage, ServerResponse} from 'node:http';
import path from 'node:path';

interface StoredBridgeAuth {
  salt: string;
  hash: string;
  claimedAt: string;
}

type VercelRequest = IncomingMessage & {
  query?: Record<string, unknown>;
  body?: unknown;
};

type VercelResponse = ServerResponse & {
  status?: (code: number) => VercelResponse;
  json?: (data: unknown) => void;
};

const BRIDGE_AUTH_SYMBOL = Symbol.for('gearpro.bridgeAuth');

function resolveAuthFilePath(): string {
  if (process.env.VERCEL) {
    return path.resolve('/tmp', 'gearpro-bridge-auth.json');
  }
  const storageDir = path.resolve(process.cwd(), 'storage');
  return path.resolve(storageDir, 'bridge-auth.json');
}

function getHeader(req: IncomingMessage, name: string): string {
  const raw = req.headers[name.toLowerCase()];
  if (Array.isArray(raw)) return raw[0] ?? '';
  return typeof raw === 'string' ? raw : '';
}

function getEnvSecrets(): string[] {
  return [
    process.env.ADMIN_CONNECTION_KEY,
    process.env.ADMIN_WEBHOOK_SECRET,
    process.env.WEBHOOK_SECRET,
  ]
    .map((val) => (typeof val === 'string' ? val.trim() : ''))
    .filter(Boolean);
}

function readBridgeAuth(): StoredBridgeAuth | null {
  const cached = (globalThis as Record<symbol, StoredBridgeAuth | undefined>)[BRIDGE_AUTH_SYMBOL];
  if (cached && typeof cached.salt === 'string' && typeof cached.hash === 'string') {
    return cached;
  }

  const filePath = resolveAuthFilePath();
  try {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoredBridgeAuth>;
      if (typeof parsed.salt === 'string' && typeof parsed.hash === 'string') {
        const auth: StoredBridgeAuth = {
          salt: parsed.salt,
          hash: parsed.hash,
          claimedAt: typeof parsed.claimedAt === 'string' ? parsed.claimedAt : '',
        };
        (globalThis as Record<symbol, StoredBridgeAuth | undefined>)[BRIDGE_AUTH_SYMBOL] = auth;
        return auth;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function writeBridgeAuth(auth: StoredBridgeAuth): void {
  (globalThis as Record<symbol, StoredBridgeAuth | undefined>)[BRIDGE_AUTH_SYMBOL] = auth;
  const filePath = resolveAuthFilePath();
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, {recursive: true});
    }
    fs.writeFileSync(filePath, JSON.stringify(auth, null, 2), 'utf8');
  } catch {
    // In-memory store remains active if filesystem is read-only
  }
}

function getBridgeState(): {
  ok: true;
  configured: boolean;
  source: 'env' | 'claimed' | 'unconfigured';
} {
  if (getEnvSecrets().length > 0) {
    return {ok: true, configured: true, source: 'env'};
  }
  if (readBridgeAuth()) {
    return {ok: true, configured: true, source: 'claimed'};
  }
  return {ok: true, configured: false, source: 'unconfigured'};
}

function isAllowedOrigin(origin: string | undefined, hostHeader: string | undefined): boolean {
  if (!origin) return true;
  if (origin === 'https://gg-six-sepia.vercel.app') return true;
  if (process.env.APP_URL && origin === process.env.APP_URL) return true;
  if (origin === 'http://localhost:3000' || origin === 'http://127.0.0.1:3000') return true;
  try {
    const parsed = new URL(origin);
    if (hostHeader && parsed.host === hostHeader) return true;
  } catch {
    return false;
  }
  return false;
}

function isSameHostOrigin(req: IncomingMessage): boolean {
  const origin = getHeader(req, 'origin');
  const host = getHeader(req, 'host');
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function cleanText(val: unknown, maxLen = 128): string {
  if (typeof val !== 'string') return '';
  return val.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, maxLen);
}

async function parseRequestBody(req: VercelRequest): Promise<unknown> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      try {
        return JSON.parse(req.body);
      } catch {
        return null;
      }
    }
    return req.body;
  }
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    totalBytes += buf.length;
    if (totalBytes > 32 * 1024) {
      throw new Error('Payload too large');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

function sendJson(res: VercelResponse, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const origin = getHeader(req, 'origin') || undefined;
  const host = getHeader(req, 'host') || undefined;

  if (origin && isAllowedOrigin(origin, host)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, x-connection-key, x-webhook-secret, Authorization',
    );
  }

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method === 'GET') {
    sendJson(res, 200, getBridgeState());
    return;
  }

  if (req.method === 'POST') {
    if (origin && !isSameHostOrigin(req)) {
      sendJson(res, 403, {ok: false, error: 'Setup is restricted to the Admin origin'});
      return;
    }

    const state = getBridgeState();
    if (state.configured) {
      sendJson(res, 409, {
        ok: false,
        error: 'รหัสเชื่อมต่อถูกตั้งค่าไว้แล้ว ไม่สามารถตั้งค่าซ้ำได้',
      });
      return;
    }

    let body: unknown;
    try {
      body = await parseRequestBody(req);
    } catch {
      sendJson(res, 400, {ok: false, error: 'รูปแบบข้อมูล JSON ไม่ถูกต้อง'});
      return;
    }

    const key = cleanText(
      body && typeof body === 'object' ? (body as Record<string, unknown>).key : '',
      128,
    );
    if (key.length < 6) {
      sendJson(res, 400, {
        ok: false,
        error: 'รหัสเชื่อมต่อต้องมีความยาวอย่างน้อย 6 ตัวอักษร',
      });
      return;
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(key, salt, 64).toString('hex');
    writeBridgeAuth({
      salt,
      hash,
      claimedAt: new Date().toISOString(),
    });

    sendJson(res, 201, {ok: true, configured: true, source: 'claimed'});
    return;
  }

  sendJson(res, 405, {ok: false, error: 'Method Not Allowed'});
}
