import type { SyncHealthBannerDto } from '@cockpit/contracts';
import {
  escapeHtml,
  formatStalenessAge,
  formatSyncTimestamp,
  formatTimeOnly
} from './html.js';

export function renderSyncHealthBanner(
  banner: SyncHealthBannerDto,
  timeZone: string
): string {
  if (banner.state === 'never_synced') {
    return `<section class="sync-bar" role="region" aria-label="Sync health status">
  <div class="sync-bar-inner">
    <div class="sync-bar-healthy-text">
      <span class="sync-bar-timestamp">Sync pending</span>
      <span class="sync-bar-delta">${escapeHtml(banner.summaryText)}</span>
    </div>
  </div>
</section>`;
  }

  if (banner.state === 'healthy') {
    const syncTime = banner.lastSuccessfulSyncAt ?? banner.lastSyncedAt ?? '';
    const timeLabel = syncTime ? `Synced at ${formatTimeOnly(syncTime, timeZone)}` : 'Synced';
    return `<section class="sync-bar" role="region" aria-label="Sync health status">
  <div class="sync-bar-inner">
    <div class="sync-bar-healthy-text">
      <span class="sync-bar-timestamp">${escapeHtml(timeLabel)}</span>
      <span class="sync-bar-delta">${escapeHtml(banner.summaryText)}</span>
    </div>
  </div>
</section>`;
  }

  const ageLabel =
    banner.stalenessMinutes !== undefined
      ? formatStalenessAge(banner.stalenessMinutes)
      : 'unknown age';
  const lastOkTime = banner.lastSuccessfulSyncAt
    ? `, ${formatSyncTimestamp(banner.lastSuccessfulSyncAt, timeZone)}`
    : '';

  if (banner.state === 'failed' && banner.failureKind === 'failed_auth') {
    const commands = banner.remediationCommands;
    const primaryCmd = commands[0] ?? 'nlm auth refresh';
    const fallbackCmd = commands[1] ?? 'nlm login';

    return `<section class="sync-bar is-failed" role="alert" aria-label="Sync failed">
  <div class="sync-bar-inner">
    <div class="sync-failed-copy">
      <h2 class="sync-failed-title">Sync failed: NotebookLM sign-in expired</h2>
      <p class="sync-failed-detail">You are seeing data from ${escapeHtml(ageLabel)}${escapeHtml(lastOkTime)}. Today&apos;s run stopped before changing anything. Existing tasks and reference facts stay readable, and you can still triage them while sync is paused.</p>
    </div>
    <div class="sync-failed-commands">
      <div class="sync-command-row">
        <span class="sync-command-hint">On your workstation, run</span>
        <button type="button" class="sync-command-btn" data-copy-command="${escapeHtml(primaryCmd)}" aria-label="Copy ${escapeHtml(primaryCmd)}">
          <span>${escapeHtml(primaryCmd)}</span>
          <span class="sync-command-copy-tag">Copy</span>
        </button>
      </div>
      <div class="sync-command-row">
        <span class="sync-command-hint">If that fails, run</span>
        <button type="button" class="sync-command-btn" data-copy-command="${escapeHtml(fallbackCmd)}" aria-label="Copy ${escapeHtml(fallbackCmd)}">
          <span>${escapeHtml(fallbackCmd)}</span>
          <span class="sync-command-copy-tag">Copy</span>
        </button>
      </div>
    </div>
  </div>
</section>`;
  }

  if (banner.state === 'failed' && banner.failureKind === 'failed_extraction') {
    const pillarErrors = banner.pillarErrors ?? [];
    const errorListHtml =
      pillarErrors.length > 0
        ? `<ul class="sync-failed-errors">${pillarErrors
            .map(
              (err) =>
                `<li><code>${escapeHtml(err.pillar)}</code>: ${escapeHtml(err.message)}${
                  err.errorCode ? ` (${escapeHtml(err.errorCode)})` : ''
                }</li>`
            )
            .join('')}</ul>`
        : '';

    return `<section class="sync-bar is-failed" role="alert" aria-label="Sync failed">
  <div class="sync-bar-inner">
    <div class="sync-failed-copy">
      <h2 class="sync-failed-title">Sync failed: Extraction error</h2>
      <p class="sync-failed-detail">You are seeing data from ${escapeHtml(ageLabel)}${escapeHtml(lastOkTime)}. Today&apos;s run stopped before modifying existing data. Existing tasks and reference facts stay readable, and you can still triage them while sync is paused.</p>
      <p class="sync-failed-detail">${escapeHtml(banner.summaryText)}</p>
      ${errorListHtml}
    </div>
  </div>
</section>`;
  }

  // state === 'stale'
  return `<section class="sync-bar is-failed" role="alert" aria-label="Sync failed">
  <div class="sync-bar-inner">
    <div class="sync-failed-copy">
      <h2 class="sync-failed-title">Sync failed: Sync data is stale</h2>
      <p class="sync-failed-detail">Last successful sync was ${escapeHtml(ageLabel)}${escapeHtml(lastOkTime)}. Existing tasks and reference facts stay readable, and you can still triage them while sync is paused.</p>
    </div>
  </div>
</section>`;
}
