# Personal Operations Cockpit — Interaction Specification

## 1. Global Header and Sync Health Bar

* **Healthy sync bar:** Dark charcoal top strip showing `Synced today at HH:MM` and delta summary (`All 6 pillars checked. X tasks added, Y updated, Z completed.`).
* **Failed / stale sync bar (`Sync failed`):** Replaces the dark strip with a full-width amber banner stating the exact staleness age, confirming the run stopped before modifying data, reassuring the operator that existing tasks and reference facts remain readable and triageable, and displaying copyable CLI commands (`nlm auth refresh`, fallback `nlm login`).
* **View switcher:** Instant client-side navigation between `Morning` (`/`), `All tasks` (`/tasks`), `Reference` (`/reference`), and `Handled` (`/handled`).

## 2. Morning View (`morning.png`)

* **Unsorted inbox pill (`N new items to sort`):** Displayed next to the date heading whenever newly synced tasks have `needsReview = true`. Clicking opens a quick review drawer or filters `All tasks` to newly synced items where the operator can accept, edit, snooze, dismiss, or merge them; acknowledging clears the count.
* **`Now` (3-Card Focus Zone):**
  * Displays at most 3 highest-priority operator-owned (`owner = me`) open tasks, ranked deterministically by overdue status, earliest due date, and priority (`P1` first).
  * Clicking **`Done`** marks the task `done`, immediately removes the card, promotes the next eligible candidate into the vacated slot, and shows a brief undo toast.
  * Clicking **`Not now`** demotes/snoozes the card out of today's `Now` focus (until tomorrow morning's review) and promotes the next eligible candidate.
* **`Chase today` (Delegated Follow-Ups):**
  * Lists delegated tasks (`owner = waiting_on:<name>`) whose `nextChaseDate` is today or overdue, plus a compact footer line summarizing upcoming chases (e.g., `Also waiting on: Lawyer (chase Mon 4 Jan), Contractor (chase Thu 7 Jan).`).
  * Clicking **`Chased`** records `lastChasedAt = now`, advances `nextChaseDate` by the default follow-up interval (+2 business days), and removes the item from today's chase list.
  * Clicking **`Got it`** marks the delegated task `done`.
* **`Coming up`:** Compact chronological list of upcoming open tasks due within the next 14 days (excluding items already surfaced in `Now`). Clicking a row jumps to or highlights the task in `All tasks`.
* **`Is anything being neglected?`:** 6-tile grid (one per pillar) summarizing current activity (`You are working on it now.`, `Chasing Taz today.`, `Next deadline is Tue 5 Jan.`). Any pillar with no items in `Now`, no items in `Chase today`, and no deadline within 14 days highlights in soft amber with its next suggested backlog step; clicking any tile opens that pillar filtered in `All tasks`.

## 3. All Tasks View (`all-tasks.png`)

* **`Do these first` (Top 5 Cap):** Displays at most 5 highest-priority `open` tasks across all pillars with inline `Done`, `Snooze`, `Dismiss`, and `⋯` overflow actions.
* **`Due by <Date + 14d>`:** Chronological 14-day deadline list with overdue items highlighted in soft amber at the top, showing `Done` and `⋯`.
* **`All open tasks`:**
  * Filterable by pillar tabs (`all`, `manotick`, `brockville`, `auto`, `relocation`, `prop-mgmt`, `personal`) with live open counts, and by owner toggle (`All` | `Mine` | `Waiting on`).
  * Each pillar section includes a `View brief →` link that navigates directly to that pillar on `Reference`.
* **Direct Inline Overrides (Auto-Locking):**
  * Clicking a task's **priority badge (`P1`/`P2`/`P3`)**, **pillar pill**, or **due date** opens an inline selector.
  * Saving a manual change automatically adds that field to `lockedFields[]` and renders the muted padlock icon next to the field.
* **Snooze Popover:** Offers `Tomorrow`, `Next week`, or a custom date picker. If the chosen wake date is past the task's `dueDate`, displays an inline warning (final warning vs. hard-block policy resolved in Discovery).
* **Row Overflow Menu (`⋯`):**
  * **Mark as duplicate of…**: Opens a searchable modal across `open` and recent `done` tasks; confirming merges the current task (`status = merged`, `mergedIntoTaskId = parent.id`), folds its title and `sourceNotebooks[]` into the parent, and removes it from active views.
  * **Change owner / Waiting on…**: Switches between `me` and `waiting_on:<name>` with optional `nextChaseDate`.
  * **Unlock AI-managed fields**: Shown when `lockedFields.length > 0`; clears locks so future syncs may update those fields again.
  * **Source provenance footer**: Lists all `sourceNotebooks[]` and `lastSyncedAt`.

## 4. Reference View (`reference.png`)

* **Pillar filters and search:** Top pillar tabs (`all` + 6 pillars) and instant keyword search filtering both `Where things stand` briefs and `Key facts`.
* **Pillar Status Briefs:** Collapsible (`Hide` / `Show`) narrative summary per pillar with `Last synced` timestamp.
* **Key Facts Ledger:**
  * Typed rows (`Date`, `Amount`, `Terms`, `Vendor`, `Account`, `Constraint`) with pillar pill and source subtopic.
  * **`Pin` / `Pinned`**: Toggles pinning to keep critical facts at the top of the pillar.
  * **`Edit`**: Inline edit of fact value, category, or pillar; saving adds edited fields to `lockedFields[]` and displays the muted padlock icon.
  * **`Archive`**: Moves obsolete facts to `archived` so future syncs never resurrect them (with a toggle or `Handled` section to restore archived facts if needed).

## 5. Handled View (`handled.png`)

* Four clearly labeled lifecycle groups with one-line explanatory captions:
  * **Snoozed**: Shows wake date (`Wakes Mon 4 Jan`) and **`Reopen`**.
  * **Done**: Distinguishes `Done by you, <date>` from `Closed by sync, <time>` with **`Reopen`**.
  * **Dismissed**: Shows dismissal date with **`Reopen`**.
  * **Merged**: Shows `Merged into: <Parent task title>` with **`Unmerge`** (restores the task to `open` and removes the alias link).