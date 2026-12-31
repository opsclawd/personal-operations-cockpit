import { createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AccessBoundaryConfig } from './access-config.js';

export const SINGLE_OPERATOR_SESSION_COOKIE = 'cockpit_session';

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

export function createSingleOperatorSessionToken(
  secret: string,
  expiresAtEpochSeconds: number
): string {
  const payload = Buffer.from(
    JSON.stringify({ sub: 'single-operator', exp: expiresAtEpochSeconds }),
    'utf8'
  ).toString('base64url');
  const signature = createHmac('sha256', secret).update(payload).digest('hex');
  return `${payload}.${signature}`;
}

export function verifySingleOperatorSessionToken(
  token: string,
  secret: string,
  nowEpochSeconds = Math.floor(Date.now() / 1000)
): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) {
    return false;
  }
  const [payload, signature] = parts;
  if (!payload || !signature) {
    return false;
  }

  const expectedSignature = createHmac('sha256', secret).update(payload).digest('hex');
  if (!constantTimeEquals(signature, expectedSignature)) {
    return false;
  }

  try {
    const decoded = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8')
    ) as { sub?: unknown; exp?: unknown };
    return (
      decoded.sub === 'single-operator' &&
      typeof decoded.exp === 'number' &&
      decoded.exp > nowEpochSeconds
    );
  } catch {
    return false;
  }
}

function extractCookie(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) {
    return undefined;
  }
  for (const part of cookieHeader.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const key = part.slice(0, eqIndex).trim();
    if (key === name) {
      return part.slice(eqIndex + 1).trim();
    }
  }
  return undefined;
}

export interface AccessDecision {
  readonly authorized: boolean;
  readonly reason?: string;
}

export function authorizeSingleOperatorRequest(
  req: Pick<IncomingMessage, 'headers'>,
  config: AccessBoundaryConfig,
  nowEpochSeconds = Math.floor(Date.now() / 1000)
): AccessDecision {
  if (!config.authEnabled) {
    return { authorized: true };
  }

  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const presented = authHeader.slice('Bearer '.length).trim();
    if (
      config.bearerToken !== undefined &&
      presented.length > 0 &&
      constantTimeEquals(presented, config.bearerToken)
    ) {
      return { authorized: true };
    }
    return { authorized: false, reason: 'Invalid single-operator bearer token.' };
  }

  const cookieHeader = req.headers.cookie;
  const sessionToken = extractCookie(
    typeof cookieHeader === 'string' ? cookieHeader : undefined,
    SINGLE_OPERATOR_SESSION_COOKIE
  );
  if (
    sessionToken &&
    config.sessionSecret !== undefined &&
    verifySingleOperatorSessionToken(sessionToken, config.sessionSecret, nowEpochSeconds)
  ) {
    return { authorized: true };
  }

  return {
    authorized: false,
    reason: 'Missing or invalid single-operator credentials.'
  };
}

export function enforceSingleOperatorHttpAccess(
  req: IncomingMessage,
  res: ServerResponse,
  config: AccessBoundaryConfig
): boolean {
  const decision = authorizeSingleOperatorRequest(req, config);
  if (decision.authorized) {
    return true;
  }

  res.statusCode = 401;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('WWW-Authenticate', 'Bearer realm="personal-operations-cockpit"');
  res.end(
    JSON.stringify({
      error: 'Unauthorized',
      message: decision.reason ?? 'Single-operator authentication required.'
    })
  );
  return false;
}
