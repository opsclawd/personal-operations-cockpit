import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildSecurityTaskDeduplicationKey, redactSecrets } from '../src/index.js';

describe('Deterministic secret redactor', () => {
  it('redacts browser cookies, Bearer tokens, private keys, provider API keys, and high-entropy secrets', () => {
    const cookieVal = 'g.a00000001234567890abcdef1234567890';
    const bearerVal = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
    const openAiKey = 'sk-proj-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
    const awsKey = 'AKIAIOSFODNN7EXAMPLE';
    const highEntropy = 'z9Kp4mQ7vR2xL8wN5tB3cY6fH1jD0gS4aZ8';
    const privateKey = [
      '-----BEGIN RSA PRIVATE KEY-----',
      'MIIEowIBAAKCAQEA7V5examplePrivateKeyBodyLine1234567890',
      '-----END RSA PRIVATE KEY-----'
    ].join('\n');

    const input = [
      `Cookie: __Secure-1PSID=${cookieVal}; SID=abcdef1234567890`,
      `Authorization: Bearer ${bearerVal}`,
      `OpenAI key: ${openAiKey}`,
      `AWS key: ${awsKey}`,
      `Generic token: ${highEntropy}`,
      privateKey
    ].join('\n');

    const result = redactSecrets(input);

    expect(result.redactionCount).toBeGreaterThanOrEqual(6);
    expect(result.redactedText).not.toContain(cookieVal);
    expect(result.redactedText).not.toContain(bearerVal);
    expect(result.redactedText).not.toContain(openAiKey);
    expect(result.redactedText).not.toContain(awsKey);
    expect(result.redactedText).not.toContain(highEntropy);
    expect(result.redactedText).not.toContain('MIIEowIBAAKCAQEA7V5');

    expect(result.redactedText).toContain('[REDACTED:BROWSER_COOKIE]');
    expect(result.redactedText).toContain('[REDACTED:BEARER_TOKEN]');
    expect(result.redactedText).toContain('[REDACTED:API_KEY]');
    expect(result.redactedText).toContain('[REDACTED:PRIVATE_KEY]');

    const secretTypes = new Set(result.findings.map((f) => f.secretType));
    expect(secretTypes).toEqual(
      new Set(['browser_cookie', 'bearer_token', 'api_key', 'private_key'])
    );

    const openAiSha = createHash('sha256').update(openAiKey, 'utf8').digest('hex');
    expect(result.findings.some((f) => f.secretSha256 === openAiSha)).toBe(true);

    expect(buildSecurityTaskDeduplicationKey('nb-1', 'api_key', openAiSha)).toBe(
      `security:nb-1:api_key:${openAiSha}`
    );
  });

  it('allowlists REF-, FILE-, and MOVE- structured codes with zero false positives', () => {
    const fixtureLines = [
      'Account reference REF-001 and REF-2026-BROCKVILLE-0194A.',
      'Permit packet FILE-8841-ONTARIO-PROP-MGMT-9921X is approved.',
      'Relocation manifest MOVE-2026-MANOTICK-TRUCK-7731Z scheduled for 2026-06-15.',
      'Linked tasks TSK-001, TSK-042, and TSK-1099 remain active.',
      'Vendor: Rideau Canal Contractors Inc. Amount: $14,250.00 CAD.',
      'UUID 550e8400-e29b-41d4-a716-446655440000 and timestamp 2026-01-08T06:30:00Z.',
      'Portal URL https://example.com/accounts/brockville-municipal-tax-portal/overview'
    ];
    const fixtureText = fixtureLines.join('\n');

    const result = redactSecrets(fixtureText);

    expect(result.redactionCount).toBe(0);
    expect(result.findings).toEqual([]);
    expect(result.redactedText).toBe(fixtureText);
  });

  it('is idempotent when applied twice', () => {
    const first = redactSecrets('Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig');
    const second = redactSecrets(first.redactedText);
    expect(second.redactionCount).toBe(0);
    expect(second.findings).toEqual([]);
    expect(second.redactedText).toBe(first.redactedText);
  });

  it('redacts high-entropy secrets preceded by punctuation or paths within 10 characters while ignoring URLs', () => {
    const secret = 'z9Kp4mQ7vR2xL8wN5tB3cY6fH1jD0gS4aZ8';
    const afterPeriod = redactSecrets(`Done. Secret: ${secret}`);
    expect(afterPeriod.redactionCount).toBe(1);
    expect(afterPeriod.redactedText).toBe('Done. Secret: [REDACTED:API_KEY]');
    expect(afterPeriod.redactedText).not.toContain(secret);

    const afterSlash = redactSecrets(`Use /v1/auth for ${secret}`);
    expect(afterSlash.redactionCount).toBe(1);
    expect(afterSlash.redactedText).toBe('Use /v1/auth for [REDACTED:API_KEY]');
    expect(afterSlash.redactedText).not.toContain(secret);

    const longUrl = `https://example.com/very/long/path/before/${secret}`;
    const urlResult = redactSecrets(longUrl);
    expect(urlResult.redactionCount).toBe(0);
    expect(urlResult.redactedText).toBe(longUrl);
  });
});
