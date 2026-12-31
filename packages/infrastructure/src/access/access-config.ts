import { isIP } from 'node:net';

export class AccessBoundaryConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export interface AccessBoundaryConfig {
  readonly bindHost: string;
  readonly port: number;
  readonly authEnabled: boolean;
  readonly bearerToken?: string;
  readonly sessionSecret?: string;
  readonly sessionTtlSeconds: number;
}

const MIN_SECRET_LENGTH = 16;
const DEFAULT_PORT = 3000;
const DEFAULT_SESSION_TTL_SECONDS = 43_200;

function isTailscaleIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
    return false;
  }
  const [a, b] = parts;
  // Tailscale CGNAT range: 100.64.0.0/10 (100.64.0.0 - 100.127.255.255)
  return a === 100 && b !== undefined && b >= 64 && b <= 127;
}

function isLoopbackIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  return parts.length === 4 && parts[0] === 127;
}

function isTailscaleIpv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  // Tailscale IPv6 ULA prefix: fd7a:115c:a1e0::/48
  return normalized.startsWith('fd7a:115c:a1e0:');
}

export function isPrivateTailscaleOrLoopbackHost(host: string): boolean {
  const trimmed = host.trim();
  if (trimmed.length === 0) {
    return false;
  }
  if (trimmed === 'localhost') {
    return true;
  }

  const version = isIP(trimmed);
  if (version === 4) {
    return isLoopbackIpv4(trimmed) || isTailscaleIpv4(trimmed);
  }
  if (version === 6) {
    const normalized = trimmed.toLowerCase();
    return normalized === '::1' || isTailscaleIpv6(normalized);
  }
  return false;
}

function parsePort(rawPort: string | undefined): number {
  if (rawPort === undefined || rawPort.trim().length === 0) {
    return DEFAULT_PORT;
  }
  const parsed = Number(rawPort.trim());
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
    throw new AccessBoundaryConfigError(
      `Invalid COCKPIT_PORT "${rawPort}". Expected an integer between 0 and 65535.`
    );
  }
  return parsed;
}

function parseAuthEnabled(raw: string | undefined): boolean {
  if (raw === undefined || raw.trim().length === 0) {
    return false;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true') {
    return true;
  }
  if (normalized === 'false') {
    return false;
  }
  throw new AccessBoundaryConfigError(
    `Invalid COCKPIT_AUTH_ENABLED "${raw}". Expected "true" or "false".`
  );
}

function parseSecret(raw: string | undefined, envName: string): string {
  if (typeof raw !== 'string' || raw.trim().length < MIN_SECRET_LENGTH) {
    throw new AccessBoundaryConfigError(
      `${envName} must be set to at least ${MIN_SECRET_LENGTH} characters when COCKPIT_AUTH_ENABLED=true.`
    );
  }
  return raw.trim();
}

export function parseAccessBoundaryConfig(
  env: Readonly<Record<string, string | undefined>> = process.env
): AccessBoundaryConfig {
  const bindHost = (
    env.COCKPIT_BIND_HOST ??
    env.COCKPIT_TAILSCALE_HOST ??
    '127.0.0.1'
  ).trim();
  const port = parsePort(env.COCKPIT_PORT);
  const authEnabled = parseAuthEnabled(env.COCKPIT_AUTH_ENABLED);

  if (!authEnabled && !isPrivateTailscaleOrLoopbackHost(bindHost)) {
    throw new AccessBoundaryConfigError(
      `Refusing to bind web dashboard to non-private address "${bindHost}" while COCKPIT_AUTH_ENABLED is false. Bind to a Tailscale interface (100.64.0.0/10) or loopback, or enable the single-operator auth gate.`
    );
  }

  if (!authEnabled) {
    return Object.freeze({
      bindHost,
      port,
      authEnabled: false,
      sessionTtlSeconds: DEFAULT_SESSION_TTL_SECONDS
    });
  }

  const bearerToken = parseSecret(
    env.COCKPIT_OPERATOR_BEARER_TOKEN,
    'COCKPIT_OPERATOR_BEARER_TOKEN'
  );
  const sessionSecret = parseSecret(
    env.COCKPIT_SESSION_SECRET,
    'COCKPIT_SESSION_SECRET'
  );

  let sessionTtlSeconds = DEFAULT_SESSION_TTL_SECONDS;
  if (env.COCKPIT_SESSION_TTL_SECONDS !== undefined) {
    const parsedTtl = Number(env.COCKPIT_SESSION_TTL_SECONDS);
    if (!Number.isInteger(parsedTtl) || parsedTtl <= 0) {
      throw new AccessBoundaryConfigError(
        'COCKPIT_SESSION_TTL_SECONDS must be a positive integer.'
      );
    }
    sessionTtlSeconds = parsedTtl;
  }

  return Object.freeze({
    bindHost,
    port,
    authEnabled: true,
    bearerToken,
    sessionSecret,
    sessionTtlSeconds
  });
}
