import { createHash } from 'node:crypto';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DomainValidationError } from '@cockpit/domain';
import { NlmCliAdapter } from '../src/index.js';

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('NlmCliAdapter contract tests', () => {
  it('executes notebook queries strictly sequentially with --new-conversation and computes local SHA-256 fallback', async () => {
    const workDir = createTempDir('cockpit-nlm-adapter-');
    const lockFile = join(workDir, 'active.lock');
    const logFile = join(workDir, 'invocations.jsonl');
    const binPath = join(workDir, 'nlm');

    writeFileSync(
      binPath,
      `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const lockFile = ${JSON.stringify(lockFile)};
const logFile = ${JSON.stringify(logFile)};

if (args[0] === 'notebook' && args[1] === 'list') {
  console.log(JSON.stringify([
    { id: 'nb-manotick', name: 'Manotick House' },
    { id: 'nb-auto', name: 'Auto Fleet' }
  ]));
  process.exit(0);
}

if (args[0] === 'notebook' && args[1] === 'query') {
  if (fs.existsSync(lockFile)) {
    console.error('PARALLEL_EXECUTION_DETECTED');
    process.exit(99);
  }
  fs.writeFileSync(lockFile, args[2]);
  fs.appendFileSync(logFile, JSON.stringify({ args }) + '\\n');
  setTimeout(() => {
    fs.unlinkSync(lockFile);
    console.log(JSON.stringify({
      notebookId: args[2],
      notebookName: args[2] === 'nb-manotick' ? 'Manotick House' : 'Auto Fleet',
      content: 'Content for ' + args[2]
    }));
    process.exit(0);
  }, 40);
}
`,
      'utf8'
    );
    chmodSync(binPath, 0o755);

    const adapter = new NlmCliAdapter({
      binary: binPath,
      fallbackPillarMap: {
        'nb-manotick': 'manotick',
        'nb-auto': 'auto'
      },
      now: () => '2026-01-08T06:30:00Z'
    });

    const descriptors = await adapter.listNotebooks();
    expect(descriptors).toEqual([
      {
        notebookId: 'nb-manotick',
        notebookName: 'Manotick House',
        tags: [],
        pillar: 'manotick'
      },
      {
        notebookId: 'nb-auto',
        notebookName: 'Auto Fleet',
        tags: [],
        pillar: 'auto'
      }
    ]);

    // Trigger concurrent calls to prove NlmCliAdapter serializes them on the wire.
    const [snap1, snap2] = await Promise.all([
      adapter.fetchNotebookSnapshot('nb-manotick'),
      adapter.fetchNotebookSnapshot('nb-auto')
    ]);

    expect(snap1.updatedAt).toBeUndefined();
    expect(snap1.updatedAtSource).toBe('local_fetch_fallback');
    expect(snap1.fetchedAt).toBe('2026-01-08T06:30:00Z');
    expect(snap1.pillar).toBe('manotick');
    expect(snap1.contentSha256).toBe(
      createHash('sha256').update('Content for nb-manotick', 'utf8').digest('hex')
    );

    expect(snap2.pillar).toBe('auto');
    expect(snap2.contentSha256).toBe(
      createHash('sha256').update('Content for nb-auto', 'utf8').digest('hex')
    );

    const lines = readFileSync(logFile, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      const parsed = JSON.parse(line) as { args: string[] };
      expect(parsed.args).toContain('--new-conversation');
    }
  });

  it('rejects unmapped notebooks when --tags are absent (NEG-1)', async () => {
    const workDir = createTempDir('cockpit-nlm-unmapped-');
    const binPath = join(workDir, 'nlm');
    writeFileSync(
      binPath,
      `#!/usr/bin/env node
console.log(JSON.stringify([{ id: 'nb-unknown', name: 'Unknown', tags: [] }]));
`,
      'utf8'
    );
    chmodSync(binPath, 0o755);

    const adapter = new NlmCliAdapter({ binary: binPath });
    await expect(adapter.listNotebooks()).rejects.toThrow(DomainValidationError);
  });

  it('throws DomainValidationError on malformed updatedAt in valid JSON query stdout', async () => {
    const workDir = createTempDir('cockpit-nlm-bad-ts-');
    const binPath = join(workDir, 'nlm');
    writeFileSync(
      binPath,
      `#!/usr/bin/env node
console.log(JSON.stringify({
  notebookName: 'Manotick',
  tags: ['pillar:manotick'],
  updatedAt: 'not-an-iso-timestamp',
  content: 'Some content'
}));
`,
      'utf8'
    );
    chmodSync(binPath, 0o755);

    const adapter = new NlmCliAdapter({ binary: binPath });
    await expect(adapter.fetchNotebookSnapshot('nb-manotick')).rejects.toThrow(
      DomainValidationError
    );
  });

  it('returns non-zero exit code metadata and remediation commands on auth failure', async () => {
    const workDir = createTempDir('cockpit-nlm-auth-fail-');
    const binPath = join(workDir, 'nlm');
    writeFileSync(
      binPath,
      `#!/usr/bin/env node
console.error('Chrome profile session expired');
process.exit(4);
`,
      'utf8'
    );
    chmodSync(binPath, 0o755);

    const adapter = new NlmCliAdapter({ binary: binPath });
    const status = await adapter.checkAuth();
    expect(status).toEqual({
      authenticated: false,
      exitCode: 4,
      command: 'nlm auth refresh',
      message: 'Chrome profile session expired',
      remediationCommands: ['nlm auth refresh', 'nlm login'],
      remediationCommand: 'nlm auth refresh'
    });
  });
});
