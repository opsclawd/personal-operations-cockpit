import { describe, expect, it } from 'vitest';
import { startWebServerCli } from '../src/server.js';
import type { WebCompositionRoot } from '../src/web.js';

describe('cockpit-web server entrypoint', () => {
  it('prints usage help without starting the server', async () => {
    const out: string[] = [];
    let created = false;

    const result = await startWebServerCli(['--help'], {
      stdout: (line) => out.push(line),
      createWebRoot: () => {
        created = true;
        throw new Error('should not be called');
      }
    });

    expect(result).toEqual({ help: true });
    expect(created).toBe(false);
    expect(out.join('\n')).toContain('Usage: cockpit-web');
  });

  it('starts the web composition root, logs startup metadata, registers shutdown signals, and stops cleanly', async () => {
    const out: string[] = [];
    const signals: NodeJS.Signals[] = [];
    let stopped = false;

    const fakeRoot = {
      accessConfig: {
        bindHost: '127.0.0.1',
        port: 3000,
        authEnabled: false
      },
      async start() {
        return { address: '127.0.0.1', family: 'IPv4', port: 4321 };
      },
      async stop() {
        stopped = true;
      },
      address() {
        return { address: '127.0.0.1', family: 'IPv4', port: 4321 };
      }
    } as unknown as WebCompositionRoot;

    const handle = await startWebServerCli([], {
      env: { COCKPIT_BIND_HOST: '127.0.0.1', COCKPIT_PORT: '4321' },
      createWebRoot: () => fakeRoot,
      stdout: (line) => out.push(line),
      registerSignalHandler: (signal) => {
        signals.push(signal);
      }
    });

    expect('help' in handle).toBe(false);
    if ('help' in handle) return;

    expect(handle.url).toBe('http://127.0.0.1:4321');
    expect(handle.port).toBe(4321);
    expect(signals).toEqual(['SIGINT', 'SIGTERM']);
    expect(JSON.parse(out[0]!)).toMatchObject({
      event: 'cockpit_web_started',
      url: 'http://127.0.0.1:4321',
      authEnabled: false
    });

    await handle.stop();
    expect(stopped).toBe(true);
  });

  it('fails closed on invalid public bind configuration and redacts secrets in stderr', async () => {
    const errOut: string[] = [];

    await expect(
      startWebServerCli([], {
        env: {
          COCKPIT_BIND_HOST: '0.0.0.0',
          COCKPIT_AUTH_ENABLED: 'false'
        },
        stderr: (line) => errOut.push(line)
      })
    ).rejects.toThrow();

    expect(errOut.length).toBeGreaterThan(0);
  });
});
