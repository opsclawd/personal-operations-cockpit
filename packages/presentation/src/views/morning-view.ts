import type { MorningViewDto, TaskDto } from '@cockpit/contracts';
import { toCalendarDateInTimeZone } from '@cockpit/domain';
import {
  escapeHtml,
  extractDelegateLabel,
  formatCalendarDateShort,
  formatDueStatus
} from './html.js';

export type MorningRenderState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly message: string }
  | { readonly kind: 'success'; readonly data: MorningViewDto };

function renderPriorityBadge(task: TaskDto): string {
  const locked = task.lockedFields.includes('priority')
    ? '<span class="lock-indicator" title="Locked against sync overwrite" aria-label="Locked">🔒</span>'
    : '';
  return `<span class="priority-badge priority-${escapeHtml(task.priority)}">${escapeHtml(task.priority)}${locked}</span>`;
}

function renderNowCard(task: TaskDto, todayLocal: string): string {
  const due = formatDueStatus(task.dueDate, todayLocal);
  const dueClass = due.isOverdue ? 'due-label is-overdue' : 'due-label';
  const dueLocked = task.lockedFields.includes('dueDate')
    ? ' <span class="lock-indicator" title="Locked against sync overwrite" aria-label="Locked">🔒</span>'
    : '';
  const pillarLocked = task.lockedFields.includes('primaryPillar')
    ? ' <span class="lock-indicator" title="Locked against sync overwrite" aria-label="Locked">🔒</span>'
    : '';
  const extraSources =
    task.sourceNotebooks.length > 1
      ? `<span class="provenance-badge" title="Cited in ${task.sourceNotebooks.length} notebooks">+${task.sourceNotebooks.length - 1}</span>`
      : '';
  const subtopicHtml = task.subtopic
    ? `<span>${escapeHtml(task.subtopic)}</span>`
    : '';

  return `<article class="now-card" data-task-id="${escapeHtml(task.id)}">
  <div>
    <div class="now-card-top">
      <span class="${dueClass}">${escapeHtml(due.label)}${dueLocked}</span>
      ${renderPriorityBadge(task)}
    </div>
    <h3 class="now-card-title">${escapeHtml(task.title)}</h3>
    <div class="meta-row">
      <span class="pillar-pill">${escapeHtml(task.primaryPillar)}${pillarLocked}</span>
      ${subtopicHtml}
      ${extraSources}
    </div>
  </div>
  <div class="card-actions">
    <button type="button" class="btn-primary" data-triage-action="complete" data-task-id="${escapeHtml(task.id)}" data-task-title="${escapeHtml(task.title)}">Done</button>
    <button type="button" class="btn-ghost" data-triage-action="not-now" data-task-id="${escapeHtml(task.id)}" data-task-title="${escapeHtml(task.title)}">Not now</button>
  </div>
</article>`;
}

function renderChaseRow(task: TaskDto, todayLocal: string): string {
  const delegateLabel = extractDelegateLabel(task.owner);
  const chaseStatus = formatDueStatus(task.nextChaseDate, todayLocal);
  const statusClass = chaseStatus.isOverdue ? 'due-label is-overdue' : 'due-label';

  return `<div class="chase-row" data-task-id="${escapeHtml(task.id)}">
  <div class="chase-row-main">
    <span class="delegate-pill">${escapeHtml(delegateLabel)}</span>
    <div class="chase-task-title">${escapeHtml(task.title)}</div>
    <div class="${statusClass}">${escapeHtml(chaseStatus.label)}</div>
  </div>
  <div class="chase-actions">
    <button type="button" class="btn-ice" data-triage-action="chased" data-task-id="${escapeHtml(task.id)}" data-task-title="${escapeHtml(task.title)}">Chased</button>
    <button type="button" class="btn-ghost" data-triage-action="got-it" data-task-id="${escapeHtml(task.id)}" data-task-title="${escapeHtml(task.title)}">Got it</button>
  </div>
</div>`;
}

