/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'domain-must-not-depend-on-outer-layers',
      comment:
        'Domain layer must remain pure and must not import contracts, application, infrastructure, or presentation.',
      severity: 'error',
      from: { path: '^packages/domain/' },
      to: {
        path: '^packages/(contracts|application|infrastructure|presentation)/'
      }
    },
    {
      name: 'domain-zero-external-dependencies',
      comment:
        'Domain layer must have zero third-party/framework/ORM/HTTP/CLI runtime dependencies.',
      severity: 'error',
      from: { path: '^packages/domain/src/' },
      to: {
        path: 'node_modules/'
      }
    },
    {
      name: 'contracts-must-not-depend-on-outer-layers',
      comment:
        'Shared contracts may depend only on domain and zod, never application, infrastructure, or presentation.',
      severity: 'error',
      from: { path: '^packages/contracts/' },
      to: {
        path: '^packages/(application|infrastructure|presentation)/'
      }
    },
    {
      name: 'application-must-not-depend-on-infrastructure-or-presentation',
      comment:
        'Application layer may depend on domain and contracts only, never infrastructure or presentation.',
      severity: 'error',
      from: { path: '^packages/application/' },
      to: {
        path: '^packages/(infrastructure|presentation)/'
      }
    },
    {
      name: 'application-zero-framework-isolation',
      comment:
        'Application layer must not import framework, ORM, HTTP, or CLI libraries.',
      severity: 'error',
      from: { path: '^packages/application/src/' },
      to: {
        path: 'node_modules/'
      }
    },
    {
      name: 'domain-bounded-module-encapsulation',
      comment:
        'Bounded modules (tasks, reference, sync) in domain must not cross-import each other internals.',
      severity: 'error',
      from: { path: '^packages/domain/src/(tasks|reference|sync)/' },
      to: {
        path: '^packages/domain/src/(?!shared/|$1/)[^/]+/'
      }
    },
    {
      name: 'application-bounded-module-encapsulation',
      comment:
        'Bounded modules (tasks, reference, sync) in application must not cross-import each other internals.',
      severity: 'error',
      from: { path: '^packages/application/src/(tasks|reference|sync)/' },
      to: {
        path: '^packages/application/src/(?!$1/)[^/]+/'
      }
    },
    {
      name: 'infrastructure-must-not-depend-on-presentation',
      comment: 'Infrastructure adapters must not depend on presentation.',
      severity: 'error',
      from: { path: '^packages/infrastructure/' },
      to: {
        path: '^packages/presentation/'
      }
    },
    {
      name: 'presentation-must-not-depend-on-infrastructure',
      comment:
        'Presentation layer must call application ports/use-cases, not infrastructure adapters directly.',
      severity: 'error',
      from: { path: '^packages/presentation/' },
      to: {
        path: '^packages/infrastructure/'
      }
    },
    {
      name: 'no-inner-layer-depends-on-composition',
      comment:
        'Only composition root may wire outer layers; inner layers must not depend on composition.',
      severity: 'error',
      from: {
        path: '^packages/(domain|contracts|application|infrastructure|presentation)/'
      },
      to: {
        path: '^packages/composition/'
      }
    },
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true }
    }
  ],
  options: {
    doNotFollow: {
      path: 'node_modules'
    },
    tsPreCompilationDeps: true,
    tsConfig: {
      fileName: 'tsconfig.base.json'
    }
  }
};
