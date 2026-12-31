import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertReadOnlyNlmCommand,
  ReadOnlyKnowledgeSourceViolationError,
  verifyNlmCliContract
} from '../src/index.js';

const tempDirs: string[] = [];

function createStubNlmBinary(scriptBody: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'cockpit-nlm-stub-'));
  tempDirs.push(dir);
  const binPath = join(dir, 'nlm');
  writeFileSync(binPath, `#!/usr/bin/env node\n${scriptBody}`, 'utf8');
  chmodSync(binPath, 0o755);
  return binPath;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('nlm CLI contract verification & read-only guard', () => {
  it('enforces read-only allowlist and --new-conversation on nlm commands', () => {
    expect(() => assertReadOnlyNlmCommand(['auth', 'refresh'])).not.toThrow();
    expect(() => assertReadOnlyNlmCommand(['login', '--check'])).not.toThrow();
    expect(() => assertReadOnlyNlmCommand(['notebook', 'list', '--json'])).not.toThrow();
    expect(() =>
      assertReadOnlyNlmCommand(['notebook', 'query', 'nb-1', 'prompt', '--new-conversation'])
    ).not.toThrow();

    expect(() =>
      assertReadOnlyNlmCommand(['notebook', 'query', 'nb-1', 'prompt'])
    ).toThrow(ReadOnlyKnowledgeSourceViolationError);

    for (const mutatingArgs of [
      ['notebook', 'create', 'New'],
      ['notebook', 'delete', 'nb-1'],
      ['note', 'add', 'nb-1', 'text'],
      ['source', 'upload', 'nb-1', 'file.pdf']
    ]) {
      expect(() => assertReadOnlyNlmCommand(mutatingArgs)).toThrow(
        ReadOnlyKnowledgeSourceViolationError
      );
    }
  });

  it('confirms exit codes for valid/invalid auth states and detects missing --tags / updatedAt fallback', async () => {
    const invalidProfileDir = mkdtempSync(join(tmpdir(), 'cockpit-invalid-prof-'));
    tempDirs.push(invalidProfileDir);

    const stubBin = createStubNlmBinary(`
const args = process.argv.slice(2);
const profile = process.env.NLM_CHROME_PROFILE_DIR || '';
if (args[0] === '--version') {
  console.log('nlm 0.3.1');
  process.exit(0);
}
if (args[0] === 'auth' && args[1] === 'refresh') {
  process.exit(profile.includes('invalid') ? 2 : 0);
}
if (args[0] === 'login' && args[1] === '--check') {
  process.exit(profile.includes('invalid') ? 3 : 0);
}
if (args.includes('--help')) {
  console.log('Usage: nlm notebook query <id> <prompt> --new-conversation');
  process.exit(0);
}
if (args[0] === 'notebook' && args[1] === 'list') {
  console.log(JSON.stringify([{ id: 'nb-1', name: 'Manotick' }]));
  process.exit(0);
}
process.exit(1);
`);

    const caps = await verifyNlmCliContract({
      binary: stubBin,
      pinnedVersion: '0.3.1',
      invalidAuthProfileDir: invalidProfileDir,
      now: () => '2026-01-08T06:00:00Z'
    });

    expect(caps).toEqual({
      checkedAt: '2026-01-08T06:00:00Z',
      binary: stubBin,
      installedVersion: '0.3.1',
      pinnedVersion: '0.3.1',
      versionMatches: true,
      authCheckCommand: 'auth refresh',
      authRefreshExitCode: 0,
      loginCheckExitCode: 0,
      invalidAuthExitCodes: {
        authRefresh: 2,
        loginCheck: 3
      },
      supportsTags: false,
      supportsNewConversation: true,
      supportsUpdatedAtTimestamps: false,
      fallbackRequired: {
        localPillarMapping: true,
        localSha256Hashing: true
      }
    });
  });

  it('detects full CLI support when --tags, --new-conversation, and updatedAt are present', async () => {
    const stubBin = createStubNlmBinary(`
const args = process.argv.slice(2);
if (args[0] === '--version') {
  console.log('0.3.1');
  process.exit(0);
}
if (args[0] === 'auth' && args[1] === 'refresh') process.exit(0);
if (args[0] === 'login' && args[1] === '--check') process.exit(0);
if (args.includes('--help')) {
  console.log('Options: --tags --new-conversation');
  process.exit(0);
}
if (args[0] === 'notebook' && args[1] === 'list') {
  console.log(JSON.stringify([{ id: 'nb-1', name: 'Manotick', tags: ['pillar:manotick'], updatedAt: '2026-01-08T06:00:00Z' }]));
  process.exit(0);
}
process.exit(1);
`);

    const caps = await verifyNlmCliContract({
      binary: stubBin,
      pinnedVersion: '0.3.1'
    });

    expect(caps.supportsTags).toBe(true);
    expect(caps.supportsNewConversation).toBe(true);
    expect(caps.supportsUpdatedAtTimestamps).toBe(true);
    expect(caps.fallbackRequired).toEqual({
      localPillarMapping: false,
      localSha256Hashing: false
    });
  });
});
