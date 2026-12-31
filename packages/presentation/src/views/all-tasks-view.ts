import type { AllTasksViewDto, TaskDto } from '@cockpit/contracts';
import {
  addCalendarDays,
  COCKPIT_PILLARS,
  isDelegatedOwner,
  toCalendarDateInTimeZone,
  type Pillar
} from '@cockpit/domain';
import {
  escapeHtml,
  extractDelegateLabel,
  formatCalendarDateShort,
  formatRelativeDueLabel,
  PILLAR_DESCRIPTIONS,
  serializeJsonForHtml
} from './html.js';

export type AllTasksRenderState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly message: string }
  | { readonly kind: 'success'; readonly data: AllTasksViewDto };

export interface AllTasksFilterParams {
  readonly needsReview?: boolean;
  readonly pillar?: string;
  readonly owner?: 'all' | 'me' | 'waiting_on';
  readonly highlight?: string;
}

function renderLockIcon(title: string): string {
  return `<span class="lock-indicator" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}">🔒</span>`;
}

function renderMultiNotebookBadge(task: TaskDto): string {
  if (task.sourceNotebooks.length <= 1) {
    return '';
  }
  return `<span class="multi-nb-badge" title="Cited in ${task.sourceNotebooks.length} notebooks">+${task.sourceNotebooks.length - 1}</span>`;
}

function renderDelegationPill(task: TaskDto): string {
  if (!isDelegatedOwner(task.owner)) {
    return '';
  }
  return `<span class="delegation-pill">${escapeHtml(extractDelegateLabel(task.owner))}</span>`;
}

function renderDueCell(task: TaskDto, todayLocal: string): string {
  const locked = task.lockedFields.includes('dueDate');
  const due = formatRelativeDueLabel(task.dueDate, todayLocal);
  const lockHtml = locked ? renderLockIcon('Due date locked against sync overwrite') : '';
  return `<button type="button" class="inline-edit-trigger due-edit-btn${due.isOverdue ? ' is-overdue' : ''}" data-inline-edit="dueDate" data-task-id="${escapeHtml(task.id)}" aria-label="Change due date for ${escapeHtml(task.title)}">
    <span class="due-date-main">${escapeHtml(due.dateText)}${lockHtml}</span>
    ${due.relativeText ? `<span class="due-date-rel${due.isOverdue ? ' is-overdue' : ''}">${escapeHtml(due.relativeText)}</span>` : ''}
  </button>`;
}

function renderPriorityBlock(task: TaskDto): string {
  const locked = task.lockedFields.includes('priority');
  const lockHtml = locked ? renderLockIcon('Priority locked against sync overwrite') : '';
  return `<button type="button" class="priority-block priority-${escapeHtml(task.priority)}" data-inline-edit="priority" data-task-id="${escapeHtml(task.id)}" aria-label="Change priority for ${escapeHtml(task.title)}">
    <span>${escapeHtml(task.priority)}</span>${lockHtml}
  </button>`;
}

function renderPriorityBadgeBtn(task: TaskDto): string {
  const locked = task.lockedFields.includes('priority');
  const lockHtml = locked ? renderLockIcon('Priority locked against sync overwrite') : '';
  return `<button type="button" class="priority-badge priority-${escapeHtml(task.priority)} inline-edit-trigger" data-inline-edit="priority" data-task-id="${escapeHtml(task.id)}" aria-label="Change priority for ${escapeHtml(task.title)}">${escapeHtml(task.priority)}${lockHtml}</button>`;
}

function renderPillarPillBtn(task: TaskDto): string {
  const locked = task.lockedFields.includes('primaryPillar');
  const lockHtml = locked ? renderLockIcon('Pillar locked against sync overwrite') : '';
  return `<button type="button" class="pillar-pill inline-edit-trigger" data-inline-edit="pillar" data-task-id="${escapeHtml(task.id)}" aria-label="Change pillar for ${escapeHtml(task.title)}">${escapeHtml(task.primaryPillar)}${lockHtml}</button>`;
}

function renderOverflowTrigger(task: TaskDto): string {
  return `<button type="button" class="btn-overflow" data-open-overflow="true" data-task-id="${escapeHtml(task.id)}" aria-haspopup="menu" aria-expanded="false" aria-label="More actions for ${escapeHtml(task.title)}">⋯</button>`;
}

