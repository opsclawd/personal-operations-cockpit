import type { SyncHealthBannerDto } from '@cockpit/contracts';
import { escapeHtml, formatLongDateHeading } from './html.js';
import { renderSyncHealthBanner } from './sync-banner.js';

export type CockpitTabId = 'morning' | 'tasks' | 'reference' | 'handled';

export interface CockpitShellRenderInput {
  readonly activeTab: CockpitTabId;
  readonly generatedAt: string;
  readonly timeZone: string;
  readonly needsReviewCount: number;
  readonly syncBanner: SyncHealthBannerDto;
  readonly mainHtml: string;
  readonly title?: string;
}

const TABS: readonly { readonly id: CockpitTabId; readonly label: string; readonly href: string }[] = [
  { id: 'morning', label: 'Morning', href: '/' },
  { id: 'tasks', label: 'All tasks', href: '/tasks' },
  { id: 'reference', label: 'Reference', href: '/reference' },
  { id: 'handled', label: 'Handled', href: '/handled' }
];

export function renderCockpitShell(input: CockpitShellRenderInput): string {
  const dateHeading = formatLongDateHeading(input.generatedAt, input.timeZone);
  const bannerHtml = renderSyncHealthBanner(input.syncBanner, input.timeZone);

  const inboxPillHtml =
    input.needsReviewCount > 0
      ? `<a id="unsorted-inbox-pill" class="inbox-pill" href="/tasks?needsReview=true" data-nav-path="/tasks?needsReview=true">${input.needsReviewCount} new item${input.needsReviewCount === 1 ? '' : 's'} to sort</a>`
      : '';

  const tabsHtml = TABS.map((tab) => {
    const isCurrent = tab.id === input.activeTab;
    return `<a class="tab-link" href="${tab.href}" data-nav-path="${tab.href}" data-tab-id="${tab.id}"${
      isCurrent ? ' aria-current="page"' : ''
    }>${escapeHtml(tab.label)}</a>`;
  }).join('');

  const pageTitle = input.title ?? 'Personal Operations Cockpit';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(pageTitle)}</title>
  <link rel="stylesheet" href="/assets/cockpit.css" />
</head>
<body data-active-tab="${input.activeTab}" data-time-zone="${escapeHtml(input.timeZone)}">
  <div id="cockpit-sync-banner">${bannerHtml}</div>
  <div class="cockpit-container">
    <header class="cockpit-header">
      <div class="header-left">
        <h1 class="date-heading">${escapeHtml(dateHeading)}</h1>
        <div id="cockpit-inbox-pill-slot">${inboxPillHtml}</div>
      </div>
      <nav class="tab-nav" aria-label="Dashboard views">${tabsHtml}</nav>
    </header>
    <main id="cockpit-main" tabindex="-1">
      ${input.mainHtml}
    </main>
  </div>
  <div id="cockpit-toast-region" class="toast-region" role="status" aria-live="polite"></div>
  <script src="/assets/cockpit.js" defer></script>
</body>
</html>`;
}
