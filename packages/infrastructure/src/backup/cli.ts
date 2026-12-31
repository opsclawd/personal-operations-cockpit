import { redactDatabaseCredentials, runPgDumpBackup } from './pg-dump-backup.js';

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL ?? '';
  const outputDir = process.env.COCKPIT_BACKUP_DIR ?? './backups';
  const retentionDays = process.env.COCKPIT_BACKUP_RETENTION_DAYS
    ? Number(process.env.COCKPIT_BACKUP_RETENTION_DAYS)
    : 30;

  try {
    const result = await runPgDumpBackup({
      databaseUrl,
      outputDir,
      retentionDays
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (error) {
    const message =
      error instanceof Error
        ? redactDatabaseCredentials(error.message, databaseUrl)
        : 'Unknown backup error';
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}

void main();
