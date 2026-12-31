import type {
  PillarStatusBriefDto,
  ReferenceFactDto,
  ReferenceViewDto
} from '@cockpit/contracts';
import {
  COCKPIT_PILLARS,
  REFERENCE_FACT_CATEGORIES,
  type Pillar
} from '@cockpit/domain';
import { escapeHtml, formatSyncTimestamp } from './html.js';

export type ReferenceRenderState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly message: string }
  | { readonly kind: 'success'; readonly data: ReferenceViewDto };

export interface ReferenceFilterParams {
  readonly pillar?: string;
}

const PILLAR_DESCRIPTIONS: Record<Pillar, string> = {
  manotick: 'Home purchase and setup',
  brockville: 'Facility operations',
  auto: 'Export and vehicle flips',
  relocation: 'Family move',
  'prop-mgmt': 'Property software',
  personal: 'Admin, tax, holding corp'
};

function serializeJsonForHtml(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

function isCodeLikeValue(value: string): boolean {
  return /^[A-Z0-9_-]{4,}$/.test(value.trim());
}

function renderLockIndicator(title: string): string {
  return `<span class="lock-indicator" title="${escapeHtml(title)}" aria-label="Locked">🔒</span>`;
}

function renderFactRow(
  fact: ReferenceFactDto,
  timeZone: string,
  hiddenByDefault: boolean
): string {
  const locked = new Set(fact.lockedFields);
  const categoryLock = locked.has('category')
    ? renderLockIndicator('Category locked against sync overwrite')
    : '';
  const valueLock = locked.has('value')
    ? renderLockIndicator('Value locked against sync overwrite')
    : '';
  const pillarLock = locked.has('primaryPillar')
    ? renderLockIndicator('Pillar locked against sync overwrite')
    : '';

  const statusBadge =
    fact.status !== 'active'
      ? `<span class="ref-status-badge is-${escapeHtml(fact.status)}">${escapeHtml(fact.status)}</span>`
      : '';

  const sourcesText =
    fact.sourceNotebooks.length > 0
      ? fact.sourceNotebooks.map((nb) => nb.notebookName).join(', ')
      : 'None';
  const syncedText = formatSyncTimestamp(fact.lastSyncedAt, timeZone);
  const supersedeText = fact.supersededByFactId
    ? ` · Superseded by ${fact.supersededByFactId}`
    : '';

  const subtopicHtml = fact.subtopic
    ? `<span class="ref-subtopic">${escapeHtml(fact.subtopic)}</span>`
    : '';

  const actionsHtml =
    fact.status === 'active'
      ? `<button type="button" class="ref-action-btn ref-pin-btn${fact.pinned ? ' is-pinned' : ''}" data-ref-action="pin" data-fact-id="${escapeHtml(fact.id)}" aria-pressed="${fact.pinned ? 'true' : 'false'}">${fact.pinned ? 'Pinned' : 'Pin'}</button>
        <button type="button" class="ref-action-btn" data-ref-action="edit" data-fact-id="${escapeHtml(fact.id)}">Edit</button>
        <button type="button" class="ref-action-btn" data-ref-action="archive" data-fact-id="${escapeHtml(fact.id)}">Archive</button>`
      : `<button type="button" class="btn-ice ref-restore-btn" data-ref-action="restore" data-fact-id="${escapeHtml(fact.id)}">Restore</button>`;

  return `<div class="ref-fact-row${fact.status !== 'active' ? ' is-inactive' : ''}" role="listitem" data-fact-id="${escapeHtml(fact.id)}" data-fact-pillar="${escapeHtml(fact.primaryPillar)}" data-fact-category="${escapeHtml(fact.category)}" data-fact-status="${escapeHtml(fact.status)}" data-fact-pinned="${fact.pinned ? 'true' : 'false'}"${hiddenByDefault ? ' hidden' : ''}>
  <div class="ref-category-cell">
    <span>${escapeHtml(fact.category)}</span>${categoryLock}
  </div>
  <div class="ref-fact-main">
    <div class="ref-fact-label-row">
      <span class="ref-fact-label">${escapeHtml(fact.label)}</span>
      <code class="ref-code">${escapeHtml(fact.id)}</code>
      ${statusBadge}
    </div>
    <div class="ref-fact-value-row">
      <span class="ref-fact-value${isCodeLikeValue(fact.value) ? ' is-code' : ''}">${escapeHtml(fact.value)}</span>${valueLock}
    </div>
    <div class="ref-provenance">Sources: ${escapeHtml(sourcesText)} · Synced ${escapeHtml(syncedText)}${escapeHtml(supersedeText)}</div>
  </div>
  <div class="ref-fact-meta">
    <span class="pillar-pill">${escapeHtml(fact.primaryPillar)}${pillarLock}</span>
    ${subtopicHtml}
  </div>
  <div class="ref-fact-actions">
    ${actionsHtml}
  </div>
</div>`;
}

function renderPillarSection(
  pillar: Pillar,
  brief: PillarStatusBriefDto | undefined,
  facts: readonly ReferenceFactDto[],
  timeZone: string,
  isHiddenByPillar: boolean
): string {
  const briefBodyId = `ref-brief-body-${pillar}`;
  const briefHtml = brief
    ? `<div class="ref-brief-card" data-ref-brief-card="${escapeHtml(pillar)}">
  <div class="ref-brief-header">
    <button type="button" class="ref-brief-header-btn" data-ref-toggle-brief="${escapeHtml(pillar)}" aria-expanded="true" aria-controls="${escapeHtml(briefBodyId)}">
      <span class="ref-brief-title">Where things stand</span>
    </button>
    <span class="ref-brief-synced">Last synced ${escapeHtml(formatSyncTimestamp(brief.lastSyncedAt, timeZone))}</span>
  </div>
  <div id="${escapeHtml(briefBodyId)}" class="ref-brief-body">
    <p class="ref-brief-summary">${escapeHtml(brief.summary)}</p>
  </div>
</div>`
    : '';

  const hasActiveFacts = facts.some((f) => f.status === 'active');
  const rowsHtml = facts
    .map((fact) => renderFactRow(fact, timeZone, fact.status !== 'active'))
    .join('');

  return `<section class="ref-pillar-section" data-pillar-section="${escapeHtml(pillar)}"${isHiddenByPillar ? ' hidden' : ''}>
  <div class="ref-pillar-rail">
    <div class="ref-pillar-slug">${escapeHtml(pillar)}</div>
    <div class="ref-pillar-desc">${escapeHtml(PILLAR_DESCRIPTIONS[pillar])}</div>
    ${
      brief
        ? `<button type="button" class="ref-brief-toggle-link" data-ref-toggle-brief="${escapeHtml(pillar)}" aria-expanded="true" aria-controls="${escapeHtml(briefBodyId)}">Hide</button>`
        : ''
    }
  </div>
  <div class="ref-pillar-main">
    ${briefHtml}
    <div class="ref-facts-block">
      <h3 class="ref-ledger-heading">Key facts</h3>
      <div class="ref-ledger" role="list" data-ref-ledger="${escapeHtml(pillar)}"${hasActiveFacts ? '' : ' hidden'}>
        ${rowsHtml}
      </div>
      <div class="empty-panel ref-pillar-empty" data-ref-pillar-empty="${escapeHtml(pillar)}"${hasActiveFacts ? ' hidden' : ''}>No active facts in this pillar.</div>
    </div>
  </div>
</section>`;
}

export function renderReferenceMain(
  state: ReferenceRenderState,
  timeZone: string,
  filters?: ReferenceFilterParams
): string {
  if (state.kind === 'loading') {
    return `<div id="reference-view-root" role="status" aria-busy="true" aria-label="Loading reference facts and briefs">
  <section class="cockpit-section">
    <div class="skeleton-card"><div class="skeleton-line is-short"></div><div class="skeleton-line is-title"></div><div class="skeleton-line"></div></div>
  </section>
  <p class="empty-panel">Loading reference facts and briefs...</p>
</div>`;
  }

  if (state.kind === 'error') {
    return `<section id="reference-view-root" class="cockpit-section" role="alert">
  <div class="error-panel">
    <div>
      <h2 class="section-heading">Unable to load Reference view</h2>
      <p>${escapeHtml(state.message)}</p>
    </div>
    <button type="button" class="btn-primary" data-action="retry-view" data-retry-path="/reference">Retry</button>
  </div>
</section>`;
  }

  const data = state.data;
  if (data.briefs.length === 0 && data.facts.length === 0) {
    return `<section id="reference-view-root" class="cockpit-section" data-reference-state="empty">
  <div class="empty-panel">No pillar briefs or reference facts have been synced yet.</div>
  <script id="reference-view-data" type="application/json">${serializeJsonForHtml(data)}</script>
</section>`;
  }

  const validPillarSet = new Set<string>(COCKPIT_PILLARS);
  const activePillar =
    filters?.pillar && validPillarSet.has(filters.pillar) ? filters.pillar : 'all';

  const briefsByPillar = new Map<Pillar, PillarStatusBriefDto>();
  for (const brief of data.briefs) {
    briefsByPillar.set(brief.pillar, brief);
  }

  const factsByPillar = new Map<Pillar, ReferenceFactDto[]>();
  for (const pillar of COCKPIT_PILLARS) {
    factsByPillar.set(pillar, []);
  }
  for (const fact of data.facts) {
    factsByPillar.get(fact.primaryPillar)?.push(fact);
  }

  const pillarTabsHtml = [
    `<button type="button" class="filter-pill${activePillar === 'all' ? ' is-active' : ''}" role="tab" aria-selected="${activePillar === 'all' ? 'true' : 'false'}" data-ref-pillar="all">all</button>`,
    ...COCKPIT_PILLARS.map(
      (pillar) =>
        `<button type="button" class="filter-pill${activePillar === pillar ? ' is-active' : ''}" role="tab" aria-selected="${activePillar === pillar ? 'true' : 'false'}" data-ref-pillar="${escapeHtml(pillar)}">${escapeHtml(pillar)}</button>`
    )
  ].join('');

  const categoryOptionsHtml = [
    `<option value="all">All categories</option>`,
    ...REFERENCE_FACT_CATEGORIES.map(
      (cat) => `<option value="${escapeHtml(cat)}">${escapeHtml(cat)}</option>`
    )
  ].join('');

  const sectionsHtml = COCKPIT_PILLARS.filter((pillar) => {
    const hasBrief = briefsByPillar.has(pillar);
    const hasFacts = (factsByPillar.get(pillar)?.length ?? 0) > 0;
    return hasBrief || hasFacts;
  })
    .map((pillar) =>
      renderPillarSection(
        pillar,
        briefsByPillar.get(pillar),
        factsByPillar.get(pillar) ?? [],
        timeZone,
        activePillar !== 'all' && activePillar !== pillar
      )
    )
    .join('');

  return `<div id="reference-view-root" data-reference-state="success" data-active-pillar="${escapeHtml(activePillar)}">
  <div class="ref-toolbar">
    <div class="filter-pills" role="tablist" aria-label="Filter by pillar">${pillarTabsHtml}</div>
    <div class="ref-controls">
      <select id="ref-category-filter" class="ref-category-select" aria-label="Filter by category">
        ${categoryOptionsHtml}
      </select>
      <input id="ref-search-input" class="ref-search-input" type="search" placeholder="Search facts and briefs" aria-label="Search facts and briefs" autocomplete="off" />
      <label class="ref-archived-toggle">
        <input id="ref-include-archived" type="checkbox" />
        <span>Include archived</span>
      </label>
    </div>
  </div>
  <div id="ref-filter-empty" class="empty-panel" hidden>No matching facts or briefs for the current filter.</div>
  <div class="ref-sections">
    ${sectionsHtml}
  </div>
  <script id="reference-view-data" type="application/json">${serializeJsonForHtml(data)}</script>
</div>`;
}
