import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { HttpError } from './errors.js';

const b64url = (value) => Buffer.from(value).toString('base64url');

export function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = scryptSync(String(password), salt, 32);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password, stored) {
  if (typeof stored !== 'string') return false;
  const [scheme, saltHex, hashHex] = stored.split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  try {
    const expected = Buffer.from(hashHex, 'hex');
    const actual = scryptSync(String(password), Buffer.from(saltHex, 'hex'), expected.length);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function signature(data, secret) {
  return createHmac('sha256', secret).update(data).digest('base64url');
}

export function signToken(userId, config, now = Date.now()) {
  const issuedAt = Math.floor(now / 1000);
  const payload = {
    sub: userId,
    iat: issuedAt,
    exp: issuedAt + config.jwtTtlSeconds,
  };
  const head = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  return `${head}.${body}.${signature(`${head}.${body}`, config.jwtSecret)}`;
}

export function verifyToken(token, config, now = Date.now()) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [head, body, mac] = parts;
  const expected = signature(`${head}.${body}`, config.jwtSecret);
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(head, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (header?.alg !== 'HS256' || typeof payload?.sub !== 'string') return null;
  if (!Number.isFinite(payload.exp) || payload.exp * 1000 <= now) return null;
  return payload;
}

export function bearerToken(request) {
  const header = request.headers?.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : '';
}

export function requireUser(request, config) {
  const payload = verifyToken(bearerToken(request), config);
  if (!payload) throw new HttpError(401, '登录已失效，请重新登录');
  return payload.sub;
}
