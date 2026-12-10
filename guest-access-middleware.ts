import crypto from 'node:crypto';
import type { Express, NextFunction, Request, Response } from 'express';

export interface NovaGuestContext {
  guestId: string;
  ip: string;
  expiresAt: number;
}

declare global {
  namespace Express {
    interface Request {
      novaGuest?: NovaGuestContext;
    }
  }
}

interface GuestTokenPayload {
  gid: string;
  iat: number;
  exp: number;
}

interface RateCounter {
  timestamps: number[];
  dayKey: string;
  dailyCount: number;
}

export interface GuestQuotaLimits {
  maxRequestsPerMinute: number;
  maxRequestsPerDay: number;
  tokenTtlSeconds: number;
}

export const GUEST_QUOTA_LIMITS: GuestQuotaLimits = {
  maxRequestsPerMinute: 20,
  maxRequestsPerDay: 120,
  tokenTtlSeconds: 6 * 60 * 60, // 6 hours
};

const IP_SESSION_WINDOW_MS = 15 * 60 * 1000;
const MAX_SESSIONS_PER_IP_WINDOW = 25;
const MAX_AI_REQUESTS_PER_IP_MINUTE = 40;
const MAX_AI_REQUESTS_PER_IP_DAY = 300;
const GUEST_ID_REGEX = /^gst_[a-f0-9]{16}$/;

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getGuestSigningSecret(): string {
  const fromEnv = (process.env.NOVA_GUEST_SESSION_SECRET || '').trim();
  return fromEnv.length >= 16 ? fromEnv : EPHEMERAL_SECRET;
}

function getTodayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function extractClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    const first = fwd.split(',')[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const raw = req.ip || req.socket?.remoteAddress || 'unknown';
  return String(raw).replace(/^::ffff:/, '').slice(0, 64);
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

function signPayloadEncoded(encodedPayload: string): string {
  return base64UrlEncode(
    crypto.createHmac('sha256', getGuestSigningSecret()).update(encodedPayload).digest()
  );
}

export function issueGuestToken(requestedGuestId?: string): {
  token: string;
  guestId: string;
  expiresAt: number;
} {
  const cleanId =
    typeof requestedGuestId === 'string' && GUEST_ID_REGEX.test(requestedGuestId.trim())
      ? requestedGuestId.trim()
      : `gst_${crypto.randomBytes(8).toString('hex')}`;
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = nowSec + GUEST_QUOTA_LIMITS.tokenTtlSeconds;
  const payload: GuestTokenPayload = {
    gid: cleanId,
    iat: nowSec,
    exp: expSec,
  };
  const encoded = base64UrlEncode(JSON.stringify(payload));
  const sig = signPayloadEncoded(encoded);
  return {
    token: `${encoded}.${sig}`,
    guestId: cleanId,
    expiresAt: expSec * 1000,
  };
}

export function verifyGuestToken(token: string): {
  valid: boolean;
  guestId?: string;
  expiresAt?: number;
  reason?: string;
} {
  if (typeof token !== 'string') {
    return { valid: false, reason: 'missing' };
  }
  const trimmed = token.trim();
  const dotIdx = trimmed.indexOf('.');
  if (dotIdx <= 0 || dotIdx === trimmed.length - 1) {
    return { valid: false, reason: 'malformed' };
  }
  const encodedPayload = trimmed.slice(0, dotIdx);
  const providedSig = trimmed.slice(dotIdx + 1);
  const expectedSig = signPayloadEncoded(encodedPayload);
  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return { valid: false, reason: 'invalid_signature' };
  }
  try {
    const parsed = JSON.parse(base64UrlDecode(encodedPayload)) as Partial<GuestTokenPayload>;
    if (
      typeof parsed.gid !== 'string' ||
      !GUEST_ID_REGEX.test(parsed.gid) ||
      typeof parsed.exp !== 'number'
    ) {
      return { valid: false, reason: 'invalid_payload' };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (parsed.exp <= nowSec) {
      return { valid: false, reason: 'expired' };
    }
    return {
      valid: true,
      guestId: parsed.gid,
      expiresAt: parsed.exp * 1000,
    };
  } catch {
    return { valid: false, reason: 'invalid_json' };
  }
}

export class GuestRateLimiter {
  private sessionIpBuckets = new Map<string, number[]>();
  private guestAiBuckets = new Map<string, RateCounter>();
  private ipAiBuckets = new Map<string, RateCounter>();

  private pruneOldEntries(map: Map<string, RateCounter>): void {
    if (map.size <= 2000) return;
    const today = getTodayKey();
    for (const [k, v] of map.entries()) {
      if (v.dayKey !== today && v.timestamps.length === 0) {
        map.delete(k);
      }
    }
  }

  checkAndConsumeSessionIssue(ip: string): { allowed: boolean; retryAfterSeconds?: number } {
    const now = Date.now();
    const cutoff = now - IP_SESSION_WINDOW_MS;
    const prev = (this.sessionIpBuckets.get(ip) || []).filter((ts) => ts > cutoff);
    if (prev.length >= MAX_SESSIONS_PER_IP_WINDOW) {
      const oldest = prev[0] || now;
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((oldest + IP_SESSION_WINDOW_MS - now) / 1000)),
      };
    }
    prev.push(now);
    this.sessionIpBuckets.set(ip, prev);
    if (this.sessionIpBuckets.size > 2000) {
      for (const [k, arr] of this.sessionIpBuckets.entries()) {
        if (arr.every((ts) => ts <= cutoff)) {
          this.sessionIpBuckets.delete(k);
        }
      }
    }
    return { allowed: true };
  }

  checkAndConsumeAiQuota(
    guestId: string,
    ip: string,
    weight = 1
  ): { allowed: boolean; retryAfterSeconds?: number; reason?: string } {
    const now = Date.now();
    const oneMinuteAgo = now - 60_000;
    const today = getTodayKey();
    const safeWeight = Math.max(1, Math.min(10, Math.floor(weight)));

    const getBucket = (map: Map<string, RateCounter>, key: string): RateCounter => {
      let existing = map.get(key);
      if (!existing) {
        existing = { timestamps: [], dayKey: today, dailyCount: 0 };
        map.set(key, existing);
      }
      if (existing.dayKey !== today) {
        existing.dayKey = today;
        existing.dailyCount = 0;
      }
      existing.timestamps = existing.timestamps.filter((ts) => ts > oneMinuteAgo);
      return existing;
    };

    const guestBucket = getBucket(this.guestAiBuckets, guestId);
    const ipBucket = getBucket(this.ipAiBuckets, ip);

    if (guestBucket.dailyCount + safeWeight > GUEST_QUOTA_LIMITS.maxRequestsPerDay) {
      return {
        allowed: false,
        retryAfterSeconds: 3600,
        reason: 'Limite giornaliero della modalità ospite raggiunto.',
      };
    }
    if (ipBucket.dailyCount + safeWeight > MAX_AI_REQUESTS_PER_IP_DAY) {
      return {
        allowed: false,
        retryAfterSeconds: 3600,
        reason: 'Limite giornaliero delle richieste ospite da questa rete raggiunto.',
      };
    }
    if (guestBucket.timestamps.length + safeWeight > GUEST_QUOTA_LIMITS.maxRequestsPerMinute) {
      const oldest = guestBucket.timestamps[0] || now;
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((oldest + 60_000 - now) / 1000)),
        reason: 'Troppe richieste in modalità ospite. Attendi qualche secondo.',
      };
    }
    if (ipBucket.timestamps.length + safeWeight > MAX_AI_REQUESTS_PER_IP_MINUTE) {
      const oldest = ipBucket.timestamps[0] || now;
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((oldest + 60_000 - now) / 1000)),
        reason: 'Limite temporaneo di richieste ospite raggiunto. Attendi qualche secondo.',
      };
    }

    for (let i = 0; i < safeWeight; i++) {
      guestBucket.timestamps.push(now);
      ipBucket.timestamps.push(now);
    }
    guestBucket.dailyCount += safeWeight;
    ipBucket.dailyCount += safeWeight;

    this.pruneOldEntries(this.guestAiBuckets);
    this.pruneOldEntries(this.ipAiBuckets);

    return { allowed: true };
  }
}

