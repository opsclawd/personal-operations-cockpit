/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'domain-must-not-depend-on-outer-layers',
      comment: 'Domain layer must remain pure and must not import application, infrastructure, or presentation.',
      severity: 'error',
      from: { path: '^packages/domain/' },
      to: {
        path: '^packages/(application|infrastructure|presentation)/'
      }
    },
    {
      name: 'application-must-not-depend-on-infrastructure-or-presentation',
      comment: 'Application layer may depend on domain only, never infrastructure or presentation.',
      severity: 'error',
      from: { path: '^packages/application/' },
      to: {
        path: '^packages/(infrastructure|presentation)/'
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
      comment: 'Presentation layer must call application ports/use-cases, not infrastructure adapters directly.',
      severity: 'error',
      from: { path: '^packages/presentation/' },
      to: {
        path: '^packages/infrastructure/'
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
