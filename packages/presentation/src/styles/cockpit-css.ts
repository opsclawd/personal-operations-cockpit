export const COCKPIT_CSS = `
:root {
  --bg-canvas: #E4E8E5;
  --bg-surface: #FFFFFF;
  --border-hairline: #D8DED9;
  --bg-chrome: #D4DBD6;
  --bg-pill: #EDF0EE;
  --ink-primary: #141916;
  --ink-secondary: #525D56;
  --action-primary-bg: #16446E;
  --action-primary-ink: #FFFFFF;
  --action-secondary-bg: #DCE8F4;
  --action-secondary-ink: #16446E;
  --ink-overdue: #9B3A1E;
  --bg-neglected: #FDF2D0;
  --bg-sync-failed: #F5A614;
  --priority-p1-bg: #141916;
  --priority-p1-ink: #FFFFFF;
  --priority-p2-bg: #D4DBD6;
  --priority-p2-ink: #141916;
  --priority-p3-bg: #E8ECE9;
  --priority-p3-ink: #525D56;
  --font-sans: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --font-mono: ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, monospace;
}

*, *::before, *::after {
  box-sizing: border-box;
}

html, body {
  margin: 0;
  padding: 0;
  background-color: var(--bg-canvas);
  color: var(--ink-primary);
  font-family: var(--font-sans);
  font-size: 14px;
  line-height: 1.45;
  -webkit-font-smoothing: antialiased;
}

a {
  color: inherit;
  text-decoration: none;
}

button:focus-visible,
a:focus-visible,
[tabindex]:focus-visible {
  outline: 2px solid var(--action-primary-bg);
  outline-offset: 2px;
}

/* Top Sync Health Bar & Amber Failure Banner */
.sync-bar {
  width: 100%;
  background: var(--ink-primary);
  color: #FFFFFF;
  font-size: 13px;
}

.sync-bar.is-failed {
  background: var(--bg-sync-failed);
  color: var(--ink-primary);
}

.sync-bar-inner {
  max-width: 1280px;
  margin: 0 auto;
  padding: 10px 24px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 24px;
}

.sync-bar.is-failed .sync-bar-inner {
  padding: 16px 24px;
  align-items: flex-start;
}

.sync-bar-healthy-text {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
}

.sync-bar-timestamp {
  font-weight: 600;
}

.sync-bar-delta {
  color: #D4DBD6;
}

.sync-failed-copy {
  flex: 1 1 420px;
  min-width: 0;
}

.sync-failed-title {
  margin: 0 0 4px 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--ink-primary);
}

.sync-failed-detail {
  margin: 0;
  font-size: 13px;
  color: var(--ink-primary);
}

.sync-failed-errors {
  margin: 8px 0 0 0;
  padding-left: 18px;
  font-size: 13px;
}

.sync-failed-commands {
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: 0 0 auto;
}

.sync-command-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.sync-command-hint {
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-primary);
}

.sync-command-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  background: var(--ink-primary);
  color: #FFFFFF;
  border: 1px solid var(--ink-primary);
  border-radius: 4px;
  padding: 6px 10px;
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.sync-command-btn:hover {
  background: #232C27;
}

.sync-command-copy-tag {
  font-family: var(--font-sans);
  font-size: 11px;
  font-weight: 500;
  color: var(--bg-chrome);
}

/* Shell Container & Header */
.cockpit-container {
  max-width: 1280px;
  margin: 0 auto;
  padding: 24px 24px 48px;
}

.cockpit-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 24px;
}

.header-left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px;
}

.date-heading {
  margin: 0;
  font-size: 28px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--ink-primary);
}

.inbox-pill {
  display: inline-flex;
  align-items: center;
  padding: 6px 12px;
  background: var(--bg-surface);
  border: 1px solid var(--border-hairline);
  border-radius: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-primary);
}

.inbox-pill:hover {
  background: var(--bg-pill);
}

.tab-nav {
  display: inline-flex;
  align-items: center;
  background: var(--bg-chrome);
  padding: 4px;
  border-radius: 6px;
  gap: 2px;
}

.tab-link {
  padding: 7px 14px;
  border-radius: 4px;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-primary);
  white-space: nowrap;
}

.tab-link[aria-current="page"] {
  background: var(--bg-surface);
  box-shadow: 0 1px 2px rgba(20, 25, 22, 0.06);
}

/* Section Headings */
.section-heading {
  margin: 0 0 12px 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--ink-primary);
}

.cockpit-section {
  margin-bottom: 28px;
}

/* Now 3-Card Focus Zone */
.now-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
}

.now-card {
  background: var(--bg-surface);
  border: 1px solid var(--border-hairline);
  border-radius: 6px;
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 14px;
}

.now-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.due-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-secondary);
}

.due-label.is-overdue {
  color: var(--ink-overdue);
}

.now-card-title {
  margin: 6px 0 10px 0;
  font-size: 18px;
  font-weight: 700;
  line-height: 1.3;
  color: var(--ink-primary);
}

.meta-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--ink-secondary);
}

.pillar-pill {
  display: inline-block;
  padding: 2px 8px;
  background: var(--bg-pill);
  border-radius: 4px;
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-primary);
}

.priority-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  border-radius: 3px;
  font-size: 11px;
  font-weight: 700;
}

.priority-P1 {
  background: var(--priority-p1-bg);
  color: var(--priority-p1-ink);
}

.priority-P2 {
  background: var(--priority-p2-bg);
  color: var(--priority-p2-ink);
}

.priority-P3 {
  background: var(--priority-p3-bg);
  color: var(--priority-p3-ink);
}

.provenance-badge {
  display: inline-block;
  padding: 1px 6px;
  background: var(--bg-pill);
  border-radius: 4px;
  font-size: 11px;
  font-weight: 600;
  color: var(--ink-secondary);
}

.lock-indicator {
  font-size: 12px;
  color: var(--ink-secondary);
}

.card-actions {
  display: flex;
  align-items: center;
  gap: 12px;
}

.btn-primary {
  background: var(--action-primary-bg);
  color: var(--action-primary-ink);
  border: 1px solid var(--action-primary-bg);
  border-radius: 4px;
  padding: 7px 14px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.btn-primary:hover {
  background: #103556;
}

.btn-ice {
  background: var(--action-secondary-bg);
  color: var(--action-secondary-ink);
  border: 1px solid var(--action-secondary-bg);
  border-radius: 4px;
  padding: 7px 14px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.btn-ice:hover {
  background: #CBDDF0;
}

.btn-ghost {
  background: transparent;
  color: var(--ink-primary);
  border: none;
  padding: 7px 8px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.btn-ghost:hover {
  text-decoration: underline;
}

/* Two-Column Split: Chase today + Coming up */
.morning-split {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 20px;
  margin-bottom: 28px;
}

.panel-list {
  background: var(--bg-surface);
  border: 1px solid var(--border-hairline);
  border-radius: 6px;
  overflow: hidden;
}

.chase-row {
  padding: 14px 18px;
  border-bottom: 1px solid var(--border-hairline);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
}

.chase-row:last-child {
  border-bottom: none;
}

.chase-row-main {
  min-width: 0;
  flex: 1 1 auto;
}

.delegate-pill {
  display: inline-block;
  padding: 2px 8px;
  border: 1px solid var(--border-hairline);
  border-radius: 4px;
  font-size: 12px;
  font-weight: 700;
  color: var(--ink-primary);
  margin-bottom: 4px;
}

.chase-task-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--ink-primary);
  margin: 2px 0;
}

.chase-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.chase-footer {
  margin: 10px 0 0 0;
  font-size: 13px;
  color: var(--ink-secondary);
}

.coming-up-row {
  display: flex;
  align-items: baseline;
  gap: 16px;
  padding: 12px 18px;
  border-bottom: 1px solid var(--border-hairline);
  font-size: 14px;
}

.coming-up-row:last-child {
  border-bottom: none;
}

.coming-up-row:hover {
  background: var(--bg-pill);
}

.coming-up-date {
  flex: 0 0 84px;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-secondary);
}

.coming-up-title {
  font-weight: 500;
  color: var(--ink-primary);
}

/* Neglected Pillar 6-Tile Grid */
.pillar-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.pillar-tile {
  display: block;
  background: var(--bg-surface);
  border: 1px solid var(--border-hairline);
  border-radius: 6px;
  padding: 14px 16px;
}

.pillar-tile:hover {
  border-color: var(--ink-secondary);
}

.pillar-tile.is-neglected {
  background: var(--bg-neglected);
  border-color: #E8D48B;
}

.pillar-tile-name {
  display: block;
  font-family: var(--font-mono);
  font-size: 13px;
  font-weight: 700;
  color: var(--ink-primary);
  margin-bottom: 4px;
}

.pillar-tile-status {
  display: block;
  font-size: 13px;
  color: var(--ink-primary);
}

/* Empty, Loading, Error States */
.empty-panel {
  background: var(--bg-surface);
  border: 1px solid var(--border-hairline);
  border-radius: 6px;
  padding: 20px;
  color: var(--ink-secondary);
  font-size: 14px;
}

.error-panel {
  background: var(--bg-surface);
  border: 1px solid var(--ink-overdue);
  border-radius: 6px;
  padding: 20px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.skeleton-card {
  background: var(--bg-surface);
  border: 1px solid var(--border-hairline);
  border-radius: 6px;
  padding: 20px;
  min-height: 140px;
}

.skeleton-line {
  height: 14px;
  background: var(--bg-pill);
  border-radius: 4px;
  margin-bottom: 10px;
}

.skeleton-line.is-short {
  width: 45%;
}

.skeleton-line.is-title {
  height: 20px;
  width: 80%;
}

/* Secondary Views (All tasks, Reference, Handled) */
.toolbar-card {
  background: var(--bg-surface);
  border: 1px solid var(--border-hairline);
  border-radius: 6px;
  padding: 14px 18px;
  margin-bottom: 18px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.filter-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.filter-pill {
  padding: 4px 10px;
  border-radius: 4px;
  background: var(--bg-pill);
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-primary);
}

.filter-pill.is-active {
  background: var(--ink-primary);
  color: #FFFFFF;
}

.task-list-row {
  padding: 12px 18px;
  border-bottom: 1px solid var(--border-hairline);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.task-list-row:last-child {
  border-bottom: none;
}

.task-list-row.is-highlighted {
  background: var(--bg-neglected);
}

/* Toast Region */
.toast-region {
  position: fixed;
  right: 24px;
  bottom: 24px;
  z-index: 50;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.toast-banner {
  background: var(--ink-primary);
  color: #FFFFFF;
  padding: 12px 16px;
  border-radius: 6px;
  display: flex;
  align-items: center;
  gap: 14px;
  font-size: 13px;
  box-shadow: 0 4px 12px rgba(20, 25, 22, 0.2);
}

.toast-undo-btn {
  background: var(--bg-sync-failed);
  color: var(--ink-primary);
  border: none;
  border-radius: 4px;
  padding: 4px 10px;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

/* Reference View */
[hidden] {
  display: none !important;
}

.ref-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 20px;
}

.ref-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.ref-category-select,
.ref-search-input {
  background: var(--bg-surface);
  border: 1px solid var(--border-hairline);
  border-radius: 4px;
  padding: 7px 10px;
  font-family: var(--font-sans);
  font-size: 13px;
  color: var(--ink-primary);
}

.ref-search-input {
  min-width: 220px;
}

.ref-archived-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-primary);
  cursor: pointer;
}

.ref-pillar-section {
  display: grid;
  grid-template-columns: 180px minmax(0, 1fr);
  gap: 20px;
  padding: 20px 0;
  border-top: 1px solid var(--border-hairline);
}

.ref-pillar-section:first-child {
  border-top: none;
  padding-top: 4px;
}

.ref-pillar-rail {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
}

.ref-pillar-slug {
  font-family: var(--font-mono);
  font-size: 14px;
  font-weight: 700;
  color: var(--ink-primary);
}

.ref-pillar-desc {
  font-size: 12px;
  color: var(--ink-secondary);
}

.ref-brief-toggle-link {
  background: transparent;
  border: none;
  padding: 4px 0 0 0;
  font-size: 12px;
  font-weight: 600;
  color: var(--action-primary-bg);
  cursor: pointer;
}

.ref-brief-toggle-link:hover {
  text-decoration: underline;
}

.ref-pillar-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.ref-brief-card {
  background: var(--bg-surface);
  border: 1px solid var(--border-hairline);
  border-radius: 6px;
  padding: 16px 20px;
}

.ref-brief-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ref-brief-header-btn {
  background: transparent;
  border: none;
  padding: 0;
  cursor: pointer;
  text-align: left;
  color: var(--ink-primary);
}

.ref-brief-title {
  font-size: 15px;
  font-weight: 700;
  color: var(--ink-primary);
}

.ref-brief-synced {
  font-size: 12px;
  color: var(--ink-secondary);
}

.ref-brief-body {
  margin-top: 8px;
}

.ref-brief-summary {
  margin: 0;
  font-size: 14px;
  line-height: 1.5;
  color: var(--ink-primary);
}

.ref-ledger-heading {
  margin: 0 0 8px 0;
  font-size: 13px;
  font-weight: 700;
  color: var(--ink-primary);
}

.ref-ledger {
  background: var(--bg-surface);
  border: 1px solid var(--border-hairline);
  border-radius: 6px;
  overflow: hidden;
}

.ref-fact-row {
  display: grid;
  grid-template-columns: 110px minmax(0, 1fr) auto auto;
  align-items: center;
  border-bottom: 1px solid var(--border-hairline);
}

.ref-fact-row:last-child {
  border-bottom: none;
}

.ref-fact-row.is-inactive {
  background: #F6F8F7;
}

.ref-category-cell {
  align-self: stretch;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 12px 10px;
  background: var(--bg-pill);
  border-right: 1px solid var(--border-hairline);
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-secondary);
}

.ref-fact-main {
  padding: 12px 16px;
  min-width: 0;
}

.ref-fact-label-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 2px;
}

.ref-fact-label {
  font-size: 12px;
  color: var(--ink-secondary);
}

.ref-code {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--ink-secondary);
  background: var(--bg-pill);
  padding: 1px 6px;
  border-radius: 3px;
}

.ref-status-badge {
  display: inline-block;
  padding: 1px 6px;
  border-radius: 3px;
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
}

.ref-status-badge.is-archived {
  background: var(--bg-chrome);
  color: var(--ink-primary);
}

.ref-status-badge.is-superseded {
  background: var(--bg-neglected);
  color: var(--ink-primary);
}

.ref-fact-value-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.ref-fact-value {
  font-size: 14px;
  font-weight: 700;
  color: var(--ink-primary);
  word-break: break-word;
}

.ref-fact-value.is-code {
  font-family: var(--font-mono);
}

.ref-provenance {
  margin-top: 3px;
  font-size: 11px;
  color: var(--ink-secondary);
}

.ref-fact-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 12px 12px;
}

.ref-subtopic {
  font-size: 12px;
  color: var(--ink-secondary);
}

.ref-fact-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 12px 16px;
}

.ref-action-btn {
  background: transparent;
  border: 1px solid transparent;
  border-radius: 4px;
  padding: 4px 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-primary);
  cursor: pointer;
}

.ref-action-btn:hover {
  background: var(--bg-pill);
}

.ref-pin-btn.is-pinned {
  background: var(--bg-surface);
  border-color: var(--border-hairline);
  font-weight: 700;
}

.ref-edit-form {
  grid-column: 1 / -1;
  padding: 14px 16px;
  background: #F8FAF9;
  border-top: 1px solid var(--border-hairline);
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px;
}

.ref-edit-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 140px;
}

.ref-edit-field.is-value {
  flex: 1 1 240px;
}

.ref-edit-field label {
  font-size: 11px;
  font-weight: 600;
  color: var(--ink-secondary);
}

.ref-edit-field input,
.ref-edit-field select {
  background: var(--bg-surface);
  border: 1px solid var(--border-hairline);
  border-radius: 4px;
  padding: 6px 8px;
  font-family: var(--font-sans);
  font-size: 13px;
  color: var(--ink-primary);
}

.ref-edit-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

/* All Tasks Overview */
.tasks-top-split {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 24px;
  margin-bottom: 28px;
  align-items: start;
}

.tasks-top-col {
  min-width: 0;
}

.tasks-panel-list {
  overflow: visible;
}

.do-first-row {
  display: grid;
  grid-template-columns: 52px minmax(0, 1fr) auto auto;
  align-items: stretch;
  border-bottom: 1px solid var(--border-hairline);
}

.do-first-row:last-child {
  border-bottom: none;
}

.priority-block {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  border: none;
  font-family: var(--font-sans);
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  padding: 8px 6px;
}

.priority-block.priority-P1 {
  background: var(--priority-p1-bg);
  color: var(--priority-p1-ink);
}

.priority-block.priority-P2 {
  background: var(--priority-p2-bg);
  color: var(--priority-p2-ink);
}

.priority-block.priority-P3 {
  background: var(--priority-p3-bg);
  color: var(--priority-p3-ink);
}

.do-first-main {
  padding: 12px 14px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  justify-content: center;
}

.tasks-row-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--ink-primary);
  line-height: 1.35;
}

.task-subtopic {
  font-size: 12px;
  color: var(--ink-secondary);
}

.multi-nb-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--bg-pill);
  border: 1px solid var(--border-hairline);
  font-size: 11px;
  font-weight: 600;
  color: var(--ink-secondary);
}

.delegation-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 4px;
  background: var(--bg-surface);
  border: 1px solid var(--border-hairline);
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-secondary);
}

.inline-edit-trigger {
  cursor: pointer;
  border: 1px solid transparent;
  font-family: var(--font-sans);
}

.pillar-pill.inline-edit-trigger {
  font-family: var(--font-mono);
}

.inline-edit-trigger:hover {
  border-color: var(--ink-secondary);
}

.tasks-row-due {
  display: flex;
  align-items: center;
  padding: 10px 10px;
}

.due-edit-btn {
  background: transparent;
  border-radius: 4px;
  padding: 4px 6px;
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.due-date-main {
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-primary);
  white-space: nowrap;
}

.due-date-rel {
  font-size: 11px;
  color: var(--ink-secondary);
  white-space: nowrap;
}

.due-edit-btn.is-overdue .due-date-main,
.due-date-rel.is-overdue,
.timeline-date-col.is-overdue .due-date-main {
  color: var(--ink-overdue);
}

.tasks-row-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 10px 12px 10px 4px;
}

.btn-overflow {
  background: transparent;
  border: 1px solid transparent;
  border-radius: 4px;
  padding: 4px 8px;
  font-size: 16px;
  line-height: 1;
  color: var(--ink-secondary);
  cursor: pointer;
}

.btn-overflow:hover {
  background: var(--bg-pill);
  color: var(--ink-primary);
}

/* 14-Day Timeline */
.timeline-row {
  display: grid;
  grid-template-columns: 88px minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--border-hairline);
}

.timeline-row:last-child {
  border-bottom: none;
}

.timeline-row.is-overdue-row {
  background: var(--bg-neglected);
}

.timeline-date-col {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.timeline-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.timeline-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

/* All Open Tasks Toolbar & Pillar Groups */
.tasks-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px 16px;
  margin-bottom: 16px;
}

.tasks-toolbar .section-heading {
  margin: 0;
  margin-right: 4px;
}

.tab-count {
  font-weight: 400;
  color: var(--ink-secondary);
  margin-left: 2px;
}

.filter-pill.is-active .tab-count {
  color: inherit;
}

.tasks-toolbar-right {
  margin-left: auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.owner-toggle {
  display: inline-flex;
  align-items: center;
  background: var(--bg-chrome);
  padding: 3px;
  border-radius: 6px;
  gap: 2px;
}

.owner-toggle-btn {
  background: transparent;
  border: none;
  border-radius: 4px;
  padding: 5px 10px;
  font-family: var(--font-sans);
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-primary);
  cursor: pointer;
}

.owner-toggle-btn.is-active {
  background: var(--bg-surface);
  box-shadow: 0 1px 2px rgba(20, 25, 22, 0.06);
}

.tasks-pillar-groups {
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.tasks-pillar-section {
  display: grid;
  grid-template-columns: 180px minmax(0, 1fr);
  gap: 20px;
  align-items: start;
}

.tasks-pillar-rail {
  padding-top: 4px;
}

.view-brief-link {
  display: inline-block;
  margin-top: 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--action-primary-bg);
}

.view-brief-link:hover {
  text-decoration: underline;
}

.tasks-pillar-row {
  display: grid;
  grid-template-columns: 52px minmax(0, 1fr) auto auto;
  align-items: stretch;
  border-bottom: 1px solid var(--border-hairline);
}

.tasks-pillar-row:last-child {
  border-bottom: none;
}

.tasks-pillar-row.is-highlighted {
  background: var(--bg-neglected);
}

.tasks-pillar-row-main {
  padding: 12px 16px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  justify-content: center;
}

/* Handled Lifecycle Recovery View */
.handled-section {
  display: grid;
  grid-template-columns: 220px minmax(0, 1fr);
  gap: 20px;
  align-items: start;
  margin-bottom: 24px;
}

.handled-rail .section-heading {
  margin: 0 0 4px 0;
}

.handled-caption {
  margin: 0;
  font-size: 13px;
  color: var(--ink-secondary);
}

.handled-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 16px;
  padding: 14px 16px;
  border-bottom: 1px solid var(--border-hairline);
}

.handled-row:last-child {
  border-bottom: none;
}

.handled-row-main {
  min-width: 0;
}

.handled-row-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--ink-primary);
}

.handled-row-sub {
  font-size: 12px;
  color: var(--ink-secondary);
  margin-top: 2px;
}

.handled-row-meta {
  font-size: 13px;
  color: var(--ink-secondary);
  white-space: nowrap;
}

/* Floating Popovers, Overflow Menu, & Modals */
.cockpit-popover {
  position: fixed;
  z-index: 900;
  background: var(--bg-surface);
  border: 1px solid var(--border-hairline);
  border-radius: 6px;
  box-shadow: 0 8px 24px rgba(20, 25, 22, 0.14);
  padding: 10px;
  min-width: 210px;
  max-width: min(300px, calc(100vw - 16px));
}

.popover-title {
  font-size: 12px;
  font-weight: 700;
  color: var(--ink-secondary);
  margin-bottom: 8px;
}

.popover-sublabel {
  display: block;
  font-size: 11px;
  font-weight: 600;
  color: var(--ink-secondary);
  margin: 6px 0 4px;
}

.popover-option-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.popover-option-btn {
  text-align: left;
  background: var(--bg-surface);
  border: 1px solid var(--border-hairline);
  border-radius: 4px;
  padding: 6px 10px;
  font-family: var(--font-sans);
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-primary);
  cursor: pointer;
}

.popover-option-btn:hover,
.popover-option-btn.is-current {
  background: var(--action-secondary-bg);
  color: var(--action-secondary-ink);
  font-weight: 600;
}

.popover-date-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.popover-date-form input[type="date"] {
  border: 1px solid var(--border-hairline);
  border-radius: 4px;
  padding: 6px 8px;
  font-family: var(--font-sans);
  font-size: 13px;
}

.popover-date-actions {
  display: flex;
  gap: 8px;
}

.snooze-warning {
  background: var(--bg-neglected);
  color: var(--ink-overdue);
  border: 1px solid #E5C97B;
  border-radius: 4px;
  padding: 6px 8px;
  font-size: 12px;
  font-weight: 500;
}

.cockpit-overflow-menu {
  padding: 6px;
  min-width: 240px;
}

.overflow-menu-item {
  display: block;
  width: 100%;
  text-align: left;
  background: transparent;
  border: none;
  border-radius: 4px;
  padding: 7px 10px;
  font-family: var(--font-sans);
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-primary);
  cursor: pointer;
}

.overflow-menu-item:hover {
  background: var(--bg-pill);
}

.overflow-divider {
  height: 1px;
  background: var(--border-hairline);
  margin: 6px 0;
}

.overflow-section-label {
  padding: 2px 10px;
  font-size: 11px;
  font-weight: 700;
  color: var(--ink-secondary);
}

.overflow-provenance {
  padding: 4px 10px 6px;
  font-size: 12px;
  color: var(--ink-secondary);
}

.overflow-prov-title {
  font-weight: 600;
  color: var(--ink-primary);
  margin-bottom: 2px;
}

.overflow-prov-sync {
  font-size: 11px;
  margin-top: 2px;
}

.cockpit-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1000;
  background: rgba(20, 25, 22, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.cockpit-modal {
  background: var(--bg-surface);
  border: 1px solid var(--border-hairline);
  border-radius: 8px;
  box-shadow: 0 12px 32px rgba(20, 25, 22, 0.22);
  width: 100%;
  max-width: 520px;
  max-height: calc(100vh - 32px);
  display: flex;
  flex-direction: column;
  padding: 18px;
  gap: 12px;
}

.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.modal-header .section-heading {
  margin: 0;
}

.modal-subtitle {
  margin: 0;
  font-size: 13px;
  color: var(--ink-secondary);
}

.modal-search-input {
  width: 100%;
  border: 1px solid var(--border-hairline);
  border-radius: 4px;
  padding: 8px 10px;
  font-family: var(--font-sans);
  font-size: 13px;
}

.merge-candidate-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 280px;
  overflow-y: auto;
  border: 1px solid var(--border-hairline);
  border-radius: 4px;
  padding: 6px;
}

.merge-candidate-item {
  text-align: left;
  background: var(--bg-surface);
  border: 1px solid transparent;
  border-radius: 4px;
  padding: 8px 10px;
  cursor: pointer;
}

.merge-candidate-item:hover {
  background: var(--bg-pill);
}

.merge-candidate-item.is-selected {
  background: var(--action-secondary-bg);
  border-color: var(--action-primary-bg);
}

.merge-cand-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-primary);
}

.merge-cand-meta {
  font-size: 11px;
  color: var(--ink-secondary);
  margin-top: 2px;
}

.modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
}

.owner-chase-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.owner-radio-group {
  display: flex;
  gap: 16px;
  font-size: 13px;
  font-weight: 600;
}

.modal-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.modal-field label {
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-secondary);
}

.modal-field input {
  border: 1px solid var(--border-hairline);
  border-radius: 4px;
  padding: 7px 10px;
  font-family: var(--font-sans);
  font-size: 13px;
}

/* Responsive Breakpoints (tablet 768-1023px stacked, >= 1024px full desktop) */
@media (max-width: 1023px) {
  .tasks-top-split {
    grid-template-columns: 1fr;
  }

  .tasks-pillar-section,
  .handled-section {
    grid-template-columns: 1fr;
    gap: 10px;
  }

  .do-first-row,
  .tasks-pillar-row {
    grid-template-columns: 44px minmax(0, 1fr);
  }

  .tasks-row-due,
  .tasks-row-actions {
    grid-column: 1 / -1;
    padding: 6px 12px 10px;
  }

  .handled-row {
    grid-template-columns: 1fr;
    gap: 8px;
  }

  .now-grid {
    grid-template-columns: 1fr;
  }

  .morning-split {
    grid-template-columns: 1fr;
  }

  .pillar-grid {
    grid-template-columns: 1fr;
  }

  .ref-pillar-section {
    grid-template-columns: 1fr;
    gap: 12px;
  }

  .ref-fact-row {
    grid-template-columns: 1fr;
    align-items: stretch;
  }

  .ref-category-cell {
    justify-content: flex-start;
    border-right: none;
    border-bottom: 1px solid var(--border-hairline);
    padding: 8px 14px;
  }

  .ref-fact-meta {
    padding: 0 16px 8px;
  }

  .ref-fact-actions {
    padding: 0 16px 12px;
  }
}

@media (max-width: 640px) {
  .tasks-toolbar-right {
    margin-left: 0;
    width: 100%;
  }

  .filter-pills {
    flex-wrap: wrap;
  }

  .timeline-row {
    grid-template-columns: 1fr;
    gap: 6px;
  }

  .tasks-row-actions {
    flex-wrap: wrap;
  }

  .ref-search-input {
    width: 100%;
    min-width: 0;
  }

  .ref-controls {
    width: 100%;
  }
  .cockpit-container {
    padding: 16px 14px 40px;
  }

  .sync-bar-inner {
    padding: 10px 14px;
  }

  .sync-bar.is-failed .sync-bar-inner {
    padding: 14px;
  }

  .date-heading {
    font-size: 22px;
  }

  .tab-nav {
    width: 100%;
    justify-content: space-between;
  }

  .tab-link {
    flex: 1 1 0;
    text-align: center;
    padding: 7px 6px;
    font-size: 12px;
  }

  .chase-row {
    flex-direction: column;
    align-items: flex-start;
  }

  .toast-region {
    left: 14px;
    right: 14px;
    bottom: 14px;
  }
}
`;
