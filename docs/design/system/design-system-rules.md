# Personal Operations Cockpit — Visual Design System

## 1. Aesthetic Direction and Core Principles

* **Calm, utilitarian density:** High-signal operational interface inspired by crisp print ledgers and editorial tables. Zero decorative gradients, zero drop-shadow clutter, and zero Kanban/Gantt chrome.
* **Scannable in 60 seconds:** Clear typographic hierarchy separates the primary 3-card `Now` focus zone on `Morning` from denser operational tables on `All tasks` and `Reference`.
* **Consistent navigation shell:** Every view shares a full-width top sync status bar, a left-aligned date heading (e.g., `Monday 28 December`), and a right-aligned 4-tab segmented view switcher: `Morning` | `All tasks` | `Reference` | `Handled`.

## 2. Color Palette and Semantic Tokens

* **Page canvas:** Cool muted light-sage gray (`#E4E8E5` / `#E6EAE7`).
* **Card and table surface:** Crisp white (`#FFFFFF`) with subtle 1px hairline dividers (`#D8DED9`).
* **Secondary pill / header chrome:** Soft neutral gray-green (`#D4DBD6` / `#EDF0EE`).
* **Primary ink:** Deep charcoal (`#141916`) for titles, dates, and `P1` badges.
* **Secondary ink:** Muted slate (`#525D56`) for metadata, subtopics, and helper descriptions.
* **Primary action (`Done` on `Morning`):** Deep navy blue (`#16446E`) with white text.
* **Secondary action (`Done` on `All tasks`, `Chased`, `Reopen`, `Unmerge`):** Soft ice blue (`#DCE8F4`) with deep navy text (`#16446E`).
* **Overdue / urgent text:** Rust / burnt sienna (`#9B3A1E`).
* **Warning / attention highlight (overdue rows, neglected pillar card):** Soft warm amber (`#FDF2D0` / `#FDECB8`).
* **Sync failure banner (`Sync failed`):** High-visibility solid amber (`#F5A614`) with dark charcoal text (`#141916`) and dark code-pill command blocks (`#141916` background, light monospace text).
* **Priority badges:**
  * `P1`: Solid charcoal block (`#141916`) with bold white text.
  * `P2`: Muted medium-gray block (`#D4DBD6`) with charcoal text.
  * `P3`: Light neutral block (`#E8ECE9`) with muted slate text.

## 3. Typography and Spacing

* **Primary UI font:** Clean geometric/grotesque sans-serif (system sans / Inter / IBM Plex Sans) with strong weight contrast (`700` for page date and card titles, `600` for section headers and buttons, `400` for metadata).
* **Monospace accents:** Used strictly for pillar slugs (`manotick`, `brockville`, `auto`, `relocation`, `prop-mgmt`, `personal`), CLI recovery commands (`nlm auth refresh`, `nlm login`), and reference codes (`FILE-0000`, `MOVE-0000`).
* **Layout grid:** Centered max-width container (\~1280px) with generous outer breathing room, 3-column grid for `Now` cards and the 6-pillar `Is anything being neglected?` grid, and balanced 2-column splits for `Chase today` / `Coming up` and `Do these first` / `Due by ...`.

## 4. State Cues and Micro-Affordances

* **Field-level lock icon:** A tiny muted padlock icon appears directly beside any manually overridden field (`P1` badge, due date, pillar pill, or reference fact value) to indicate AI sync cannot overwrite it.
* **Multi-notebook provenance badge:** Compact `+1` (or `+N`) suffix next to the source subtopic when a task is cited by more than one notebook.
* **Delegation tag:** Outlined neutral pill (`Waiting on: Taz`, `Waiting on: Accountant`, `Waiting on: Lawyer`) kept visually distinct from pillar tags.
* **Row overflow menu (`⋯`):** Right-aligned inside task rows on `All tasks` with adequate right padding so the trigger never clips against container borders.