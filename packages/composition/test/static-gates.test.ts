import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ESLint } from 'eslint';
import ts from 'typescript';

const REPO_ROOT = resolve(import.meta.dirname, '../../..');

describe('Static Quality Gates (strict TS, ESLint, dependency-cruiser)', () => {
  it('enforces strict: true in tsconfig.base.json and all workspace packages', () => {
    const baseConfig = JSON.parse(
      readFileSync(join(REPO_ROOT, 'tsconfig.base.json'), 'utf8')
    ) as { compilerOptions?: { strict?: boolean } };
    expect(baseConfig.compilerOptions?.strict).toBe(true);

    for (const pkg of [
      'domain',
      'contracts',
      'application',
      'infrastructure',
      'presentation',
      'composition'
    ]) {
      const pkgTsConfig = JSON.parse(
        readFileSync(join(REPO_ROOT, 'packages', pkg, 'tsconfig.json'), 'utf8')
      ) as { extends?: string; compilerOptions?: { strict?: boolean } };
      expect(pkgTsConfig.extends).toContain('tsconfig.base.json');
      expect(pkgTsConfig.compilerOptions?.strict).not.toBe(false);
    }
  });

  it('rejects strict TypeScript type errors in memory', () => {
    const fileName = join(REPO_ROOT, 'packages/domain/src/__synthetic_strict_check.ts');
    const source = 'export function bad(x) { const y: string = null; return x + y; }\n';
    const options: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      strict: true,
      noEmit: true
    };
    const host = ts.createCompilerHost(options);
    const originalGetSourceFile = host.getSourceFile.bind(host);
    host.getSourceFile = (name, languageVersion) => {
      if (name === fileName) {
        return ts.createSourceFile(name, source, languageVersion);
      }
      return originalGetSourceFile(name, languageVersion);
    };
    const program = ts.createProgram([fileName], options, host);
    const diagnostics = ts.getPreEmitDiagnostics(program);
    expect(diagnostics.length).toBeGreaterThan(0);
  }, 20_000);

  it('rejects ESLint violations using the repository eslint.config.mjs', async () => {
    const eslint = new ESLint({ cwd: REPO_ROOT });
    const results = await eslint.lintText(
      'const unusedVar = 42;\nexport const ok = 1;\n',
      { filePath: join(REPO_ROOT, 'packages/domain/src/synthetic-lint-check.ts') }
    );
    const errorCount = results.reduce((sum, r) => sum + r.errorCount, 0);
    expect(errorCount).toBeGreaterThan(0);
  });

  it('defines all required Clean Architecture forbidden rules in .dependency-cruiser.cjs', () => {
    const require = createRequire(import.meta.url);
    const depCruiseConfig = require(join(REPO_ROOT, '.dependency-cruiser.cjs')) as {
      forbidden: Array<{
        name: string;
        severity: string;
        from?: { path?: string };
        to?: { path?: string; circular?: boolean };
      }>;
    };

    const ruleNames = new Set(depCruiseConfig.forbidden.map((r) => r.name));
    expect(ruleNames.has('domain-must-not-depend-on-outer-layers')).toBe(true);
    expect(ruleNames.has('domain-zero-external-dependencies')).toBe(true);
    expect(ruleNames.has('contracts-must-not-depend-on-outer-layers')).toBe(true);
    expect(ruleNames.has('application-must-not-depend-on-infrastructure-or-presentation')).toBe(
      true
    );
    expect(ruleNames.has('infrastructure-must-not-depend-on-presentation')).toBe(true);
    expect(ruleNames.has('presentation-must-not-depend-on-infrastructure')).toBe(true);
    expect(ruleNames.has('no-inner-layer-depends-on-composition')).toBe(true);
    expect(ruleNames.has('no-circular')).toBe(true);

    const domainRule = depCruiseConfig.forbidden.find(
      (r) => r.name === 'domain-must-not-depend-on-outer-layers'
    )!;
    expect(domainRule.severity).toBe('error');
    expect(new RegExp(domainRule.from!.path!).test('packages/domain/src/tasks/task.ts')).toBe(
      true
    );
    expect(
      new RegExp(domainRule.to!.path!).test('packages/infrastructure/src/persistence/repo.ts')
    ).toBe(true);
  });
});
