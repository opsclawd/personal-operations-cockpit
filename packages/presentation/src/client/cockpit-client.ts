export const COCKPIT_CLIENT_JS = `(function () {
  var toastTimer = null;
  var activeFragmentRequestId = 0;
  var activeFragmentController = null;

  function getMain() {
    return document.getElementById('cockpit-main');
  }

  function getToastRegion() {
    return document.getElementById('cockpit-toast-region');
  }

  function escapeClientHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderLoadingState() {
    var main = getMain();
    if (!main) return;
    main.innerHTML =
      '<div role="status" aria-busy="true" aria-label="Loading morning cockpit">' +
      '<section class="cockpit-section" aria-labelledby="now-heading">' +
      '<h2 id="now-heading" class="section-heading">Now</h2>' +
      '<div class="now-grid">' +
      '<div class="skeleton-card"><div class="skeleton-line is-short"></div><div class="skeleton-line is-title"></div><div class="skeleton-line"></div></div>' +
      '<div class="skeleton-card"><div class="skeleton-line is-short"></div><div class="skeleton-line is-title"></div><div class="skeleton-line"></div></div>' +
      '<div class="skeleton-card"><div class="skeleton-line is-short"></div><div class="skeleton-line is-title"></div><div class="skeleton-line"></div></div>' +
      '</div></section>' +
      '<p class="empty-panel">Loading view...</p></div>';
  }

  function renderErrorState(message, targetPath) {
    var main = getMain();
    if (!main) return;
    main.innerHTML =
      '<section class="cockpit-section" role="alert">' +
      '<div class="error-panel">' +
      '<div><h2 class="section-heading">Unable to load view</h2>' +
      '<p>' + escapeClientHtml(message || 'An unexpected error occurred.') + '</p></div>' +
      '<button type="button" class="btn-primary" data-action="retry-view" data-retry-path="' +
      escapeClientHtml(targetPath) + '">Retry</button>' +
      '</div></section>';
  }

  function updateTabState(activeTab) {
    document.body.setAttribute('data-active-tab', activeTab);
    var links = document.querySelectorAll('.tab-link[data-tab-id]');
    for (var i = 0; i < links.length; i++) {
      var link = links[i];
      if (link.getAttribute('data-tab-id') === activeTab) {
        link.setAttribute('aria-current', 'page');
      } else {
        link.removeAttribute('aria-current');
      }
    }
  }

  function applyFragmentPayload(payload, resetFromDom) {
    var syncSlot = document.getElementById('cockpit-sync-banner');
    if (syncSlot && typeof payload.syncBannerHtml === 'string') {
      syncSlot.innerHTML = payload.syncBannerHtml;
    }
    var inboxSlot = document.getElementById('cockpit-inbox-pill-slot');
    if (inboxSlot && typeof payload.inboxPillHtml === 'string') {
      inboxSlot.innerHTML = payload.inboxPillHtml;
    }
    var main = getMain();
    if (main && typeof payload.mainHtml === 'string') {
      main.innerHTML = payload.mainHtml;
    }
    if (typeof payload.activeTab === 'string') {
      updateTabState(payload.activeTab);
    }
    initReferenceView(Boolean(resetFromDom));
  }

  function fetchFragment(pathAndSearch, options) {
    var opts = options || {};
    var requestId = ++activeFragmentRequestId;
    if (activeFragmentController && typeof activeFragmentController.abort === 'function') {
      activeFragmentController.abort();
    }
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    activeFragmentController = controller;

    if (opts.showLoading) {
      renderLoadingState();
    }
    var fetchOpts = { headers: { Accept: 'application/json' } };
    if (controller) {
      fetchOpts.signal = controller.signal;
    }

    return fetch('/api/fragment?path=' + encodeURIComponent(pathAndSearch), fetchOpts)
      .then(function (res) {
        if (!res.ok) {
          throw new Error('Request failed with status ' + res.status);
        }
        return res.json();
      })
      .then(function (payload) {
        if (requestId !== activeFragmentRequestId) {
          return;
        }
        applyFragmentPayload(payload, Boolean(opts.resetReferenceFromDom));
        if (opts.focusSelector) {
          var el = document.querySelector(opts.focusSelector);
          if (el && typeof el.focus === 'function') {
            el.focus();
          }
        } else if (opts.focusMain) {
          var main = getMain();
          if (main && typeof main.focus === 'function') {
            main.focus();
          }
        }
      })
      .catch(function (err) {
        if (requestId !== activeFragmentRequestId || (err && err.name === 'AbortError')) {
          return;
        }
        renderErrorState(err && err.message ? err.message : 'Failed to load view.', pathAndSearch);
      });
  }

  function navigateTo(pathAndSearch, push) {
    if (push) {
      window.history.pushState({ path: pathAndSearch }, '', pathAndSearch);
    }
    return fetchFragment(pathAndSearch, { showLoading: true, focusMain: true, resetReferenceFromDom: true });
  }

  function clearToast() {
    if (toastTimer !== null) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    var region = getToastRegion();
    if (region) {
      region.innerHTML = '';
    }
  }

  function showInfoToast(message) {
    clearToast();
    var region = getToastRegion();
    if (!region) return;
    region.innerHTML =
      '<div class="toast-banner"><span>' + escapeClientHtml(message) + '</span></div>';
    toastTimer = setTimeout(clearToast, 3000);
  }

  function showUndoToast(message, token) {
    clearToast();
    var region = getToastRegion();
    if (!region) return;
    region.innerHTML =
      '<div class="toast-banner" data-undo-toast="true">' +
      '<span>' + escapeClientHtml(message) + '</span>' +
      '<button type="button" class="toast-undo-btn" data-undo-token="' +
      escapeClientHtml(token) + '">Undo</button>' +
      '</div>';
    toastTimer = setTimeout(clearToast, 5000);
  }

  function postTriage(command) {
    return fetch('/api/triage', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(command)
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) {
          throw new Error((data && data.error) || 'Triage action failed');
        }
        return data;
      });
    });
  }

  function currentPath() {
    return window.location.pathname + window.location.search;
  }

  function handleTriageButton(btn) {
    var action = btn.getAttribute('data-triage-action');
    var taskId = btn.getAttribute('data-task-id');
    var taskTitle = btn.getAttribute('data-task-title') || 'Task';
    var command = null;

    if (action === 'complete' || action === 'got-it') {
      command = { type: 'COMPLETE_TASK', taskId: taskId };
    } else if (action === 'not-now') {
      command = { type: 'SNOOZE_TASK', taskId: taskId, preset: 'morning_not_now' };
    } else if (action === 'chased') {
      command = { type: 'CHASED_TASK_FOLLOWUP', taskId: taskId };
    } else if (action === 'reopen') {
      command = { type: 'REOPEN_TASK', taskId: taskId };
    } else if (action === 'unmerge') {
      command = { type: 'UNMERGE_TASK', taskId: taskId };
    } else if (action === 'acknowledge') {
      command = { type: 'ACKNOWLEDGE_NEEDS_REVIEW', taskIds: [taskId] };
    } else if (action === 'acknowledge-all') {
      var rawIds = btn.getAttribute('data-task-ids') || '';
      var ids = rawIds.split(',').filter(Boolean);
      if (ids.length === 0) return;
      command = { type: 'ACKNOWLEDGE_NEEDS_REVIEW', taskIds: ids };
    }

    if (!command) return;
    btn.disabled = true;

    postTriage(command)
      .then(function (res) {
        var undoToken =
          res && res.result && res.result.undoHandle && res.result.undoHandle.token;
        return fetchFragment(currentPath(), {
          focusSelector: '.now-card button, .chase-row button, #cockpit-main'
        }).then(function () {
          if (undoToken && (action === 'complete' || action === 'got-it')) {
            showUndoToast('Completed "' + taskTitle + '".', undoToken);
          } else if (action === 'not-now') {
            showInfoToast('Snoozed "' + taskTitle + '" until tomorrow morning.');
          } else if (action === 'chased') {
            showInfoToast('Recorded chase for "' + taskTitle + '".');
          }
        });
      })
      .catch(function (err) {
        btn.disabled = false;
        showInfoToast(err && err.message ? err.message : 'Unable to complete action.');
      });
  }

  function handleUndoButton(btn) {
    var token = btn.getAttribute('data-undo-token');
    if (!token) return;
    btn.disabled = true;
    postTriage({ type: 'UNDO_TASK_TRIAGE', token: token })
      .then(function () {
        clearToast();
        return fetchFragment(currentPath(), {
          focusSelector: '.now-card button, #cockpit-main'
        });
      })
      .catch(function (err) {
        showInfoToast(err && err.message ? err.message : 'Undo expired.');
      });
  }

  function handleCopyButton(btn) {
    var cmd = btn.getAttribute('data-copy-command');
    if (!cmd) return;
    var tag = btn.querySelector('.sync-command-copy-tag');
    var onCopied = function () {
      if (tag) {
        tag.textContent = 'Copied';
        setTimeout(function () {
          tag.textContent = 'Copy';
        }, 2000);
      }
      showInfoToast('Copied "' + cmd + '"');
    };
    var onCopyError = function () {
      if (tag) {
        tag.textContent = 'Failed';
        setTimeout(function () {
          tag.textContent = 'Copy';
        }, 2000);
      }
      showInfoToast('Clipboard copy failed. Run manually: ' + cmd);
    };
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(cmd).then(onCopied).catch(onCopyError);
    } else {
      onCopyError();
    }
  }

  var REF_CATEGORIES = ['Date', 'Amount', 'Terms', 'Vendor', 'Account', 'Constraint'];
  var REF_PILLARS = ['manotick', 'brockville', 'auto', 'relocation', 'prop-mgmt', 'personal'];

  var refState = {
    pillar: 'all',
    category: 'all',
    search: '',
    includeArchived: false,
    collapsedBriefs: {}
  };
  var refIndex = null;

  function initReferenceView(resetFromDom) {
    var root = document.getElementById('reference-view-root');
    if (!root) {
      refIndex = null;
      return;
    }
    var dataEl = document.getElementById('reference-view-data');
    if (!dataEl) {
      refIndex = null;
      return;
    }

    var dto;
    try {
      dto = JSON.parse(dataEl.textContent || '{}');
    } catch (_e) {
      refIndex = null;
      return;
    }

    if (resetFromDom) {
      refState.pillar = root.getAttribute('data-active-pillar') || 'all';
    }

    var factsById = {};
    var dtoFacts = Array.isArray(dto.facts) ? dto.facts : [];
    for (var i = 0; i < dtoFacts.length; i++) {
      factsById[dtoFacts[i].id] = dtoFacts[i];
    }

    var briefsByPillar = {};
    var dtoBriefs = Array.isArray(dto.briefs) ? dto.briefs : [];
    for (var j = 0; j < dtoBriefs.length; j++) {
      briefsByPillar[dtoBriefs[j].pillar] = dtoBriefs[j];
    }

    var sectionEls = root.querySelectorAll('.ref-pillar-section[data-pillar-section]');
    var sections = [];
    for (var s = 0; s < sectionEls.length; s++) {
      var sectionEl = sectionEls[s];
      var pillar = sectionEl.getAttribute('data-pillar-section');
      var brief = briefsByPillar[pillar];
      var briefNbNames = brief && Array.isArray(brief.sourceNotebooks)
        ? brief.sourceNotebooks.map(function (n) { return n.notebookName; }).join(' ')
        : '';
      var briefHaystack = brief
        ? (pillar + ' ' + brief.summary + ' ' + briefNbNames).toLowerCase()
        : '';

      var bodyEl = sectionEl.querySelector('.ref-brief-body');
      var toggleBtns = sectionEl.querySelectorAll('[data-ref-toggle-brief]');
      var ledgerEl = sectionEl.querySelector('.ref-ledger');
      var emptyEl = sectionEl.querySelector('.ref-pillar-empty');

      var rowEls = sectionEl.querySelectorAll('.ref-fact-row[data-fact-id]');
      var factEntries = [];
      for (var r = 0; r < rowEls.length; r++) {
        var rowEl = rowEls[r];
        var factId = rowEl.getAttribute('data-fact-id');
        var fact = factsById[factId];
        if (!fact) continue;
        var nbNames = Array.isArray(fact.sourceNotebooks)
          ? fact.sourceNotebooks.map(function (n) { return n.notebookName; }).join(' ')
          : '';
        var haystack = (
          fact.id + ' ' +
          fact.category + ' ' +
          fact.label + ' ' +
          fact.value + ' ' +
          (fact.subtopic || '') + ' ' +
          fact.primaryPillar + ' ' +
          nbNames
        ).toLowerCase();

        factEntries.push({
          id: fact.id,
          category: fact.category,
          status: fact.status,
          haystack: haystack,
          rowEl: rowEl
        });
      }

      sections.push({
        pillar: pillar,
        sectionEl: sectionEl,
        hasBrief: Boolean(brief),
        briefHaystack: briefHaystack,
        bodyEl: bodyEl,
        toggleBtns: toggleBtns,
        ledgerEl: ledgerEl,
        emptyEl: emptyEl,
        facts: factEntries
      });
    }

    refIndex = {
      root: root,
      factsById: factsById,
      sections: sections,
      filterEmptyEl: document.getElementById('ref-filter-empty')
    };

    var catSelect = document.getElementById('ref-category-filter');
    if (catSelect) {
      catSelect.value = refState.category;
    }
    var searchInput = document.getElementById('ref-search-input');
    if (searchInput) {
      searchInput.value = refState.search;
    }
    var archivedCheckbox = document.getElementById('ref-include-archived');
    if (archivedCheckbox) {
      archivedCheckbox.checked = refState.includeArchived;
    }

    syncReferencePillarTabs();
    syncCollapsedBriefs();
    applyReferenceFilters();
  }

  function syncReferencePillarTabs() {
    if (!refIndex) return;
    var tabs = refIndex.root.querySelectorAll('[data-ref-pillar]');
    for (var i = 0; i < tabs.length; i++) {
      var tab = tabs[i];
      var isSelected = tab.getAttribute('data-ref-pillar') === refState.pillar;
      tab.setAttribute('aria-selected', isSelected ? 'true' : 'false');
      if (isSelected) {
        tab.classList.add('is-active');
      } else {
        tab.classList.remove('is-active');
      }
    }
  }

  function syncCollapsedBriefs() {
    if (!refIndex) return;
    for (var i = 0; i < refIndex.sections.length; i++) {
      var sec = refIndex.sections[i];
      var collapsed = Boolean(refState.collapsedBriefs[sec.pillar]);
      if (sec.bodyEl) {
        sec.bodyEl.hidden = collapsed;
      }
      for (var b = 0; b < sec.toggleBtns.length; b++) {
        var btn = sec.toggleBtns[b];
        btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
        if (btn.classList.contains('ref-brief-toggle-link')) {
          btn.textContent = collapsed ? 'Show' : 'Hide';
        }
      }
    }
  }

  function applyReferenceFilters() {
    if (!refIndex) return;
    var q = refState.search.trim().toLowerCase();
    var activePillar = refState.pillar;
    var activeCategory = refState.category;
    var includeArchived = refState.includeArchived;
    var anySectionVisible = false;

    for (var i = 0; i < refIndex.sections.length; i++) {
      var sec = refIndex.sections[i];
      if (activePillar !== 'all' && sec.pillar !== activePillar) {
        sec.sectionEl.hidden = true;
        continue;
      }

      var briefMatches = sec.hasBrief && (q === '' || sec.briefHaystack.indexOf(q) !== -1);
      var visibleCount = 0;

      for (var j = 0; j < sec.facts.length; j++) {
        var entry = sec.facts[j];
        var visible =
          (includeArchived || entry.status === 'active') &&
          (activeCategory === 'all' || entry.category === activeCategory) &&
          (q === '' || entry.haystack.indexOf(q) !== -1);
        entry.rowEl.hidden = !visible;
        if (visible) {
          visibleCount += 1;
        }
      }

      if (sec.ledgerEl) {
        sec.ledgerEl.hidden = visibleCount === 0;
      }
      if (sec.emptyEl) {
        sec.emptyEl.hidden = visibleCount > 0;
      }

      var sectionVisible = q === '' || briefMatches || visibleCount > 0;
      sec.sectionEl.hidden = !sectionVisible;
      if (sectionVisible) {
        anySectionVisible = true;
      }
    }

    if (refIndex.filterEmptyEl) {
      refIndex.filterEmptyEl.hidden = anySectionVisible;
    }
  }

  function openReferenceEditForm(rowEl, fact) {
    var existing = rowEl.querySelector('.ref-edit-form');
    if (existing) {
      var existingInput = existing.querySelector('input[name="value"]');
      if (existingInput) existingInput.focus();
      return;
    }

    var catOptions = REF_CATEGORIES.map(function (cat) {
      return '<option value="' + escapeClientHtml(cat) + '"' +
        (cat === fact.category ? ' selected' : '') + '>' + escapeClientHtml(cat) + '</option>';
    }).join('');

    var pillarOptions = REF_PILLARS.map(function (p) {
      return '<option value="' + escapeClientHtml(p) + '"' +
        (p === fact.primaryPillar ? ' selected' : '') + '>' + escapeClientHtml(p) + '</option>';
    }).join('');

    var unlockBtnHtml = Array.isArray(fact.lockedFields) && fact.lockedFields.length > 0
      ? '<button type="button" class="btn-ghost" data-ref-action="unlock-fields" data-fact-id="' +
        escapeClientHtml(fact.id) + '">Unlock fields</button>'
      : '';

    var form = document.createElement('form');
    form.className = 'ref-edit-form';
    form.setAttribute('data-fact-id', fact.id);
    form.innerHTML =
      '<div class="ref-edit-field is-value">' +
      '<label for="ref-edit-value-' + escapeClientHtml(fact.id) + '">Value</label>' +
      '<input id="ref-edit-value-' + escapeClientHtml(fact.id) + '" name="value" type="text" required value="' +
      escapeClientHtml(fact.value) + '" />' +
      '</div>' +
      '<div class="ref-edit-field">' +
      '<label for="ref-edit-category-' + escapeClientHtml(fact.id) + '">Category</label>' +
      '<select id="ref-edit-category-' + escapeClientHtml(fact.id) + '" name="category">' + catOptions + '</select>' +
      '</div>' +
      '<div class="ref-edit-field">' +
      '<label for="ref-edit-pillar-' + escapeClientHtml(fact.id) + '">Pillar</label>' +
      '<select id="ref-edit-pillar-' + escapeClientHtml(fact.id) + '" name="primaryPillar">' + pillarOptions + '</select>' +
      '</div>' +
      '<div class="ref-edit-actions">' +
      '<button type="submit" class="btn-primary">Save</button>' +
      '<button type="button" class="btn-ghost" data-ref-action="cancel-edit" data-fact-id="' +
      escapeClientHtml(fact.id) + '">Cancel</button>' +
      unlockBtnHtml +
      '</div>';

    rowEl.appendChild(form);
    var valueInput = form.querySelector('input[name="value"]');
    if (valueInput) valueInput.focus();
  }

  function handleReferenceActionButton(btn) {
    var action = btn.getAttribute('data-ref-action');
    var factId = btn.getAttribute('data-fact-id');
    if (!action || !factId || !refIndex) return;
    var fact = refIndex.factsById[factId];
    if (!fact) return;

    if (action === 'edit') {
      var rowEl = btn.closest('.ref-fact-row');
      if (rowEl) openReferenceEditForm(rowEl, fact);
      return;
    }

    if (action === 'cancel-edit') {
      var form = btn.closest('.ref-edit-form');
      if (form) form.remove();
      var editBtn = document.querySelector('.ref-fact-row[data-fact-id="' + factId + '"] [data-ref-action="edit"]');
      if (editBtn) editBtn.focus();
      return;
    }

    var command = null;
    var focusSelector = '#cockpit-main';
    var toastMsg = '';

    if (action === 'pin') {
      command = { type: 'TOGGLE_REFERENCE_FACT_PIN', factId: factId, pinned: !fact.pinned };
      focusSelector = '.ref-fact-row[data-fact-id="' + factId + '"] [data-ref-action="pin"]';
      toastMsg = fact.pinned ? 'Unpinned fact.' : 'Pinned fact to top of pillar.';
    } else if (action === 'archive') {
      command = { type: 'ARCHIVE_REFERENCE_FACT', factId: factId };
      focusSelector = '#ref-search-input';
      toastMsg = 'Archived fact "' + fact.label + '".';
    } else if (action === 'restore') {
      command = { type: 'RESTORE_REFERENCE_FACT', factId: factId };
      focusSelector = '.ref-fact-row[data-fact-id="' + factId + '"] [data-ref-action="pin"], #ref-include-archived';
      toastMsg = 'Restored fact "' + fact.label + '".';
    } else if (action === 'unlock-fields') {
      command = { type: 'UNLOCK_REFERENCE_FACT_FIELDS', factId: factId };
      focusSelector = '.ref-fact-row[data-fact-id="' + factId + '"] [data-ref-action="edit"]';
      toastMsg = 'Unlocked fields on "' + fact.label + '".';
    }

    if (!command) return;
    btn.disabled = true;

    postTriage(command)
      .then(function () {
        return fetchFragment(currentPath(), { focusSelector: focusSelector }).then(function () {
          if (toastMsg) showInfoToast(toastMsg);
        });
      })
      .catch(function (err) {
        btn.disabled = false;
        showInfoToast(err && err.message ? err.message : 'Unable to update fact.');
      });
  }

  document.addEventListener('input', function (event) {
    var target = event.target;
    if (!target || target.id !== 'ref-search-input') return;
    refState.search = target.value || '';
    applyReferenceFilters();
  });

  document.addEventListener('change', function (event) {
    var target = event.target;
    if (!target) return;
    if (target.id === 'ref-category-filter') {
      refState.category = target.value || 'all';
      applyReferenceFilters();
    } else if (target.id === 'ref-include-archived') {
      refState.includeArchived = Boolean(target.checked);
      applyReferenceFilters();
    }
  });

  document.addEventListener('submit', function (event) {
    var form = event.target;
    if (!form || !form.classList || !form.classList.contains('ref-edit-form')) return;
    event.preventDefault();
    if (!refIndex) return;

    var factId = form.getAttribute('data-fact-id');
    var fact = refIndex.factsById[factId];
    if (!fact) return;

    var valueInput = form.querySelector('input[name="value"]');
    var catSelect = form.querySelector('select[name="category"]');
    var pillarSelect = form.querySelector('select[name="primaryPillar"]');
    var nextValue = valueInput ? valueInput.value.trim() : '';
    var nextCategory = catSelect ? catSelect.value : fact.category;
    var nextPillar = pillarSelect ? pillarSelect.value : fact.primaryPillar;

    if (!nextValue) {
      showInfoToast('Fact value cannot be empty.');
      if (valueInput) valueInput.focus();
      return;
    }

    var command = { type: 'UPDATE_REFERENCE_FACT', factId: factId };
    var changedCount = 0;
    if (nextValue !== fact.value) {
      command.value = nextValue;
      changedCount += 1;
    }
    if (nextCategory !== fact.category) {
      command.category = nextCategory;
      changedCount += 1;
    }
    if (nextPillar !== fact.primaryPillar) {
      command.primaryPillar = nextPillar;
      changedCount += 1;
    }

    if (changedCount === 0) {
      form.remove();
      var editBtn = document.querySelector('.ref-fact-row[data-fact-id="' + factId + '"] [data-ref-action="edit"]');
      if (editBtn) editBtn.focus();
      return;
    }

    var submitBtn = form.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;

    postTriage(command)
      .then(function () {
        return fetchFragment(currentPath(), {
          focusSelector: '.ref-fact-row[data-fact-id="' + factId + '"] [data-ref-action="edit"]'
        }).then(function () {
          showInfoToast('Saved and locked edited fields.');
        });
      })
      .catch(function (err) {
        if (submitBtn) submitBtn.disabled = false;
        showInfoToast(err && err.message ? err.message : 'Unable to save fact.');
      });
  });

  document.addEventListener('keydown', function (event) {
    var target = event.target;
    if (!target || typeof target.closest !== 'function') return;

    if (event.key === 'Escape') {
      var editForm = target.closest('.ref-edit-form');
      if (editForm) {
        var factId = editForm.getAttribute('data-fact-id');
        editForm.remove();
        var editBtn = document.querySelector('.ref-fact-row[data-fact-id="' + factId + '"] [data-ref-action="edit"]');
        if (editBtn) editBtn.focus();
        return;
      }
    }

    var pillarTab = target.closest('[data-ref-pillar]');
    if (pillarTab && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
      var allTabs = Array.prototype.slice.call(
        document.querySelectorAll('#reference-view-root [data-ref-pillar]')
      );
      var idx = allTabs.indexOf(pillarTab);
      if (idx !== -1 && allTabs.length > 0) {
        event.preventDefault();
        var nextIdx = event.key === 'ArrowRight'
          ? (idx + 1) % allTabs.length
          : (idx - 1 + allTabs.length) % allTabs.length;
        var nextTab = allTabs[nextIdx];
        nextTab.focus();
        refState.pillar = nextTab.getAttribute('data-ref-pillar') || 'all';
        syncReferencePillarTabs();
        applyReferenceFilters();
      }
    }
  });

  document.addEventListener('click', function (event) {
    var target = event.target;
    if (!target || typeof target.closest !== 'function') return;

    var navLink = target.closest('a[data-nav-path]');
    if (navLink && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      var navPath = navLink.getAttribute('data-nav-path');
      if (navPath) {
        navigateTo(navPath, true);
      }
      return;
    }

    var refPillarTab = target.closest('[data-ref-pillar]');
    if (refPillarTab) {
      refState.pillar = refPillarTab.getAttribute('data-ref-pillar') || 'all';
      syncReferencePillarTabs();
      applyReferenceFilters();
      return;
    }

    var refBriefToggle = target.closest('[data-ref-toggle-brief]');
    if (refBriefToggle) {
      var briefPillar = refBriefToggle.getAttribute('data-ref-toggle-brief');
      if (briefPillar) {
        refState.collapsedBriefs[briefPillar] = !refState.collapsedBriefs[briefPillar];
        syncCollapsedBriefs();
      }
      return;
    }

    var refActionBtn = target.closest('button[data-ref-action]');
    if (refActionBtn) {
      handleReferenceActionButton(refActionBtn);
      return;
    }

    var triageBtn = target.closest('button[data-triage-action]');
    if (triageBtn) {
      handleTriageButton(triageBtn);
      return;
    }

    var undoBtn = target.closest('button[data-undo-token]');
    if (undoBtn) {
      handleUndoButton(undoBtn);
      return;
    }

    var copyBtn = target.closest('button[data-copy-command]');
    if (copyBtn) {
      handleCopyButton(copyBtn);
      return;
    }

    var retryBtn = target.closest('button[data-action="retry-view"]');
    if (retryBtn) {
      var retryPath = retryBtn.getAttribute('data-retry-path') || currentPath();
      fetchFragment(retryPath, { showLoading: true, focusMain: true, resetReferenceFromDom: true });
    }
  });

  window.addEventListener('popstate', function () {
    fetchFragment(currentPath(), { showLoading: true, resetReferenceFromDom: true });
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      initReferenceView(true);
    });
  } else {
    initReferenceView(true);
  }
})();
`;
