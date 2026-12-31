import { verifyNlmCliContract } from './nlm-cli-contract.js';

async function main(): Promise<void> {
  const binary = process.env.NLM_CLI_BINARY ?? 'nlm';
  const pinnedVersion = process.env.NLM_CLI_PINNED_VERSION;
  const chromeProfileDir = process.env.NLM_CHROME_PROFILE_DIR;
  const probeInvalidAuth = process.argv.includes('--probe-invalid-auth');

  try {
    const capabilities = await verifyNlmCliContract({
      binary,
      pinnedVersion,
      chromeProfileDir,
      probeInvalidAuth
    });
    process.stdout.write(`${JSON.stringify(capabilities, null, 2)}\n`);
    if (!capabilities.versionMatches || !capabilities.supportsNewConversation) {
      process.exitCode = 1;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`nlm CLI contract verification failed: ${message}\n`);
    process.exitCode = 1;
  }
}

void main();
