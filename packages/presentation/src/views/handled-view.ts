import type { HandledViewDto, TaskDto } from '@cockpit/contracts';
import { toCalendarDateInTimeZone } from '@cockpit/domain';
import {
  escapeHtml,
  formatCalendarDateShort,
  formatClosedBySyncTimestamp
} from './html.js';

export type HandledRenderState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly message: string }
  | { readonly kind: 'success'; readonly data: HandledViewDto };

function renderTaskOriginMeta(task: TaskDto): string {
  const pillarHtml = `<span class="pillar-pill">${escapeHtml(task.primaryPillar)}</span>`;
  return task.subtopic
    ? `${pillarHtml} <span>${escapeHtml(task.subtopic)}</span>`
    : pillarHtml;
}

function renderHandledLoading(): string {
  return `<div role="status" aria-busy="true" aria-label="Loading handled tasks" data-handled-state="loading">
  <div class="skeleton-card"><div class="skeleton-line is-short"></div><div class="skeleton-line is-title"></div><div class="skeleton-line"></div></div>
  <div class="skeleton-card" style="margin-top:16px"><div class="skeleton-line is-short"></div><div class="skeleton-line is-title"></div><div class="skeleton-line"></div></div>
</div>`;
}

export function renderHandledMain(
  state: HandledRenderState,
  timeZone: string
): string {
  if (state.kind === 'loading') {
    return renderHandledLoading();
  }

  if (state.kind === 'error') {
    return `<section class="cockpit-section" role="alert" data-handled-state="error">
  <div class="error-panel">
    <div>
      <h2 class="section-heading">Unable to load Handled tasks</h2>
      <p>${escapeHtml(state.message)}</p>
    </div>
    <button type="button" class="btn-primary" data-action="retry-view" data-retry-path="/handled">Retry</button>
  </div>
</section>`;
  }

  const data = state.data;
  const totalCount =
    data.snoozed.length +
    data.done.length +
    data.dismissed.length +
    data.merged.length;

  if (totalCount === 0) {
    return `<section class="cockpit-section" data-handled-state="empty">
  <div class="empty-panel">No Snoozed, Done, Dismissed, or Merged tasks right now.</div>
</section>`;
  }

  const todayLocal = toCalendarDateInTimeZone(data.generatedAt, timeZone);

  const snoozedHtml =
    data.snoozed.length > 0
      ? `<div class="panel-list">${data.snoozed
          .map((t) => {
            const wakeDate = t.snoozedUntil
              ? formatCalendarDateShort(toCalendarDateInTimeZone(t.snoozedUntil, timeZone))
              : '';
            const wakeText = wakeDate ? `Wakes ${wakeDate}` : 'Snoozed';
            return `<div class="handled-row" data-task-id="${escapeHtml(t.id)}">
  <div class="handled-row-main">
    <div class="handled-row-title">${escapeHtml(t.title)}</div>
    <div class="handled-row-sub">${renderTaskOriginMeta(t)}</div>
  </div>
  <div class="handled-row-meta">${escapeHtml(wakeText)}</div>
  <button type="button" class="btn-ice" data-triage-action="reopen" data-task-id="${escapeHtml(t.id)}" data-task-title="${escapeHtml(t.title)}">Reopen</button>
</div>`;
          })
          .join('')}</div>`
      : `<div class="empty-panel">No snoozed tasks.</div>`;

  const doneHtml =
    data.done.length > 0
      ? `<div class="panel-list">${data.done
          .map((t) => {
            let statusText: string;
            if (t.completionSource === 'sync') {
              statusText = t.completedAt
                ? formatClosedBySyncTimestamp(t.completedAt, todayLocal, timeZone)
                : 'Closed by sync';
            } else {
              const doneDate = t.completedAt
                ? formatCalendarDateShort(toCalendarDateInTimeZone(t.completedAt, timeZone))
                : '';
              statusText = doneDate ? `Done by you, ${doneDate}` : 'Done by you';
            }
            return `<div class="handled-row" data-task-id="${escapeHtml(t.id)}">
  <div class="handled-row-main">
    <div class="handled-row-title">${escapeHtml(t.title)}</div>
    <div class="handled-row-sub">${renderTaskOriginMeta(t)}</div>
  </div>
  <div class="handled-row-meta">${escapeHtml(statusText)}</div>
  <button type="button" class="btn-ice" data-triage-action="reopen" data-task-id="${escapeHtml(t.id)}" data-task-title="${escapeHtml(t.title)}">Reopen</button>
</div>`;
          })
          .join('')}</div>`
      : `<div class="empty-panel">No completed tasks.</div>`;

  const dismissedHtml =
    data.dismissed.length > 0
      ? `<div class="panel-list">${data.dismissed
          .map((t) => {
            const dismissedDate = t.dismissedAt
              ? formatCalendarDateShort(toCalendarDateInTimeZone(t.dismissedAt, timeZone))
              : '';
            const dismissedText = dismissedDate
              ? `Dismissed by you, ${dismissedDate}`
              : 'Dismissed by you';
            return `<div class="handled-row" data-task-id="${escapeHtml(t.id)}">
  <div class="handled-row-main">
    <div class="handled-row-title">${escapeHtml(t.title)}</div>
    <div class="handled-row-sub">${renderTaskOriginMeta(t)}</div>
  </div>
  <div class="handled-row-meta">${escapeHtml(dismissedText)}</div>
  <button type="button" class="btn-ice" data-triage-action="reopen" data-task-id="${escapeHtml(t.id)}" data-task-title="${escapeHtml(t.title)}">Reopen</button>
</div>`;
          })
          .join('')}</div>`
      : `<div class="empty-panel">No dismissed tasks.</div>`;

  const mergedHtml =
    data.merged.length > 0
      ? `<div class="panel-list">${data.merged
          .map((t) => {
            const parentId = t.mergedIntoTaskId;
            const parentLabel =
              (parentId && data.mergedParentTitles?.[parentId]) || parentId || 'parent';
            return `<div class="handled-row" data-task-id="${escapeHtml(t.id)}">
  <div class="handled-row-main">
    <div class="handled-row-title">${escapeHtml(t.title)}</div>
    <div class="handled-row-sub">${renderTaskOriginMeta(t)}</div>
  </div>
  <div class="handled-row-meta">Merged into: ${escapeHtml(parentLabel)}</div>
  <button type="button" class="btn-ice" data-triage-action="unmerge" data-task-id="${escapeHtml(t.id)}" data-task-title="${escapeHtml(t.title)}">Unmerge</button>
</div>`;
          })
          .join('')}</div>`
      : `<div class="empty-panel">No merged duplicate tasks.</div>`;

  return `<div id="handled-view-root" data-handled-state="success">
  <section class="handled-section" aria-labelledby="snoozed-heading">
    <div class="handled-rail">
      <h2 id="snoozed-heading" class="section-heading">Snoozed</h2>
      <p class="handled-caption">Returns to open on its wake date.</p>
    </div>
    <div class="handled-list-col">${snoozedHtml}</div>
  </section>
  <section class="handled-section" aria-labelledby="done-heading">
    <div class="handled-rail">
      <h2 id="done-heading" class="section-heading">Done</h2>
      <p class="handled-caption">Stays done unless you reopen it.</p>
    </div>
    <div class="handled-list-col">${doneHtml}</div>
  </section>
  <section class="handled-section" aria-labelledby="dismissed-heading">
    <div class="handled-rail">
      <h2 id="dismissed-heading" class="section-heading">Dismissed</h2>
      <p class="handled-caption">Future syncs will not bring these back.</p>
    </div>
    <div class="handled-list-col">${dismissedHtml}</div>
  </section>
  <section class="handled-section" aria-labelledby="merged-heading">
    <div class="handled-rail">
      <h2 id="merged-heading" class="section-heading">Merged</h2>
      <p class="handled-caption">Duplicates folded into one parent task.</p>
    </div>
    <div class="handled-list-col">${mergedHtml}</div>
  </section>
</div>`;
}
