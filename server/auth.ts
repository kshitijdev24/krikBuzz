import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { argon2id, argon2Verify } from 'hash-wasm';
import type { Role, UserPublic } from '../shared/schemas.ts';
import type { KrikbuzzStore } from './storage.ts';

const JWT_EXPIRES_SECONDS = 60 * 60 * 24 * 7; // 7 days
const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getJwtSecret(): string {
  return process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 16
    ? process.env.JWT_SECRET.trim()
    : EPHEMERAL_SECRET;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  return argon2id({
    password,
    salt,
    parallelism: 1,
    iterations: 2,
    memorySize: 16384, // 16 MiB — strong & responsive across containers
    hashLength: 32,
    outputType: 'encoded',
  });
}

export async function verifyPassword(password: string, encodedHash: string): Promise<boolean> {
  try {
    return await argon2Verify({ password, hash: encodedHash });
  } catch {
    return false;
  }
}

interface JwtPayload {
  sub: string;
  role: Role;
  name: string;
  email: string;
  iat: number;
  exp: number;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(input: string): string {
  const padLen = (4 - (input.length % 4)) % 4;
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
  return Buffer.from(padded, 'base64').toString('utf8');
}

export function signJwt(user: UserPublic, expiresInSeconds = JWT_EXPIRES_SECONDS): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: user.id,
      role: user.role,
      name: user.name,
      email: user.email,
      iat: now,
      exp: now + expiresInSeconds,
    } satisfies JwtPayload),
  );
  const signingInput = `${header}.${payload}`;
  const sig = crypto
    .createHmac('sha256', getJwtSecret())
    .update(signingInput)
    .digest();
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

export function verifyJwt(token: string): JwtPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;
    const signingInput = `${headerB64}.${payloadB64}`;
    const expectedSig = base64UrlEncode(
      crypto.createHmac('sha256', getJwtSecret()).update(signingInput).digest(),
    );
    const a = Buffer.from(sigB64);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    const header = JSON.parse(base64UrlDecode(headerB64)) as { alg?: string };
    if (header.alg !== 'HS256') return null;

    const payload = JSON.parse(base64UrlDecode(payloadB64)) as JwtPayload;
    if (!payload.sub || !payload.exp || !payload.role) return null;
    if (payload.exp <= Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export interface AuthedRequest extends Request {
  user?: UserPublic;
}

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

export function attachOptionalAuth(store: KrikbuzzStore) {
  return (req: AuthedRequest, _res: Response, next: NextFunction) => {
    const token = extractBearer(req);
    if (token) {
      const payload = verifyJwt(token);
      if (payload) {
        const stored = store.getUserById(payload.sub);
        if (stored) {
          req.user = store.toPublicUser(stored);
        }
      }
    }
    next();
  };
}

export function requireAuth(store: KrikbuzzStore) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const token = extractBearer(req);
    if (!token) {
      res.status(401).json({ error: 'Sign in required to perform this action.' });
      return;
    }
    const payload = verifyJwt(token);
    if (!payload) {
      res.status(401).json({ error: 'Your session expired or is invalid. Please sign in again.' });
      return;
    }
    const stored = store.getUserById(payload.sub);
    if (!stored) {
      res.status(401).json({ error: 'Account not found. Please sign in again.' });
      return;
    }
    req.user = store.toPublicUser(stored);
    next();
  };
}

export function requireRole(role: Role) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    if (req.user.role !== role) {
      res.status(403).json({ error: 'You do not have permission for this action.' });
      return;
    }
    next();
  };
}

export async function seedAdminFromEnv(store: KrikbuzzStore): Promise<boolean> {
  const email = process.env.ADMIN_EMAIL?.trim();
  const password = process.env.ADMIN_PASSWORD?.trim();
  const name = process.env.ADMIN_NAME?.trim() || 'Match Referee';

  if (email && password && password.length >= 8) {
    const hash = await hashPassword(password);
    store.upsertAdminUser({ email, name, passwordHash: hash });
    console.log(`[auth] Admin account configured from environment for ${email}`);
    return true;
  }
  return false;
}
