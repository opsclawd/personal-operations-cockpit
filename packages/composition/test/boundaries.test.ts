import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GetCockpitHealthUseCase, type ISyncRunRepository } from '@cockpit/application';
import { AccessBoundaryConfigError } from '@cockpit/infrastructure';
import { createCockpitDashboardRoutes } from '@cockpit/presentation';
import { createWebCompositionRoot } from '../src/index.js';

function collectTsFiles(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      files.push(full);
    }
  }
  return files;
}

describe('Single-operator architecture & boundary assertions', () => {
  it('ensures domain, contracts, application, and presentation have zero @prisma/client imports', () => {
    const packagesRoot = resolve(import.meta.dirname, '../..');
    for (const pkg of ['domain', 'contracts', 'application', 'presentation']) {
      const files = collectTsFiles(join(packagesRoot, pkg, 'src'));
      for (const file of files) {
        const content = readFileSync(file, 'utf8');
        expect(content).not.toContain('@prisma/client');
      }
    }
  });

  it('ensures Prisma schema contains zero multi-user, RBAC, or team collaboration models', () => {
    const schemaPath = resolve(
      import.meta.dirname,
      '../../infrastructure/prisma/schema.prisma'
    );
    const schema = readFileSync(schemaPath, 'utf8');
    expect(schema).not.toMatch(/\bmodel\s+(User|Role|Permission|Team|Organization)\b/i);
  });

  it('rejects public bind host at web composition root startup when auth gate is disabled', () => {
    expect(() =>
      createWebCompositionRoot({
        env: {
          COCKPIT_BIND_HOST: '0.0.0.0',
          COCKPIT_AUTH_ENABLED: 'false'
        }
      })
    ).toThrow(AccessBoundaryConfigError);
  });

  it('does not expose multi-user login, registration, RBAC, or team routes', async () => {
    const dispatch = createCockpitDashboardRoutes({
      healthUseCase: new GetCockpitHealthUseCase({ ping: async () => true }),
      syncRunRepository: {
        findNotebookSyncState: async () => null,
        findAllNotebookSyncStates: async () => [],
        saveNotebookSyncState: async () => undefined,
        recordSyncRun: async () => undefined,
        findSyncRunById: async () => null,
        listSyncRuns: async () => [],
        findLatestSyncRun: async () => null,
        findLatestSuccessfulSyncRun: async () => null,
        pruneSyncRunsOlderThan: async () => 0,
        acquireSyncLease: async () => ({ acquired: true, expiredStaleRunIds: [] }),
        releaseSyncLease: async () => undefined
      } satisfies ISyncRunRepository
    });

    for (const path of ['/login', '/register', '/users', '/roles', '/teams']) {
      const res = await dispatch('GET', path);
      expect(res.statusCode).toBe(404);
    }
  });

  it('enforces read-only-knowledge-source-policy in infrastructure sync adapters', () => {
    const packagesRoot = resolve(import.meta.dirname, '../..');
    const nlmAdapterSrc = readFileSync(
      join(packagesRoot, 'infrastructure/src/sync/nlm-cli-adapter.ts'),
      'utf8'
    );
    expect(nlmAdapterSrc).toContain('runReadOnlyNlmProcess');
    expect(nlmAdapterSrc).toContain('--new-conversation');
    expect(nlmAdapterSrc).not.toMatch(/execReadOnlyNlm\(\[\s*['"](?:create|delete|add|update|remove|rename|share|upload|note)['"]/);
  });

  it('enforces transactional-pillar-isolation, zero-secret-persistence-policy, and sync-worker CLI boundaries', () => {
    const packagesRoot = resolve(import.meta.dirname, '../..');
    const repoRoot = resolve(packagesRoot, '..');

    const syncWorkerFiles = collectTsFiles(join(repoRoot, 'apps/sync-worker/src'));
    for (const file of syncWorkerFiles) {
      const content = readFileSync(file, 'utf8');
      expect(content).not.toContain('@prisma/client');
      expect(content).not.toContain('@cockpit/infrastructure');
    }

    const orchestratorSrc = readFileSync(
      join(packagesRoot, 'application/src/sync-pipeline/orchestrate-delta-sync.ts'),
      'utf8'
    );
    expect(orchestratorSrc).toContain('runInTransaction');
    expect(orchestratorSrc).toContain('redactSecrets');
    expect(orchestratorSrc).toContain('redactSyncDeltaEnvelope');

    const preflightSrc = readFileSync(
      join(packagesRoot, 'application/src/sync/preflight-auth.ts'),
      'utf8'
    );
    expect(preflightSrc).toContain('redactSecrets');
  });
});