function renderDoTheseFirstRow(task: TaskDto, todayLocal: string): string {
  const subtopicHtml = task.subtopic
    ? `<span class="task-subtopic">${escapeHtml(task.subtopic)}</span>`
    : '';

  return `<div class="do-first-row" data-task-id="${escapeHtml(task.id)}">
  ${renderPriorityBlock(task)}
  <div class="do-first-main">
    <div class="tasks-row-title">${escapeHtml(task.title)}</div>
    <div class="meta-row">
      ${renderPillarPillBtn(task)}
      ${subtopicHtml}
      ${renderMultiNotebookBadge(task)}
    </div>
  </div>
  <div class="tasks-row-due">${renderDueCell(task, todayLocal)}</div>
  <div class="tasks-row-actions">
    <button type="button" class="btn-ice" data-triage-action="complete" data-task-id="${escapeHtml(task.id)}" data-task-title="${escapeHtml(task.title)}">Done</button>
    <button type="button" class="btn-ghost" data-open-snooze="true" data-task-id="${escapeHtml(task.id)}" data-task-title="${escapeHtml(task.title)}">Snooze</button>
    <button type="button" class="btn-ghost" data-triage-action="dismiss" data-task-id="${escapeHtml(task.id)}" data-task-title="${escapeHtml(task.title)}">Dismiss</button>
    ${renderOverflowTrigger(task)}
  </div>
</div>`;
}

function renderTimelineRow(task: TaskDto, todayLocal: string): string {
  const due = formatRelativeDueLabel(task.dueDate, todayLocal);
  const subtopicHtml = task.subtopic
    ? `<span class="task-subtopic">${escapeHtml(task.subtopic)}</span>`
    : '';

  return `<div class="timeline-row${due.isOverdue ? ' is-overdue-row' : ''}" data-task-id="${escapeHtml(task.id)}">
  <div class="timeline-date-col${due.isOverdue ? ' is-overdue' : ''}">
    <div class="due-date-main">${escapeHtml(due.dateText)}</div>
    ${due.relativeText ? `<div class="due-date-rel${due.isOverdue ? ' is-overdue' : ''}">${escapeHtml(due.relativeText)}</div>` : ''}
  </div>
  <div class="timeline-main">
    <div class="tasks-row-title">${escapeHtml(task.title)}</div>
    <div class="meta-row">
      ${renderPriorityBadgeBtn(task)}
      ${renderPillarPillBtn(task)}
      ${subtopicHtml}
      ${renderMultiNotebookBadge(task)}
      ${renderDelegationPill(task)}
    </div>
  </div>
  <div class="timeline-actions">
    <button type="button" class="btn-ice" data-triage-action="complete" data-task-id="${escapeHtml(task.id)}" data-task-title="${escapeHtml(task.title)}">Done</button>
    ${renderOverflowTrigger(task)}
  </div>
</div>`;
}

function renderPillarTaskRow(
  task: TaskDto,
  todayLocal: string,
  highlightedId?: string
): string {
  const isHighlighted = highlightedId === task.id;
  const subtopicHtml = task.subtopic
    ? `<span class="task-subtopic">${escapeHtml(task.subtopic)}</span>`
    : '';
  const ackBtn = task.needsReview
    ? `<button type="button" class="btn-ice" data-triage-action="acknowledge" data-task-id="${escapeHtml(task.id)}" data-task-title="${escapeHtml(task.title)}">Acknowledge</button>`
    : '';

  return `<div class="tasks-pillar-row${isHighlighted ? ' is-highlighted' : ''}" data-task-id="${escapeHtml(task.id)}"${
    isHighlighted ? ' data-highlighted="true"' : ''
  }>
  ${renderPriorityBlock(task)}
  <div class="tasks-pillar-row-main">
    <div class="tasks-row-title">${escapeHtml(task.title)}</div>
    <div class="meta-row">
      ${renderPillarPillBtn(task)}
      ${subtopicHtml}
      ${renderMultiNotebookBadge(task)}
      ${renderDelegationPill(task)}
      ${task.needsReview ? '<span class="provenance-badge">New</span>' : ''}
    </div>
  </div>
  <div class="tasks-row-due">${renderDueCell(task, todayLocal)}</div>
  <div class="tasks-row-actions">
    ${ackBtn}
    <button type="button" class="btn-ice" data-triage-action="complete" data-task-id="${escapeHtml(task.id)}" data-task-title="${escapeHtml(task.title)}">Done</button>
    <button type="button" class="btn-ghost" data-open-snooze="true" data-task-id="${escapeHtml(task.id)}" data-task-title="${escapeHtml(task.title)}">Snooze</button>
    <button type="button" class="btn-ghost" data-triage-action="dismiss" data-task-id="${escapeHtml(task.id)}" data-task-title="${escapeHtml(task.title)}">Dismiss</button>
    ${renderOverflowTrigger(task)}
  </div>
</div>`;
}

