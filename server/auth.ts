import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { getAppSetting, setAppSetting } from './db.ts';
import type { UserRole } from './types.ts';

const BOOTSTRAPPED_ADMIN_EMAIL = 'boddukeerthiraj2007@gmail.com';

function getSupabaseServerConfig(): { url: string; anonKey: string; serviceRoleKey: string } | null {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const anonKey = (
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !/^https?:\/\/.+/i.test(url) || (!anonKey && !serviceRoleKey)) return null;
  if (url.includes('your-project') || url.includes('placeholder')) return null;
  return { url, anonKey, serviceRoleKey };
}

async function verifySupabaseToken(token: string): Promise<AuthPayload | null> {
  const cfg = getSupabaseServerConfig();
  if (!cfg) return null;
  try {
    const apiKey = cfg.anonKey || cfg.serviceRoleKey;
    const res = await fetch(`${cfg.url}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: apiKey,
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) return null;
    const userData = (await res.json()) as {
      id?: string;
      email?: string;
      email_confirmed_at?: string | null;
      user_metadata?: { full_name?: string; name?: string; locality?: string };
    };
    if (!userData.id) return null;

    const email = (userData.email || '').trim().toLowerCase();
    let role: UserRole =
      Boolean(userData.email_confirmed_at) && email === BOOTSTRAPPED_ADMIN_EMAIL
        ? 'admin'
        : 'citizen';
    let name =
      (typeof userData.user_metadata?.full_name === 'string' && userData.user_metadata.full_name.trim()) ||
      (typeof userData.user_metadata?.name === 'string' && userData.user_metadata.name.trim()) ||
      email.split('@')[0] ||
      'Citizen';
    let locality =
      typeof userData.user_metadata?.locality === 'string' && userData.user_metadata.locality.trim()
        ? userData.user_metadata.locality.trim()
        : 'MVP Colony';

    // When service role key is configured on the server, read authoritative role from public.profiles
    if (cfg.serviceRoleKey) {
      const profileRes = await fetch(
        `${cfg.url}/rest/v1/profiles?id=eq.${encodeURIComponent(userData.id)}&select=name,role,locality&limit=1`,
        {
          method: 'GET',
          headers: {
            apikey: cfg.serviceRoleKey,
            Authorization: `Bearer ${cfg.serviceRoleKey}`,
          },
        }
      );
      if (profileRes.ok) {
        const rows = (await profileRes.json()) as Array<{ name?: string; role?: string; locality?: string }>;
        if (rows[0]) {
          role = rows[0].role === 'admin' ? 'admin' : 'citizen';
          if (rows[0].name) name = rows[0].name;
          if (rows[0].locality) locality = rows[0].locality;
        }
      }
    }

    const now = Math.floor(Date.now() / 1000);
    return {
      sub: userData.id,
      email: email || `${userData.id}@supabase.local`,
      name,
      role,
      locality,
      is_demo: false,
      iat: now,
      exp: now + 3600,
    };
  } catch {
    return null;
  }
}

let cachedJwtSecret: string | null = null;

function getJwtSecret(): string {
  const envSecret = process.env.JWT_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  if (cachedJwtSecret) return cachedJwtSecret;

  try {
    const stored = getAppSetting('jwt_secret');
    if (stored && stored.length >= 32) {
      cachedJwtSecret = stored;
      return stored;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    setAppSetting('jwt_secret', generated);
    cachedJwtSecret = generated;
    return generated;
  } catch {
    cachedJwtSecret = crypto.randomBytes(32).toString('hex');
    return cachedJwtSecret;
  }
}

const TOKEN_TTL_SECONDS = 60 * 60 * 24; // 24 hours

export interface AuthPayload {
  sub: string;
  email: string;
  name: string;
  role: UserRole;
  locality: string;
  is_demo?: boolean;
  iat: number;
  exp: number;
}

export interface AuthedRequest extends Request {
  user?: AuthPayload;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  if (!stored || !stored.startsWith('scrypt:')) return false;
  const parts = stored.split(':');
  if (parts.length !== 3) return false;
  const [, salt, hashHex] = parts;
  const computed = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hashHex, 'hex');
  if (computed.length !== expected.length) return false;
  return crypto.timingSafeEqual(computed, expected);
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4;
  const padded = pad ? normalized + '='.repeat(4 - pad) : normalized;
  return Buffer.from(padded, 'base64').toString('utf8');
}

export function signToken(user: Omit<AuthPayload, 'iat' | 'exp'>): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      ...user,
      iat: now,
      exp: now + TOKEN_TTL_SECONDS,
    })
  );
  const signature = crypto
    .createHmac('sha256', getJwtSecret())
    .update(`${header}.${payload}`)
    .digest();
  return `${header}.${payload}.${base64UrlEncode(signature)}`;
}

export function verifyToken(token: string): AuthPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, payload, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', getJwtSecret())
      .update(`${header}.${payload}`)
      .digest();
    const expectedB64 = base64UrlEncode(expectedSig);
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedB64);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const decoded = JSON.parse(base64UrlDecode(payload)) as AuthPayload;
    if (!decoded.sub || !decoded.role || !decoded.exp) return null;
    if (decoded.exp < Math.floor(Date.now() / 1000)) return null;
    return decoded;
  } catch {
    return null;
  }
}

function extractBearer(req: Request): string | null {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7).trim();
  return token || null;
}

async function resolveAuthPayload(token: string): Promise<AuthPayload | null> {
  // Verify Supabase Auth JWT first; fall back to local HMAC token for Demo Mode
  const supaPayload = await verifySupabaseToken(token);
  if (supaPayload) return supaPayload;
  return verifyToken(token);
}

export function optionalAuth(req: AuthedRequest, _res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (!token) {
    next();
    return;
  }
  resolveAuthPayload(token)
    .then((payload) => {
      if (payload) req.user = payload;
      next();
    })
    .catch(() => next());
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  resolveAuthPayload(token)
    .then((payload) => {
      if (!payload) {
        res.status(401).json({ error: 'Invalid or expired session token' });
        return;
      }
      req.user = payload;
      next();
    })
    .catch(() => {
      res.status(401).json({ error: 'Invalid or expired session token' });
    });
}

export function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (!token) {
    res.status(401).json({ error: 'Admin authentication required' });
    return;
  }
  resolveAuthPayload(token)
    .then((payload) => {
      if (!payload) {
        res.status(401).json({ error: 'Invalid or expired session token' });
        return;
      }
      if (payload.role !== 'admin') {
        res.status(403).json({ error: 'Administrator privileges required' });
        return;
      }
      req.user = payload;
      next();
    })
    .catch(() => {
      res.status(401).json({ error: 'Invalid or expired session token' });
    });
}
