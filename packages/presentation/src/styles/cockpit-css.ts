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

/* Responsive Breakpoints (mobile-375) */
@media (max-width: 959px) {
  .now-grid {
    grid-template-columns: 1fr;
  }

  .morning-split {
    grid-template-columns: 1fr;
  }

  .pillar-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 640px) {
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