export const sharedGuestRateLimiter = new GuestRateLimiter();

export function requireGuestAccess(weight = 1) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const rawHeader = req.headers['x-nova-guest-token'];
    const token =
      typeof rawHeader === 'string'
        ? rawHeader.trim()
        : Array.isArray(rawHeader) && typeof rawHeader[0] === 'string'
          ? rawHeader[0].trim()
          : '';

    if (!token) {
      res.status(401).json({
        error: 'Sessione ospite mancante o scaduta.',
        code: 'GUEST_TOKEN_MISSING',
      });
      return;
    }

    const verified = verifyGuestToken(token);
    if (!verified.valid || !verified.guestId || !verified.expiresAt) {
      res.status(401).json({
        error: 'Sessione ospite non valida o scaduta.',
        code: 'GUEST_TOKEN_INVALID',
      });
      return;
    }

    const ip = extractClientIp(req);
    const quota = sharedGuestRateLimiter.checkAndConsumeAiQuota(verified.guestId, ip, weight);
    if (!quota.allowed) {
      if (quota.retryAfterSeconds) {
        res.setHeader('Retry-After', String(quota.retryAfterSeconds));
      }
      res.status(429).json({
        error: quota.reason || 'Limite temporaneo modalità ospite raggiunto.',
        code: 'GUEST_RATE_LIMITED',
        retryAfterSeconds: quota.retryAfterSeconds || 60,
      });
      return;
    }

    req.novaGuest = {
      guestId: verified.guestId,
      ip,
      expiresAt: verified.expiresAt,
    };
    next();
  };
}

export function verifyAndConsumeGuestWsAccess(
  token: string,
  ip: string
):
  | { ok: true; guestId: string }
  | { ok: false; code: 'GUEST_TOKEN_INVALID' | 'GUEST_RATE_LIMITED'; message: string; statusClose: number } {
  const verified = verifyGuestToken(token);
  if (!verified.valid || !verified.guestId) {
    return {
      ok: false,
      code: 'GUEST_TOKEN_INVALID',
      message: 'Sessione ospite non valida o scaduta.',
      statusClose: 4401,
    };
  }
  const quota = sharedGuestRateLimiter.checkAndConsumeAiQuota(verified.guestId, ip, 1);
  if (!quota.allowed) {
    return {
      ok: false,
      code: 'GUEST_RATE_LIMITED',
      message: quota.reason || 'Limite richieste ospite raggiunto.',
      statusClose: 4429,
    };
  }
  return { ok: true, guestId: verified.guestId };
}

export function registerGuestSessionRoutes(app: Express): void {
  app.post('/api/guest/session', (req: Request, res: Response) => {
    const ip = extractClientIp(req);
    const issueCheck = sharedGuestRateLimiter.checkAndConsumeSessionIssue(ip);
    if (!issueCheck.allowed) {
      if (issueCheck.retryAfterSeconds) {
        res.setHeader('Retry-After', String(issueCheck.retryAfterSeconds));
      }
      res.status(429).json({
        error: 'Troppe richieste di avvio sessione ospite. Riprova tra qualche minuto.',
        code: 'GUEST_RATE_LIMITED',
      });
      return;
    }

    const requestedGuestId =
      typeof req.body?.guestId === 'string' ? req.body.guestId.trim() : undefined;
    const issued = issueGuestToken(requestedGuestId);
    res.json({
      mode: 'guest',
      token: issued.token,
      guestId: issued.guestId,
      expiresAt: issued.expiresAt,
      limits: GUEST_QUOTA_LIMITS,
    });
  });
}