export function renderMorningMain(
  state: MorningRenderState,
  timeZone: string
): string {
  if (state.kind === 'loading') {
    return `<div role="status" aria-busy="true" aria-label="Loading morning cockpit">
  <section class="cockpit-section" aria-labelledby="now-heading">
    <h2 id="now-heading" class="section-heading">Now</h2>
    <div class="now-grid">
      <div class="skeleton-card"><div class="skeleton-line is-short"></div><div class="skeleton-line is-title"></div><div class="skeleton-line"></div></div>
      <div class="skeleton-card"><div class="skeleton-line is-short"></div><div class="skeleton-line is-title"></div><div class="skeleton-line"></div></div>
      <div class="skeleton-card"><div class="skeleton-line is-short"></div><div class="skeleton-line is-title"></div><div class="skeleton-line"></div></div>
    </div>
  </section>
  <p class="empty-panel">Loading morning cockpit...</p>
</div>`;
  }

  if (state.kind === 'error') {
    return `<section class="cockpit-section" role="alert">
  <div class="error-panel">
    <div>
      <h2 class="section-heading">Unable to load Morning view</h2>
      <p>${escapeHtml(state.message)}</p>
    </div>
    <button type="button" class="btn-primary" data-action="retry-view">Retry</button>
  </div>
</section>`;
  }

  const data = state.data;
  const todayLocal = toCalendarDateInTimeZone(data.generatedAt, timeZone);

  const nowHtml =
    data.nowTasks.length > 0
      ? `<div class="now-grid">${data.nowTasks
          .map((task) => renderNowCard(task, todayLocal))
          .join('')}</div>`
      : `<div class="empty-panel">Nothing in Now right now. Your focus queue is clear.</div>`;

  const chaseListHtml =
    data.chaseTodayTasks.length > 0
      ? `<div class="panel-list">${data.chaseTodayTasks
          .map((task) => renderChaseRow(task, todayLocal))
          .join('')}</div>`
      : `<div class="empty-panel">No delegated chases due today.</div>`;

  const upcomingChaseText =
    data.upcomingChaseSummary.length > 0
      ? `Also waiting on: ${data.upcomingChaseSummary
          .map(
            (item) =>
              `${item.delegateName} (chase ${formatCalendarDateShort(item.nextChaseDate)})`
          )
          .join(', ')}.`
      : 'No upcoming delegated chases scheduled.';

  const comingUpHtml =
    data.comingUpTasks.length > 0
      ? `<div class="panel-list">${data.comingUpTasks
          .map((task) => {
            const dueText = task.dueDate
              ? formatCalendarDateShort(task.dueDate)
              : 'Undated';
            const href = `/tasks?highlight=${encodeURIComponent(task.id)}`;
            return `<a class="coming-up-row" href="${href}" data-nav-path="${href}" data-task-id="${escapeHtml(task.id)}">
  <span class="coming-up-date">${escapeHtml(dueText)}</span>
  <span class="coming-up-title">${escapeHtml(task.title)}</span>
</a>`;
          })
          .join('')}</div>`
      : `<div class="empty-panel">Nothing due in the next 14 days outside Now.</div>`;

  const pillarGridHtml = `<div class="pillar-grid">${data.pillarActivityGrid
    .map((tile) => {
      const href = `/tasks?pillar=${encodeURIComponent(tile.pillar)}`;
      const classes = tile.isNeglected ? 'pillar-tile is-neglected' : 'pillar-tile';
      return `<a class="${classes}" href="${href}" data-nav-path="${href}" data-pillar="${escapeHtml(tile.pillar)}">
  <span class="pillar-tile-name">${escapeHtml(tile.pillar)}</span>
  <span class="pillar-tile-status">${escapeHtml(tile.statusLine)}</span>
</a>`;
    })
    .join('')}</div>`;

  return `<section class="cockpit-section" aria-labelledby="now-heading">
  <h2 id="now-heading" class="section-heading">Now</h2>
  ${nowHtml}
</section>

<div class="morning-split">
  <section aria-labelledby="chase-heading">
    <h2 id="chase-heading" class="section-heading">Chase today</h2>
    ${chaseListHtml}
    <p class="chase-footer">${escapeHtml(upcomingChaseText)}</p>
  </section>

  <section aria-labelledby="coming-up-heading">
    <h2 id="coming-up-heading" class="section-heading">Coming up</h2>
    ${comingUpHtml}
  </section>
</div>

<section class="cockpit-section" aria-labelledby="neglected-heading">
  <h2 id="neglected-heading" class="section-heading">Is anything being neglected?</h2>
  ${pillarGridHtml}
</section>`;
}
