import type {
  AllTasksViewDto,
  HandledViewDto,
  ReferenceViewDto,
  TaskDto
} from '@cockpit/contracts';
import { COCKPIT_PILLARS, toCalendarDateInTimeZone } from '@cockpit/domain';
import {
  escapeHtml,
  formatCalendarDateShort,
  formatDueStatus,
  formatSyncTimestamp
} from './html.js';

export interface AllTasksFilterParams {
  readonly needsReview?: boolean;
  readonly pillar?: string;
  readonly highlight?: string;
}

function renderTaskListRow(
  task: TaskDto,
  todayLocal: string,
  highlightedId?: string,
  showAcknowledge = false
): string {
  const isHighlighted = highlightedId === task.id;
  const due = formatDueStatus(task.dueDate, todayLocal);
  const ackBtn =
    showAcknowledge && task.needsReview
      ? `<button type="button" class="btn-ice" data-triage-action="acknowledge" data-task-id="${escapeHtml(task.id)}">Acknowledge</button>`
      : '';

  return `<div class="task-list-row${isHighlighted ? ' is-highlighted' : ''}" data-task-id="${escapeHtml(task.id)}"${
    isHighlighted ? ' data-highlighted="true"' : ''
  }>
  <div>
    <div class="meta-row">
      <span class="priority-badge priority-${escapeHtml(task.priority)}">${escapeHtml(task.priority)}</span>
      <span class="pillar-pill">${escapeHtml(task.primaryPillar)}</span>
      <span class="${due.isOverdue ? 'due-label is-overdue' : 'due-label'}">${escapeHtml(due.label)}</span>
      ${task.needsReview ? '<span class="provenance-badge">New</span>' : ''}
    </div>
    <div class="chase-task-title">${escapeHtml(task.title)}</div>
  </div>
  <div class="chase-actions">
    ${ackBtn}
    <button type="button" class="btn-ice" data-triage-action="complete" data-task-id="${escapeHtml(task.id)}" data-task-title="${escapeHtml(task.title)}">Done</button>
    <button type="button" class="btn-ghost" data-triage-action="not-now" data-task-id="${escapeHtml(task.id)}" data-task-title="${escapeHtml(task.title)}">Not now</button>
  </div>
</div>`;
}

export function renderAllTasksMain(
  data: AllTasksViewDto,
  timeZone: string,
  filters: AllTasksFilterParams
): string {
  const todayLocal = toCalendarDateInTimeZone(data.generatedAt, timeZone);
  const activePillar = filters.pillar;
  const needsReviewOnly = filters.needsReview === true;

  const pillarTabs = [
    `<a class="filter-pill${!activePillar && !needsReviewOnly ? ' is-active' : ''}" href="/tasks" data-nav-path="/tasks">all</a>`,
    ...COCKPIT_PILLARS.map((p) => {
      const href = `/tasks?pillar=${encodeURIComponent(p)}`;
      return `<a class="filter-pill${activePillar === p ? ' is-active' : ''}" href="${href}" data-nav-path="${href}">${escapeHtml(p)}</a>`;
    })
  ].join('');

  const reviewTasks = data.openTasks.filter((t) => t.needsReview);
  const filteredTasks = data.openTasks.filter((t) => {
    if (needsReviewOnly && !t.needsReview) {
      return false;
    }
    if (activePillar && t.primaryPillar !== activePillar) {
      return false;
    }
    return true;
  });

  const bulkAckHtml =
    needsReviewOnly && reviewTasks.length > 0
      ? `<button type="button" class="btn-primary" data-triage-action="acknowledge-all" data-task-ids="${escapeHtml(
          reviewTasks.map((t) => t.id).join(',')
        )}">Acknowledge all (${reviewTasks.length})</button>`
      : '';

  const rowsHtml =
    filteredTasks.length > 0
      ? `<div class="panel-list">${filteredTasks
          .map((t) =>
            renderTaskListRow(t, todayLocal, filters.highlight, needsReviewOnly || t.needsReview)
          )
          .join('')}</div>`
      : `<div class="empty-panel">${
          needsReviewOnly
            ? 'All newly synced items have been reviewed.'
            : 'No open tasks match the current filter.'
        }</div>`;

  return `<section class="cockpit-section" aria-labelledby="all-tasks-heading">
  <div class="toolbar-card">
    <div class="filter-pills" role="navigation" aria-label="Filter by pillar">${pillarTabs}</div>
    <div class="chase-actions">
      <a class="filter-pill${needsReviewOnly ? ' is-active' : ''}" href="/tasks?needsReview=true" data-nav-path="/tasks?needsReview=true">needs review (${reviewTasks.length})</a>
      ${bulkAckHtml}
    </div>
  </div>
  <h2 id="all-tasks-heading" class="section-heading">${
    needsReviewOnly
      ? 'Unsorted inbox items to sort'
      : activePillar
        ? `Open tasks — ${escapeHtml(activePillar)}`
        : 'All open tasks'
  }</h2>
  ${rowsHtml}
</section>`;
}

