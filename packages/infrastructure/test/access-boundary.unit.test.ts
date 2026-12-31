import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it } from 'vitest';
import {
  AccessBoundaryConfigError,
  authorizeSingleOperatorRequest,
  createSingleOperatorSessionToken,
  enforceSingleOperatorHttpAccess,
  isPrivateTailscaleOrLoopbackHost,
  parseAccessBoundaryConfig,
  SINGLE_OPERATOR_SESSION_COOKIE,
  verifySingleOperatorSessionToken
} from '../src/index.js';

describe('Single-operator access boundary unit tests', () => {
  it('permits Tailscale CGNAT, Tailscale IPv6, and loopback addresses, and rejects public/wildcard addresses', () => {
    expect(isPrivateTailscaleOrLoopbackHost('127.0.0.1')).toBe(true);
    expect(isPrivateTailscaleOrLoopbackHost('::1')).toBe(true);
    expect(isPrivateTailscaleOrLoopbackHost('localhost')).toBe(true);
    expect(isPrivateTailscaleOrLoopbackHost('100.64.0.1')).toBe(true);
    expect(isPrivateTailscaleOrLoopbackHost('100.127.255.254')).toBe(true);
    expect(isPrivateTailscaleOrLoopbackHost('fd7a:115c:a1e0::1')).toBe(true);

    expect(isPrivateTailscaleOrLoopbackHost('0.0.0.0')).toBe(false);
    expect(isPrivateTailscaleOrLoopbackHost('::')).toBe(false);
    expect(isPrivateTailscaleOrLoopbackHost('8.8.8.8')).toBe(false);
    expect(isPrivateTailscaleOrLoopbackHost('192.168.1.50')).toBe(false);
    expect(isPrivateTailscaleOrLoopbackHost('100.63.255.255')).toBe(false);
    expect(isPrivateTailscaleOrLoopbackHost('100.128.0.1')).toBe(false);
  });

  it('defaults to private loopback binding and rejects public bind when auth gate is disabled', () => {
    const defaultCfg = parseAccessBoundaryConfig({});
    expect(defaultCfg.bindHost).toBe('127.0.0.1');
    expect(defaultCfg.authEnabled).toBe(false);

    const tailscaleCfg = parseAccessBoundaryConfig({
      COCKPIT_TAILSCALE_HOST: '100.101.102.103',
      COCKPIT_PORT: '4000'
    });
    expect(tailscaleCfg.bindHost).toBe('100.101.102.103');
    expect(tailscaleCfg.port).toBe(4000);

    expect(() =>
      parseAccessBoundaryConfig({
        COCKPIT_BIND_HOST: '0.0.0.0',
        COCKPIT_AUTH_ENABLED: 'false'
      })
    ).toThrow(AccessBoundaryConfigError);
  });

  it('enforces required secrets and validates bearer tokens and signed session cookies when auth gate is enabled', () => {
    expect(() =>
      parseAccessBoundaryConfig({
        COCKPIT_BIND_HOST: '0.0.0.0',
        COCKPIT_AUTH_ENABLED: 'true'
      })
    ).toThrow(AccessBoundaryConfigError);

    const cfg = parseAccessBoundaryConfig({
      COCKPIT_BIND_HOST: '0.0.0.0',
      COCKPIT_AUTH_ENABLED: 'true',
      COCKPIT_OPERATOR_BEARER_TOKEN: 'operator-token-at-least-16-chars',
      COCKPIT_SESSION_SECRET: 'session-secret-at-least-16-chars'
    });

    expect(
      authorizeSingleOperatorRequest({ headers: {} }, cfg).authorized
    ).toBe(false);

    expect(
      authorizeSingleOperatorRequest(
        { headers: { authorization: 'Bearer wrong-token' } },
        cfg
      ).authorized
    ).toBe(false);

    expect(
      authorizeSingleOperatorRequest(
        { headers: { authorization: 'Bearer operator-token-at-least-16-chars' } },
        cfg
      ).authorized
    ).toBe(true);

    const validSession = createSingleOperatorSessionToken(
      cfg.sessionSecret!,
      2_000_000_000
    );
    expect(
      verifySingleOperatorSessionToken(validSession, cfg.sessionSecret!, 1_900_000_000)
    ).toBe(true);
    expect(
      verifySingleOperatorSessionToken(validSession, cfg.sessionSecret!, 2_000_000_001)
    ).toBe(false);

    expect(
      authorizeSingleOperatorRequest(
        { headers: { cookie: `${SINGLE_OPERATOR_SESSION_COOKIE}=${validSession}` } },
        cfg,
        1_900_000_000
      ).authorized
    ).toBe(true);

    let statusCode = 0;
    let body = '';
    const res = {
      setHeader: () => undefined,
      end: (chunk?: string) => {
        body = chunk ?? '';
      },
      set statusCode(code: number) {
        statusCode = code;
      },
      get statusCode() {
        return statusCode;
      }
    } as unknown as ServerResponse;

    const allowed = enforceSingleOperatorHttpAccess(
      { headers: {} } as IncomingMessage,
      res,
      cfg
    );
    expect(allowed).toBe(false);
    expect(statusCode).toBe(401);
    expect(body).toContain('Unauthorized');
  });
});
