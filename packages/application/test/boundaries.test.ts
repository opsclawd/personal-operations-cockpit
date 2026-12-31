import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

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

const FORBIDDEN_IMPORTS = [
  'next',
  'prisma',
  '@prisma/client',
  'express',
  'fastify',
  'commander',
  'yargs',
  'zod',
  'eventstore',
  'bullmq',
  'amqplib',
  'kafkajs'
];

describe('Clean Architecture zero-framework domain & application isolation', () => {
  it('verifies packages/domain/src has zero external or framework imports', () => {
    const domainSrc = resolve(import.meta.dirname, '../../domain/src');
    const files = collectTsFiles(domainSrc);
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      const imports = Array.from(content.matchAll(/from\s+['"]([^'"]+)['"]/g)).map(
        (m) => m[1] ?? ''
      );
      for (const imp of imports) {
        expect(imp.startsWith('.'), `Unexpected non-relative import "${imp}" in ${file}`).toBe(
          true
        );
      }
    }
  });

  it('verifies packages/application/src only imports @cockpit/domain, @cockpit/contracts, or relative paths', () => {
    const appSrc = resolve(import.meta.dirname, '../src');
    const files = collectTsFiles(appSrc);
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      const imports = Array.from(content.matchAll(/from\s+['"]([^'"]+)['"]/g)).map(
        (m) => m[1] ?? ''
      );
      for (const imp of imports) {
        const allowed =
          imp.startsWith('.') ||
          imp === '@cockpit/domain' ||
          imp === '@cockpit/contracts';
        expect(allowed, `Forbidden import "${imp}" in ${file}`).toBe(true);
        expect(FORBIDDEN_IMPORTS.includes(imp)).toBe(false);
      }
    }
  });
});