export function renderReferenceMain(
  data: ReferenceViewDto,
  timeZone: string
): string {
  const briefsHtml =
    data.briefs.length > 0
      ? `<div class="pillar-grid">${data.briefs
          .map(
            (b) => `<article class="now-card">
  <div>
    <div class="meta-row">
      <span class="pillar-pill">${escapeHtml(b.pillar)}</span>
      <span>Synced ${escapeHtml(formatSyncTimestamp(b.lastSyncedAt, timeZone))}</span>
    </div>
    <p>${escapeHtml(b.summary)}</p>
  </div>
</article>`
          )
          .join('')}</div>`
      : `<div class="empty-panel">No pillar briefs recorded yet.</div>`;

  const factsHtml =
    data.facts.length > 0
      ? `<div class="panel-list">${data.facts
          .map(
            (f) => `<div class="task-list-row" data-fact-id="${escapeHtml(f.id)}">
  <div>
    <div class="meta-row">
      <span class="pillar-pill">${escapeHtml(f.primaryPillar)}</span>
      <span class="provenance-badge">${escapeHtml(f.category)}</span>
      ${f.pinned ? '<span class="provenance-badge">Pinned</span>' : ''}
    </div>
    <div class="chase-task-title">${escapeHtml(f.label)}: ${escapeHtml(f.value)}</div>
  </div>
</div>`
          )
          .join('')}</div>`
      : `<div class="empty-panel">No reference facts recorded yet.</div>`;

  return `<section class="cockpit-section" aria-labelledby="briefs-heading">
  <h2 id="briefs-heading" class="section-heading">Where things stand</h2>
  ${briefsHtml}
</section>
<section class="cockpit-section" aria-labelledby="facts-heading">
  <h2 id="facts-heading" class="section-heading">Key facts</h2>
  ${factsHtml}
</section>`;
}

export function renderHandledMain(
  data: HandledViewDto,
  timeZone: string
): string {
  const snoozedHtml =
    data.snoozed.length > 0
      ? `<div class="panel-list">${data.snoozed
          .map((t) => {
            const wakeText = t.snoozedUntil
              ? `Wakes ${formatSyncTimestamp(t.snoozedUntil, timeZone)}`
              : 'Snoozed';
            return `<div class="task-list-row" data-task-id="${escapeHtml(t.id)}">
  <div>
    <div class="meta-row">
      <span class="pillar-pill">${escapeHtml(t.primaryPillar)}</span>
      <span>${escapeHtml(wakeText)}</span>
    </div>
    <div class="chase-task-title">${escapeHtml(t.title)}</div>
  </div>
  <button type="button" class="btn-ice" data-triage-action="reopen" data-task-id="${escapeHtml(t.id)}">Reopen</button>
</div>`;
          })
          .join('')}</div>`
      : `<div class="empty-panel">No snoozed tasks.</div>`;

  const doneHtml =
    data.done.length > 0
      ? `<div class="panel-list">${data.done
          .map((t) => {
            const doneBy =
              t.completionSource === 'sync' ? 'Closed by sync' : 'Done by you';
            const doneDate = t.completedAt
              ? formatCalendarDateShort(toCalendarDateInTimeZone(t.completedAt, timeZone))
              : '';
            return `<div class="task-list-row" data-task-id="${escapeHtml(t.id)}">
  <div>
    <div class="meta-row">
      <span class="pillar-pill">${escapeHtml(t.primaryPillar)}</span>
      <span>${escapeHtml(doneBy)}${doneDate ? `, ${escapeHtml(doneDate)}` : ''}</span>
    </div>
    <div class="chase-task-title">${escapeHtml(t.title)}</div>
  </div>
  <button type="button" class="btn-ice" data-triage-action="reopen" data-task-id="${escapeHtml(t.id)}">Reopen</button>
</div>`;
          })
          .join('')}</div>`
      : `<div class="empty-panel">No completed tasks.</div>`;

  const dismissedHtml =
    data.dismissed.length > 0
      ? `<div class="panel-list">${data.dismissed
          .map(
            (t) => `<div class="task-list-row" data-task-id="${escapeHtml(t.id)}">
  <div>
    <div class="meta-row"><span class="pillar-pill">${escapeHtml(t.primaryPillar)}</span></div>
    <div class="chase-task-title">${escapeHtml(t.title)}</div>
  </div>
  <button type="button" class="btn-ice" data-triage-action="reopen" data-task-id="${escapeHtml(t.id)}">Reopen</button>
</div>`
          )
          .join('')}</div>`
      : `<div class="empty-panel">No dismissed tasks.</div>`;

  const mergedHtml =
    data.merged.length > 0
      ? `<div class="panel-list">${data.merged
          .map(
            (t) => `<div class="task-list-row" data-task-id="${escapeHtml(t.id)}">
  <div>
    <div class="meta-row">
      <span class="pillar-pill">${escapeHtml(t.primaryPillar)}</span>
      <span>Merged into: ${escapeHtml(t.mergedIntoTaskId ?? 'parent')}</span>
    </div>
    <div class="chase-task-title">${escapeHtml(t.title)}</div>
  </div>
  <button type="button" class="btn-ice" data-triage-action="unmerge" data-task-id="${escapeHtml(t.id)}">Unmerge</button>
</div>`
          )
          .join('')}</div>`
      : `<div class="empty-panel">No merged duplicate tasks.</div>`;

  return `<section class="cockpit-section" aria-labelledby="snoozed-heading">
  <h2 id="snoozed-heading" class="section-heading">Snoozed</h2>
  ${snoozedHtml}
</section>
<section class="cockpit-section" aria-labelledby="done-heading">
  <h2 id="done-heading" class="section-heading">Done</h2>
  ${doneHtml}
</section>
<section class="cockpit-section" aria-labelledby="dismissed-heading">
  <h2 id="dismissed-heading" class="section-heading">Dismissed</h2>
  ${dismissedHtml}
</section>
<section class="cockpit-section" aria-labelledby="merged-heading">
  <h2 id="merged-heading" class="section-heading">Merged</h2>
  ${mergedHtml}
</section>`;
}
