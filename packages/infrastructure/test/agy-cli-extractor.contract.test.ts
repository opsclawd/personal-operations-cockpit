import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { SyncExtractionRequestDto } from '@cockpit/contracts';
import {
  AgyCliExtractorAdapter,
  AgyExtractorConfigError,
  AgyExtractorError,
  DEFAULT_AGY_EXTRACTION_TIMEOUT_MS,
  parseAgyExtractionTimeoutMs
} from '../src/index.js';

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeRequest(): SyncExtractionRequestDto {
  return {
    notebook: { notebookId: 'nb-manotick', notebookName: 'Manotick House' },
    pillar: 'manotick',
    updatedAt: '2026-01-08T06:30:00Z',
    contentSha256: 'a'.repeat(64),
    notebookContent: 'Confirm wire transfer by Friday.',
    contextIndex: {
      generatedAt: '2026-01-08T06:30:00Z',
      tokenBudget: 25_000,
      estimatedTokens: 120,
      truncatedOldestCount: 0,
      openAndSnoozedTasks: [],
      activeReferenceFacts: [],
      dismissedAndMergedTasks: [],
      recentDoneTasks: []
    }
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('AgyCliExtractorAdapter contract tests', () => {
  it('defaults timeout to 240000ms and rejects invalid AGY_EXTRACTION_TIMEOUT_MS (NEG-1)', () => {
    expect(parseAgyExtractionTimeoutMs({})).toBe(DEFAULT_AGY_EXTRACTION_TIMEOUT_MS);
    expect(parseAgyExtractionTimeoutMs({ AGY_EXTRACTION_TIMEOUT_MS: '45000' })).toBe(45_000);
    expect(() => parseAgyExtractionTimeoutMs({ AGY_EXTRACTION_TIMEOUT_MS: '0' })).toThrow(
      AgyExtractorConfigError
    );
    expect(() => parseAgyExtractionTimeoutMs({ AGY_EXTRACTION_TIMEOUT_MS: '-10' })).toThrow(
      AgyExtractorConfigError
    );
    expect(() => parseAgyExtractionTimeoutMs({ AGY_EXTRACTION_TIMEOUT_MS: 'abc' })).toThrow(
      AgyExtractorConfigError
    );
  });

  it('retries once on malformed JSON and validates strict Zod schema on retry', async () => {
    const workDir = createTempDir('cockpit-agy-retry-');
    const counterFile = join(workDir, 'attempts.txt');
    const binPath = join(workDir, 'agy');

    writeFileSync(
      binPath,
      `#!/usr/bin/env node
const fs = require('node:fs');
const counterFile = ${JSON.stringify(counterFile)};
const count = fs.existsSync(counterFile) ? Number(fs.readFileSync(counterFile, 'utf8')) + 1 : 1;
fs.writeFileSync(counterFile, String(count));
if (count === 1) {
  process.stdout.write('{malformed json');
  process.exit(0);
}
process.stdout.write(JSON.stringify({
  notebookId: 'nb-manotick',
  pillar: 'manotick',
  extractedAt: '2026-01-08T06:31:00Z',
  taskDeltas: [],
  factDeltas: []
}));
`,
      'utf8'
    );
    chmodSync(binPath, 0o755);

    const adapter = new AgyCliExtractorAdapter({ binary: binPath });
    const result = await adapter.extractDelta(makeRequest());

    expect(result).toEqual({
      notebookId: 'nb-manotick',
      pillar: 'manotick',
      extractedAt: '2026-01-08T06:31:00Z',
      taskDeltas: [],
      factDeltas: []
    });
    expect(readFileSync(counterFile, 'utf8')).toBe('2');
  });

  it('fails after exhausting its single malformed-JSON retry without exceeding 2 attempts', async () => {
    const workDir = createTempDir('cockpit-agy-fail-json-');
    const counterFile = join(workDir, 'attempts.txt');
    const binPath = join(workDir, 'agy');

    writeFileSync(
      binPath,
      `#!/usr/bin/env node
const fs = require('node:fs');
const counterFile = ${JSON.stringify(counterFile)};
const count = fs.existsSync(counterFile) ? Number(fs.readFileSync(counterFile, 'utf8')) + 1 : 1;
fs.writeFileSync(counterFile, String(count));
process.stdout.write('not-valid-json');
`,
      'utf8'
    );
    chmodSync(binPath, 0o755);

    const adapter = new AgyCliExtractorAdapter({ binary: binPath });
    await expect(adapter.extractDelta(makeRequest())).rejects.toMatchObject({
      name: 'AgyExtractorError',
      code: 'EXTRACTOR_MALFORMED_JSON',
      attempts: 2,
      retryCount: 1
    } satisfies Partial<AgyExtractorError>);
    expect(readFileSync(counterFile, 'utf8')).toBe('2');
  });

  it('rejects valid JSON that violates strict Zod schema without returning unvalidated output', async () => {
    const workDir = createTempDir('cockpit-agy-zod-');
    const binPath = join(workDir, 'agy');

    writeFileSync(
      binPath,
      `#!/usr/bin/env node
process.stdout.write(JSON.stringify({
  notebookId: 'nb-manotick',
  pillar: 'manotick',
  extractedAt: '2026-01-08T06:31:00Z',
  taskDeltas: [],
  factDeltas: [],
  unexpectedExtraField: true
}));
`,
      'utf8'
    );
    chmodSync(binPath, 0o755);

    const adapter = new AgyCliExtractorAdapter({ binary: binPath });
    await expect(adapter.extractDelta(makeRequest())).rejects.toMatchObject({
      code: 'EXTRACTOR_SCHEMA_VALIDATION_FAILED',
      attempts: 1,
      retryCount: 0
    });
  });

  it('terminates timed-out CLI process and enforces shared per-pillar AGY_EXTRACTION_TIMEOUT_MS', async () => {
    const workDir = createTempDir('cockpit-agy-timeout-');
    const counterFile = join(workDir, 'attempts.txt');
    const binPath = join(workDir, 'agy');

    writeFileSync(
      binPath,
      `#!/usr/bin/env node
const fs = require('node:fs');
const counterFile = ${JSON.stringify(counterFile)};
const count = fs.existsSync(counterFile) ? Number(fs.readFileSync(counterFile, 'utf8')) + 1 : 1;
fs.writeFileSync(counterFile, String(count));
setTimeout(() => {
  process.stdout.write('{}');
  process.exit(0);
}, 5000);
`,
      'utf8'
    );
    chmodSync(binPath, 0o755);

    const adapter = new AgyCliExtractorAdapter({
      binary: binPath,
      env: { AGY_EXTRACTION_TIMEOUT_MS: '120' }
    });

    await expect(adapter.extractDelta(makeRequest())).rejects.toMatchObject({
      code: 'EXTRACTOR_TIMEOUT'
    });
    expect(readFileSync(counterFile, 'utf8')).toBe('1');
  });

  it('escalates to SIGKILL when a timed-out CLI process ignores SIGTERM', async () => {
    const workDir = createTempDir('cockpit-agy-sigkill-');
    const pidFile = join(workDir, 'pid.txt');
    const binPath = join(workDir, 'agy');

    writeFileSync(
      binPath,
      `#!/usr/bin/env node
const fs = require('node:fs');
fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
process.on('SIGTERM', () => {
  // Intentionally ignore SIGTERM to verify SIGKILL escalation.
});
setInterval(() => {}, 1000);
`,
      'utf8'
    );
    chmodSync(binPath, 0o755);

    const adapter = new AgyCliExtractorAdapter({
      binary: binPath,
      env: { AGY_EXTRACTION_TIMEOUT_MS: '400' }
    });

    await expect(adapter.extractDelta(makeRequest())).rejects.toMatchObject({
      code: 'EXTRACTOR_TIMEOUT'
    });

    const pid = Number(readFileSync(pidFile, 'utf8'));
    await new Promise((r) => setTimeout(r, 400));
    expect(() => process.kill(pid, 0)).toThrow();
  });
});
