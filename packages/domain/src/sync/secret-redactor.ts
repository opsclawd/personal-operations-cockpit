import { sha256Hex, type Sha256Hex } from '../shared/index.js';

export const SECRET_TYPES = [
  'private_key',
  'bearer_token',
  'browser_cookie',
  'api_key'
] as const;
export type SecretType = (typeof SECRET_TYPES)[number];

export interface SecretFinding {
  readonly secretType: SecretType;
  readonly secretSha256: Sha256Hex;
}

export interface SecretRedactionResult {
  readonly redactedText: string;
  readonly findings: readonly SecretFinding[];
  readonly redactionCount: number;
}

interface TextSpan {
  readonly start: number;
  readonly end: number;
}

interface SecretReplacement extends TextSpan {
  readonly secretType: SecretType;
  readonly secretValue: string;
}

const REDACTION_LABELS: Readonly<Record<SecretType, string>> = {
  private_key: '[REDACTED:PRIVATE_KEY]',
  bearer_token: '[REDACTED:BEARER_TOKEN]',
  browser_cookie: '[REDACTED:BROWSER_COOKIE]',
  api_key: '[REDACTED:API_KEY]'
};

const ALLOWLIST_PATTERNS: readonly RegExp[] = [
  /\b(?:REF|FILE|MOVE)-[A-Za-z0-9][A-Za-z0-9._-]{1,63}\b/g,
  /\bTSK-\d+\b/g,
  /\[REDACTED:(?:PRIVATE_KEY|BEARER_TOKEN|BROWSER_COOKIE|API_KEY)\]/g
];

const PRIVATE_KEY_PATTERN =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;

const BEARER_HEADER_PATTERN = /(Authorization\s*:\s*Bearer\s+)([A-Za-z0-9._~+/-]{16,}=*)/gi;
const BEARER_STANDALONE_PATTERN = /(\bBearer\s+)([A-Za-z0-9._~+/-]{20,}=*)/g;

const COOKIE_HEADER_PATTERN = /((?:^|[\s;])(?:Set-Cookie|Cookie)\s*:\s*)([^\r\n]+)/gim;
const COOKIE_ASSIGNMENT_PATTERN =
  /(\b(?:__Secure-1PSID|__Secure-3PSID|__Secure-1PAPISID|__Secure-3PAPISID|SAPISID|APISID|HSID|SSID|SID|sessionid|connect\.sid|JSESSIONID|cockpit_session)\s*=\s*)([^;\s"'\r\n]{8,})/gi;
const CHROME_COOKIE_MARKER_PATTERN =
  /(\b(?:encrypted_value|cookies\.sqlite)\s*[:=]\s*["']?)([^\s"';,\r\n]{12,})(["']?)/gi;

const PROVIDER_API_KEY_PATTERN =
  /\b(?:sk-(?:proj-|live-|ant-)?[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[0-9A-Za-z_-]{35}|xox[baprs]-[A-Za-z0-9-]{10,}|(?:sk|rk)_live_[A-Za-z0-9]{16,}|SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,})\b/g;

const GENERIC_SECRET_ASSIGNMENT_PATTERN =
  /(\b(?:api[_-]?key|secret[_-]?key|access[_-]?token|client[_-]?secret|auth[_-]?token|private[_-]?token)\s*[:=]\s*["']?)([^\s"';,\r\n]{16,})(["']?)/gi;

const HIGH_ENTROPY_CANDIDATE_PATTERN = /[A-Za-z0-9_+/=-]{24,}/g;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_PREFIX_PATTERN = /^\d{4}-\d{2}-\d{2}(?:T|\b)/;
const HIGH_ENTROPY_MIN_LENGTH = 24;
const HIGH_ENTROPY_THRESHOLD = 3.9;

function spansOverlap(a: TextSpan, b: TextSpan): boolean {
  return a.start < b.end && b.start < a.end;
}

function overlapsAny(span: TextSpan, existing: readonly TextSpan[]): boolean {
  return existing.some((item) => spansOverlap(span, item));
}

function collectAllowlistedSpans(text: string): TextSpan[] {
  const spans: TextSpan[] = [];
  for (const pattern of ALLOWLIST_PATTERNS) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      spans.push({ start: match.index, end: match.index + match[0].length });
    }
  }
  return spans;
}

function addFullMatchReplacements(
  text: string,
  pattern: RegExp,
  secretType: SecretType,
  allowlisted: readonly TextSpan[],
  accepted: SecretReplacement[]
): void {
  pattern.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const value = match[0];
    const span: TextSpan = { start: match.index, end: match.index + value.length };
    if (!overlapsAny(span, allowlisted) && !overlapsAny(span, accepted)) {
      accepted.push({ ...span, secretType, secretValue: value });
    }
  }
}

function addGroup2Replacements(
  text: string,
  pattern: RegExp,
  secretType: SecretType,
  allowlisted: readonly TextSpan[],
  accepted: SecretReplacement[]
): void {
  pattern.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const prefix = match[1] ?? '';
    const value = match[2] ?? '';
    if (value.length === 0) {
      continue;
    }
    const start = match.index + prefix.length;
    const end = start + value.length;
    const span: TextSpan = { start, end };
    if (!overlapsAny(span, allowlisted) && !overlapsAny(span, accepted)) {
      accepted.push({ ...span, secretType, secretValue: value });
    }
  }
}