function renderAllTasksLoading(): string {
  return `<div role="status" aria-busy="true" aria-label="Loading all tasks" data-tasks-state="loading">
  <div class="tasks-top-split">
    <div class="skeleton-card"><div class="skeleton-line is-short"></div><div class="skeleton-line is-title"></div><div class="skeleton-line"></div></div>
    <div class="skeleton-card"><div class="skeleton-line is-short"></div><div class="skeleton-line is-title"></div><div class="skeleton-line"></div></div>
  </div>
  <div class="skeleton-card" style="margin-top:20px"><div class="skeleton-line is-title"></div><div class="skeleton-line"></div></div>
</div>`;
}

export function renderAllTasksMain(
  state: AllTasksRenderState,
  timeZone: string,
  filters: AllTasksFilterParams = {}
): string {
  if (state.kind === 'loading') {
    return renderAllTasksLoading();
  }

  if (state.kind === 'error') {
    return `<section class="cockpit-section" role="alert" data-tasks-state="error">
  <div class="error-panel">
    <div>
      <h2 class="section-heading">Unable to load All tasks</h2>
      <p>${escapeHtml(state.message)}</p>
    </div>
    <button type="button" class="btn-primary" data-action="retry-view" data-retry-path="/tasks">Retry</button>
  </div>
</section>`;
  }

  const data = state.data;
  if (data.openTasks.length === 0) {
    return `<section class="cockpit-section" aria-labelledby="all-tasks-heading" data-tasks-state="empty">
  <h2 id="all-tasks-heading" class="section-heading">All open tasks</h2>
  <div class="empty-panel">No open tasks right now.</div>
</section>`;
  }

  const todayLocal = toCalendarDateInTimeZone(data.generatedAt, timeZone);
  const dueHorizonLabel = formatCalendarDateShort(addCalendarDays(todayLocal, 14));
  const activePillar = filters.pillar ?? 'all';
  const activeOwner = filters.owner ?? 'all';
  const needsReviewOnly = filters.needsReview === true;

  const doFirstHtml =
    data.doTheseFirst.length > 0
      ? `<div class="panel-list tasks-panel-list">${data.doTheseFirst
          .map((t) => renderDoTheseFirstRow(t, todayLocal))
          .join('')}</div>`
      : `<div class="empty-panel">No personal open tasks to prioritize right now.</div>`;

  const due14Html =
    data.dueWithin14Days.length > 0
      ? `<div class="panel-list tasks-panel-list">${data.dueWithin14Days
          .map((t) => renderTimelineRow(t, todayLocal))
          .join('')}</div>`
      : `<div class="empty-panel">Nothing due in the next 14 days.</div>`;

  const countsByPillar = new Map<Pillar, number>();
  for (const pillar of COCKPIT_PILLARS) {
    countsByPillar.set(pillar, 0);
  }
  for (const task of data.openTasks) {
    countsByPillar.set(task.primaryPillar, (countsByPillar.get(task.primaryPillar) ?? 0) + 1);
  }

  const pillarTabsHtml = [
    `<button type="button" role="tab" class="filter-pill${activePillar === 'all' ? ' is-active' : ''}" aria-selected="${activePillar === 'all' ? 'true' : 'false'}" data-tasks-filter-pillar="all">all <span class="tab-count">${data.openTasks.length}</span></button>`,
    ...COCKPIT_PILLARS.map((pillar) => {
      const count = countsByPillar.get(pillar) ?? 0;
      const isSelected = activePillar === pillar;
      return `<button type="button" role="tab" class="filter-pill${isSelected ? ' is-active' : ''}" aria-selected="${isSelected ? 'true' : 'false'}" data-tasks-filter-pillar="${escapeHtml(pillar)}">${escapeHtml(pillar)} <span class="tab-count">${count}</span></button>`;
    })
  ].join('');

  const ownerButtonsHtml = [
    { id: 'all', label: 'All' },
    { id: 'me', label: 'Mine' },
    { id: 'waiting_on', label: 'Waiting on' }
  ]
    .map((opt) => {
      const isActive = activeOwner === opt.id;
      return `<button type="button" class="owner-toggle-btn${isActive ? ' is-active' : ''}" aria-pressed="${isActive ? 'true' : 'false'}" data-tasks-filter-owner="${opt.id}">${opt.label}</button>`;
    })
    .join('');

  const reviewTasks = data.openTasks.filter((t) => t.needsReview);
  const filteredTasks = data.openTasks.filter((task) => {
    if (needsReviewOnly && !task.needsReview) {
      return false;
    }
    if (activePillar !== 'all' && task.primaryPillar !== activePillar) {
      return false;
    }
    if (activeOwner === 'me' && task.owner !== 'me') {
      return false;
    }
    if (activeOwner === 'waiting_on' && !isDelegatedOwner(task.owner)) {
      return false;
    }
    return true;
  });

  const bulkAckHtml =
    needsReviewOnly && filteredTasks.length > 0
      ? `<button type="button" class="btn-primary" data-triage-action="acknowledge-all" data-task-ids="${escapeHtml(
          filteredTasks.map((t) => t.id).join(',')
        )}">Acknowledge all (${filteredTasks.length})</button>`
      : '';

  const tasksByPillar = new Map<Pillar, TaskDto[]>();
  for (const pillar of COCKPIT_PILLARS) {
    tasksByPillar.set(pillar, []);
  }
  for (const task of filteredTasks) {
    tasksByPillar.get(task.primaryPillar)?.push(task);
  }

  const pillarSectionsHtml = COCKPIT_PILLARS.map((pillar) => {
    const tasksInPillar = tasksByPillar.get(pillar) ?? [];
    if (tasksInPillar.length === 0) {
      return '';
    }
    const briefHref = `/reference?pillar=${encodeURIComponent(pillar)}`;
    return `<section class="tasks-pillar-section" data-tasks-pillar-section="${escapeHtml(pillar)}">
  <div class="tasks-pillar-rail">
    <div class="ref-pillar-slug">${escapeHtml(pillar)}</div>
    <div class="ref-pillar-desc">${escapeHtml(PILLAR_DESCRIPTIONS[pillar])}</div>
    <a class="view-brief-link" href="${briefHref}" data-nav-path="${briefHref}">View brief →</a>
  </div>
  <div class="panel-list tasks-panel-list">
    ${tasksInPillar.map((t) => renderPillarTaskRow(t, todayLocal, filters.highlight)).join('')}
  </div>
</section>`;
  }).join('');

  const groupedListHtml =
    filteredTasks.length > 0
      ? `<div class="tasks-pillar-groups">${pillarSectionsHtml}</div>`
      : `<div id="tasks-filter-empty" class="empty-panel">${
          needsReviewOnly
            ? 'All newly synced items have been reviewed.'
            : 'No open tasks match the current filter.'
        }</div>`;

  const embeddedData = serializeJsonForHtml({
    todayLocal,
    openTasks: data.openTasks,
    mergeCandidates: data.mergeCandidates
  });

  return `<div id="all-tasks-view-root" data-tasks-state="success" data-active-pillar="${escapeHtml(activePillar)}" data-active-owner="${escapeHtml(activeOwner)}" data-needs-review="${needsReviewOnly ? 'true' : 'false'}">
  <div class="tasks-top-split">
    <section class="tasks-top-col" aria-labelledby="do-these-first-heading">
      <h2 id="do-these-first-heading" class="section-heading">Do these first</h2>
      ${doFirstHtml}
    </section>
    <section class="tasks-top-col" aria-labelledby="due-14d-heading">
      <h2 id="due-14d-heading" class="section-heading">Due by ${escapeHtml(dueHorizonLabel)}</h2>
      ${due14Html}
    </section>
  </div>

  <section class="cockpit-section" aria-labelledby="all-tasks-heading">
    <div class="tasks-toolbar">
      <h2 id="all-tasks-heading" class="section-heading">All open tasks</h2>
      <div class="filter-pills" role="tablist" aria-label="Filter by pillar">${pillarTabsHtml}</div>
      <div class="tasks-toolbar-right">
        <div class="owner-toggle" role="group" aria-label="Filter by owner">${ownerButtonsHtml}</div>
        <button type="button" class="filter-pill${needsReviewOnly ? ' is-active' : ''}" aria-pressed="${needsReviewOnly ? 'true' : 'false'}" data-tasks-filter-needs-review="true">needs review (${reviewTasks.length})</button>
        ${bulkAckHtml}
      </div>
    </div>
    ${groupedListHtml}
  </section>
  <script id="all-tasks-view-data" type="application/json">${embeddedData}</script>
</div>`;
}
