import { pathToFileURL } from 'node:url';
import { redactSecrets } from '@cockpit/domain';
import { createWebCompositionRoot, type WebCompositionRoot } from './web.js';

export interface WebServerCliDependencies {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly createWebRoot?: (
    env: Readonly<Record<string, string | undefined>>
  ) => WebCompositionRoot;
  readonly stdout?: (line: string) => void;
  readonly stderr?: (line: string) => void;
  readonly registerSignalHandler?: (signal: NodeJS.Signals, handler: () => void) => void;
}

export interface RunningWebServerHandle {
  readonly url: string;
  readonly bindHost: string;
  readonly port: number;
  readonly authEnabled: boolean;
  stop(): Promise<void>;
}

export async function startWebServerCli(
  argv: readonly string[],
  deps: WebServerCliDependencies = {}
): Promise<RunningWebServerHandle | { readonly help: true }> {
  const stdout = deps.stdout ?? ((line: string) => console.log(line));
  const stderr = deps.stderr ?? ((line: string) => console.error(line));

  if (argv.includes('--help') || argv.includes('-h')) {
    stdout(
      'Usage: cockpit-web (configure via DATABASE_URL, COCKPIT_BIND_HOST, COCKPIT_PORT, COCKPIT_TIME_ZONE, COCKPIT_AUTH_ENABLED)'
    );
    return { help: true };
  }

  const env = deps.env ?? process.env;

  try {
    const root = (deps.createWebRoot ?? ((e) => createWebCompositionRoot({ env: e })))(env);
    const addr = await root.start();
    const host = root.accessConfig.bindHost;
    const url = `http://${host.includes(':') ? `[${host}]` : host}:${addr.port}`;
    stdout(
      JSON.stringify({
        event: 'cockpit_web_started',
        url,
        bindHost: host,
        port: addr.port,
        authEnabled: root.accessConfig.authEnabled
      })
    );

    let stopping: Promise<void> | undefined;
    const stop = (): Promise<void> => {
      if (!stopping) {
        stopping = root.stop();
      }
      return stopping;
    };

    const registerSignal =
      deps.registerSignalHandler ??
      ((signal: NodeJS.Signals, handler: () => void) => {
        process.once(signal, handler);
      });

    const handleSignal = (): void => {
      stop()
        .then(() => {
          stdout(JSON.stringify({ event: 'cockpit_web_stopped' }));
        })
        .catch((error) => {
          const message = error instanceof Error ? error.message : String(error);
          stderr(redactSecrets(message).redactedText);
          process.exitCode = 1;
        });
    };

    registerSignal('SIGINT', handleSignal);
    registerSignal('SIGTERM', handleSignal);

    return {
      url,
      bindHost: host,
      port: addr.port,
      authEnabled: root.accessConfig.authEnabled,
      stop
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stderr(redactSecrets(message).redactedText);
    throw error;
  }
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  startWebServerCli(process.argv.slice(2)).catch(() => {
    process.exitCode = 1;
  });
}