function shannonEntropy(value: string): number {
  const counts = new Map<string, number>();
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]!;
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / value.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function countCharacterClasses(value: string): number {
  let classes = 0;
  if (/[a-z]/.test(value)) classes += 1;
  if (/[A-Z]/.test(value)) classes += 1;
  if (/[0-9]/.test(value)) classes += 1;
  if (/[_+/=-]/.test(value)) classes += 1;
  return classes;
}

function isLikelyNonSecretHighEntropyToken(
  text: string,
  start: number,
  end: number,
  token: string
): boolean {
  if (token.length < HIGH_ENTROPY_MIN_LENGTH) {
    return true;
  }
  if (UUID_PATTERN.test(token) || ISO_DATE_PREFIX_PATTERN.test(token)) {
    return true;
  }
  // Ignore URLs or file paths without explicit secret assignment
  const lookbehind = text.slice(Math.max(0, start - 128), start);
  const contiguousPrefix = /\S*$/.exec(lookbehind)?.[0] ?? '';
  if (
    /^https?:\/\//i.test(contiguousPrefix) ||
    /^(?:\/|\.\/|\.\.\/|~\/)/.test(contiguousPrefix)
  ) {
    return true;
  }
  const following = text.slice(end, Math.min(text.length, end + 4));
  if (/^:\d+/.test(following) && contiguousPrefix.includes('://')) {
    return true;
  }
  // Ignore plain snake_case / kebab-case / PascalCase / camelCase identifiers without digits
  if (!/[0-9]/.test(token)) {
    return true;
  }
  return false;
}

function addHighEntropyReplacements(
  text: string,
  allowlisted: readonly TextSpan[],
  accepted: SecretReplacement[]
): void {
  HIGH_ENTROPY_CANDIDATE_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = HIGH_ENTROPY_CANDIDATE_PATTERN.exec(text)) !== null) {
    const value = match[0];
    const span: TextSpan = { start: match.index, end: match.index + value.length };
    if (overlapsAny(span, allowlisted) || overlapsAny(span, accepted)) {
      continue;
    }
    if (isLikelyNonSecretHighEntropyToken(text, span.start, span.end, value)) {
      continue;
    }
    if (countCharacterClasses(value) < 3) {
      continue;
    }
    if (shannonEntropy(value) < HIGH_ENTROPY_THRESHOLD) {
      continue;
    }
    accepted.push({
      ...span,
      secretType: 'api_key',
      secretValue: value
    });
  }
}

export function redactSecrets(text: string): SecretRedactionResult {
  if (text.length === 0) {
    return Object.freeze({
      redactedText: '',
      findings: Object.freeze([]),
      redactionCount: 0
    });
  }

  const allowlisted = collectAllowlistedSpans(text);
  const replacements: SecretReplacement[] = [];

  addFullMatchReplacements(text, PRIVATE_KEY_PATTERN, 'private_key', allowlisted, replacements);
  addGroup2Replacements(text, BEARER_HEADER_PATTERN, 'bearer_token', allowlisted, replacements);
  addGroup2Replacements(text, BEARER_STANDALONE_PATTERN, 'bearer_token', allowlisted, replacements);
  addGroup2Replacements(text, COOKIE_HEADER_PATTERN, 'browser_cookie', allowlisted, replacements);
  addGroup2Replacements(text, COOKIE_ASSIGNMENT_PATTERN, 'browser_cookie', allowlisted, replacements);
  addGroup2Replacements(
    text,
    CHROME_COOKIE_MARKER_PATTERN,
    'browser_cookie',
    allowlisted,
    replacements
  );
  addFullMatchReplacements(text, PROVIDER_API_KEY_PATTERN, 'api_key', allowlisted, replacements);
  addGroup2Replacements(
    text,
    GENERIC_SECRET_ASSIGNMENT_PATTERN,
    'api_key',
    allowlisted,
    replacements
  );
  addHighEntropyReplacements(text, allowlisted, replacements);

  if (replacements.length === 0) {
    return Object.freeze({
      redactedText: text,
      findings: Object.freeze([]),
      redactionCount: 0
    });
  }

  replacements.sort((a, b) => a.start - b.start);

  let cursor = 0;
  let redactedText = '';
  const uniqueFindings = new Map<string, SecretFinding>();

  for (const rep of replacements) {
    redactedText += text.slice(cursor, rep.start);
    redactedText += REDACTION_LABELS[rep.secretType];
    cursor = rep.end;

    const secretSha256 = sha256Hex(rep.secretValue);
    const dedupId = `${rep.secretType}:${secretSha256}`;
    if (!uniqueFindings.has(dedupId)) {
      uniqueFindings.set(
        dedupId,
        Object.freeze({
          secretType: rep.secretType,
          secretSha256
        })
      );
    }
  }
  redactedText += text.slice(cursor);

  return Object.freeze({
    redactedText,
    findings: Object.freeze(Array.from(uniqueFindings.values())),
    redactionCount: replacements.length
  });
}

export function buildSecurityTaskDeduplicationKey(
  notebookId: string,
  secretType: SecretType,
  secretSha256: Sha256Hex
): string {
  return `security:${notebookId.trim()}:${secretType}:${secretSha256}`;
}
