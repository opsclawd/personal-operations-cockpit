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
    closeFloatingPopover(false);
    closeModal(false);
    initReferenceView(Boolean(resetFromDom));
    initAllTasksView();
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
    } else if (action === 'dismiss') {
      command = { type: 'DISMISS_TASK', taskId: taskId };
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
          } else if (undoToken && action === 'dismiss') {
            showUndoToast('Dismissed "' + taskTitle + '".', undoToken);
          } else if (action === 'not-now') {
            showInfoToast('Snoozed "' + taskTitle + '" until tomorrow morning.');
          } else if (action === 'chased') {
            showInfoToast('Recorded chase for "' + taskTitle + '".');
          } else if (action === 'reopen') {
            showInfoToast('Reopened "' + taskTitle + '".');
          } else if (action === 'unmerge') {
            showInfoToast('Unmerged "' + taskTitle + '" back to open.');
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
          rowEl: rowEl,
          hidden: Boolean(rowEl.hidden)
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
        sectionHidden: Boolean(sectionEl.hidden),
        ledgerHidden: ledgerEl ? Boolean(ledgerEl.hidden) : false,
        emptyHidden: emptyEl ? Boolean(emptyEl.hidden) : false,
        facts: factEntries
      });
    }

    var filterEmptyEl = document.getElementById('ref-filter-empty');
    refIndex = {
      root: root,
      factsById: factsById,
      sections: sections,
      filterEmptyEl: filterEmptyEl,
      filterEmptyHidden: filterEmptyEl ? Boolean(filterEmptyEl.hidden) : false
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
        if (!sec.sectionHidden) {
          sec.sectionEl.hidden = true;
          sec.sectionHidden = true;
        }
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
        var nextHidden = !visible;
        if (entry.hidden !== nextHidden) {
          entry.rowEl.hidden = nextHidden;
          entry.hidden = nextHidden;
        }
        if (visible) {
          visibleCount += 1;
        }
      }

      var nextLedgerHidden = visibleCount === 0;
      if (sec.ledgerEl && sec.ledgerHidden !== nextLedgerHidden) {
        sec.ledgerEl.hidden = nextLedgerHidden;
        sec.ledgerHidden = nextLedgerHidden;
      }
      var nextEmptyHidden = visibleCount > 0;
      if (sec.emptyEl && sec.emptyHidden !== nextEmptyHidden) {
        sec.emptyEl.hidden = nextEmptyHidden;
        sec.emptyHidden = nextEmptyHidden;
      }

      var sectionVisible = q === '' || briefMatches || visibleCount > 0;
      var nextSectionHidden = !sectionVisible;
      if (sec.sectionHidden !== nextSectionHidden) {
        sec.sectionEl.hidden = nextSectionHidden;
        sec.sectionHidden = nextSectionHidden;
      }
      if (sectionVisible) {
        anySectionVisible = true;
      }
    }

    if (refIndex.filterEmptyEl && refIndex.filterEmptyHidden !== anySectionVisible) {
      refIndex.filterEmptyEl.hidden = anySectionVisible;
      refIndex.filterEmptyHidden = anySectionVisible;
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
      return;
    }

    var tasksPillarBtn = target.closest('[data-tasks-filter-pillar]');
    if (tasksPillarBtn) {
      applyTasksFilterNavigation({ pillar: tasksPillarBtn.getAttribute('data-tasks-filter-pillar') || 'all' });
      return;
    }

    var tasksOwnerBtn = target.closest('[data-tasks-filter-owner]');
    if (tasksOwnerBtn) {
      applyTasksFilterNavigation({ owner: tasksOwnerBtn.getAttribute('data-tasks-filter-owner') || 'all' });
      return;
    }

    var tasksReviewBtn = target.closest('[data-tasks-filter-needs-review]');
    if (tasksReviewBtn) {
      var currentReview = tasksState.needsReview;
      applyTasksFilterNavigation({ needsReview: !currentReview });
      return;
    }

    var inlineEditBtn = target.closest('[data-inline-edit]');
    if (inlineEditBtn) {
      var field = inlineEditBtn.getAttribute('data-inline-edit');
      var editTaskId = inlineEditBtn.getAttribute('data-task-id');
      if (field && editTaskId) {
        openInlineFieldPopover(inlineEditBtn, editTaskId, field);
      }
      return;
    }

    var snoozeBtn = target.closest('[data-open-snooze]');
    if (snoozeBtn) {
      var snoozeTaskId = snoozeBtn.getAttribute('data-task-id');
      if (snoozeTaskId) {
        openSnoozePopover(snoozeBtn, snoozeTaskId);
      }
      return;
    }

    var overflowBtn = target.closest('[data-open-overflow]');
    if (overflowBtn) {
      var overflowTaskId = overflowBtn.getAttribute('data-task-id');
      if (overflowTaskId) {
        openOverflowMenu(overflowBtn, overflowTaskId);
      }
      return;
    }

    if (activePopover && !target.closest('#cockpit-floating-popover')) {
      closeFloatingPopover(false);
    }
  });

  var tasksState = {
    todayLocal: '',
    tasksById: {},
    mergeCandidates: [],
    pillar: 'all',
    owner: 'all',
    needsReview: false
  };
  var activePopover = null;
  var activeModal = null;

  function initAllTasksView() {
    var root = document.getElementById('all-tasks-view-root');
    var dataEl = document.getElementById('all-tasks-view-data');
    if (!root || !dataEl) {
      tasksState.tasksById = {};
      tasksState.mergeCandidates = [];
      return;
    }
    var dto;
    try {
      dto = JSON.parse(dataEl.textContent || '{}');
    } catch (_e) {
      return;
    }
    tasksState.todayLocal = dto.todayLocal || '';
    tasksState.pillar = root.getAttribute('data-active-pillar') || 'all';
    tasksState.owner = root.getAttribute('data-active-owner') || 'all';
    tasksState.needsReview = root.getAttribute('data-needs-review') === 'true';
    tasksState.tasksById = {};
    var openList = Array.isArray(dto.openTasks) ? dto.openTasks : [];
    for (var i = 0; i < openList.length; i++) {
      tasksState.tasksById[openList[i].id] = openList[i];
    }
    tasksState.mergeCandidates = Array.isArray(dto.mergeCandidates) ? dto.mergeCandidates : [];

    var highlighted = root.querySelector('.is-highlighted[data-highlighted="true"]');
    if (highlighted && typeof highlighted.scrollIntoView === 'function') {
      highlighted.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }

  function applyTasksFilterNavigation(patch) {
    var nextPillar = patch.pillar !== undefined ? patch.pillar : tasksState.pillar;
    var nextOwner = patch.owner !== undefined ? patch.owner : tasksState.owner;
    var nextReview = patch.needsReview !== undefined ? patch.needsReview : tasksState.needsReview;
    var params = new URLSearchParams();
    if (nextPillar && nextPillar !== 'all') {
      params.set('pillar', nextPillar);
    }
    if (nextOwner && nextOwner !== 'all') {
      params.set('owner', nextOwner);
    }
    if (nextReview) {
      params.set('needsReview', 'true');
    }
    var qs = params.toString();
    var nextPath = '/tasks' + (qs ? '?' + qs : '');
    window.history.pushState({ path: nextPath }, '', nextPath);
    fetchFragment(nextPath, { focusMain: false });
  }

  function addCalendarDaysClient(dateStr, days) {
    if (!dateStr) return '';
    var ms = Date.parse(dateStr + 'T00:00:00Z');
    if (isNaN(ms)) return '';
    var d = new Date(ms + days * 86400000);
    return d.toISOString().slice(0, 10);
  }

  function closeFloatingPopover(restoreFocus) {
    if (!activePopover) return;
    var anchor = activePopover.anchor;
    if (activePopover.el && activePopover.el.parentNode) {
      activePopover.el.parentNode.removeChild(activePopover.el);
    }
    if (anchor) {
      anchor.setAttribute('aria-expanded', 'false');
      if (restoreFocus && typeof anchor.focus === 'function') {
        anchor.focus();
      }
    }
    activePopover = null;
  }

  function positionFloatingPopover(popoverEl, anchorEl) {
    var rect = anchorEl.getBoundingClientRect();
    popoverEl.style.top = '0px';
    popoverEl.style.left = '0px';
    var popRect = popoverEl.getBoundingClientRect();
    var vw = window.innerWidth || document.documentElement.clientWidth || 1280;
    var vh = window.innerHeight || document.documentElement.clientHeight || 800;

    var top = rect.bottom + 4;
    if (top + popRect.height > vh - 8 && rect.top - popRect.height - 4 >= 8) {
      top = rect.top - popRect.height - 4;
    }
    if (top + popRect.height > vh - 8) {
      top = Math.max(8, vh - popRect.height - 8);
    }

    var left = rect.right - popRect.width;
    if (left < 8) {
      left = rect.left;
    }
    if (left + popRect.width > vw - 8) {
      left = Math.max(8, vw - popRect.width - 8);
    }

    popoverEl.style.top = Math.round(top) + 'px';
    popoverEl.style.left = Math.round(left) + 'px';
  }

  function createFloatingPopover(anchorEl, className) {
    if (activePopover && activePopover.anchor === anchorEl) {
      closeFloatingPopover(false);
      return null;
    }
    closeFloatingPopover(false);
    var el = document.createElement('div');
    el.id = 'cockpit-floating-popover';
    el.className = 'cockpit-popover ' + (className || '');
    document.body.appendChild(el);
    anchorEl.setAttribute('aria-expanded', 'true');
    activePopover = { el: el, anchor: anchorEl };
    return el;
  }

  function dispatchFieldUpdate(taskId, fields, toastMessage) {
    var cmd = { type: 'UPDATE_TASK_FIELDS', taskId: taskId };
    var keys = Object.keys(fields);
    for (var i = 0; i < keys.length; i++) {
      cmd[keys[i]] = fields[keys[i]];
    }
    closeFloatingPopover(false);
    closeModal(false);
    return postTriage(cmd)
      .then(function () {
        return fetchFragment(currentPath(), {
          focusSelector: '[data-task-id="' + taskId + '"] button, #cockpit-main'
        }).then(function () {
          showInfoToast(toastMessage || 'Updated and locked field.');
        });
      })
      .catch(function (err) {
        showInfoToast(err && err.message ? err.message : 'Unable to update task.');
      });
  }

  function openInlineFieldPopover(anchorEl, taskId, field) {
    var task = tasksState.tasksById[taskId];
    if (!task) return;
    var pop = createFloatingPopover(anchorEl, 'is-inline-editor');
    if (!pop) return;

    if (field === 'priority') {
      pop.innerHTML =
        '<div class="popover-title">Set priority</div>' +
        '<div class="popover-option-list">' +
        ['P1', 'P2', 'P3'].map(function (p) {
          return '<button type="button" class="popover-option-btn' +
            (task.priority === p ? ' is-current' : '') +
            '" data-set-priority="' + p + '">' + p + '</button>';
        }).join('') +
        '</div>';
      positionFloatingPopover(pop, anchorEl);
      var pBtns = pop.querySelectorAll('[data-set-priority]');
      for (var i = 0; i < pBtns.length; i++) {
        pBtns[i].addEventListener('click', function (e) {
          var val = e.currentTarget.getAttribute('data-set-priority');
          dispatchFieldUpdate(taskId, { priority: val }, 'Priority set to ' + val + ' and locked.');
        });
      }
      if (pBtns[0]) pBtns[0].focus();
      return;
    }

    if (field === 'pillar') {
      pop.innerHTML =
        '<div class="popover-title">Set pillar</div>' +
        '<div class="popover-option-list">' +
        REF_PILLARS.map(function (p) {
          return '<button type="button" class="popover-option-btn' +
            (task.primaryPillar === p ? ' is-current' : '') +
            '" data-set-pillar="' + escapeClientHtml(p) + '">' + escapeClientHtml(p) + '</button>';
        }).join('') +
        '</div>';
      positionFloatingPopover(pop, anchorEl);
      var pilBtns = pop.querySelectorAll('[data-set-pillar]');
      for (var j = 0; j < pilBtns.length; j++) {
        pilBtns[j].addEventListener('click', function (e) {
          var val = e.currentTarget.getAttribute('data-set-pillar');
          dispatchFieldUpdate(taskId, { primaryPillar: val }, 'Pillar set to ' + val + ' and locked.');
        });
      }
      if (pilBtns[0]) pilBtns[0].focus();
      return;
    }

    if (field === 'dueDate') {
      pop.innerHTML =
        '<div class="popover-title">Set due date</div>' +
        '<form class="popover-date-form">' +
        '<input type="date" name="dueDate" value="' + escapeClientHtml(task.dueDate || '') + '" />' +
        '<div class="popover-date-actions">' +
        '<button type="submit" class="btn-primary">Save</button>' +
        '<button type="button" class="btn-ghost" data-clear-due="true">Clear</button>' +
        '</div></form>';
      positionFloatingPopover(pop, anchorEl);
      var input = pop.querySelector('input[name="dueDate"]');
      var form = pop.querySelector('.popover-date-form');
      var clearBtn = pop.querySelector('[data-clear-due]');
      if (form) {
        form.addEventListener('submit', function (e) {
          e.preventDefault();
          var val = input && input.value ? input.value : null;
          dispatchFieldUpdate(taskId, { dueDate: val }, val ? 'Due date set to ' + val + ' and locked.' : 'Due date cleared and locked.');
        });
      }
      if (clearBtn) {
        clearBtn.addEventListener('click', function () {
          dispatchFieldUpdate(taskId, { dueDate: null }, 'Due date cleared and locked.');
        });
      }
      if (input) input.focus();
    }
  }

  function openSnoozePopover(anchorEl, taskId) {
    var task = tasksState.tasksById[taskId];
    if (!task) return;
    var pop = createFloatingPopover(anchorEl, 'is-snooze-popover');
    if (!pop) return;

    var tomorrowDate = addCalendarDaysClient(tasksState.todayLocal, 1);
    var nextWeekDate = addCalendarDaysClient(tasksState.todayLocal, 7);

    pop.innerHTML =
      '<div class="popover-title">Snooze task</div>' +
      '<div class="popover-option-list">' +
      '<button type="button" class="popover-option-btn" data-snooze-preset="tomorrow" data-wake-preview="' + escapeClientHtml(tomorrowDate) + '">Tomorrow (' + escapeClientHtml(tomorrowDate) + ')</button>' +
      '<button type="button" class="popover-option-btn" data-snooze-preset="next_week" data-wake-preview="' + escapeClientHtml(nextWeekDate) + '">Next week (' + escapeClientHtml(nextWeekDate) + ')</button>' +
      '</div>' +
      '<form class="popover-date-form">' +
      '<label class="popover-sublabel" for="snooze-custom-date">Custom wake date</label>' +
      '<input id="snooze-custom-date" type="date" name="wakeDate" value="' + escapeClientHtml(tomorrowDate) + '" />' +
      '<div class="snooze-warning" id="snooze-due-warning" hidden></div>' +
      '<div class="popover-date-actions">' +
      '<button type="submit" class="btn-primary">Snooze</button>' +
      '<button type="button" class="btn-ghost" data-close-popover="true">Cancel</button>' +
      '</div></form>';

    positionFloatingPopover(pop, anchorEl);

    var warnEl = pop.querySelector('#snooze-due-warning');
    var dateInput = pop.querySelector('#snooze-custom-date');
    function updateWarning(wakeStr) {
      if (!warnEl) return;
      if (task.dueDate && wakeStr && wakeStr > task.dueDate) {
        warnEl.textContent = 'Warning: Wake date (' + wakeStr + ') is past due date (' + task.dueDate + ').';
        warnEl.hidden = false;
      } else {
        warnEl.textContent = '';
        warnEl.hidden = true;
      }
    }
    updateWarning(tomorrowDate);
    if (dateInput) {
      dateInput.addEventListener('input', function () {
        updateWarning(dateInput.value);
      });
    }

    function submitSnooze(command) {
      closeFloatingPopover(false);
      postTriage(command)
        .then(function (res) {
          var undoToken = res && res.result && res.result.undoHandle && res.result.undoHandle.token;
          return fetchFragment(currentPath(), { focusSelector: '#cockpit-main' }).then(function () {
            if (undoToken) {
              showUndoToast('Snoozed "' + task.title + '".', undoToken);
            } else {
              showInfoToast('Snoozed "' + task.title + '".');
            }
          });
        })
        .catch(function (err) {
          showInfoToast(err && err.message ? err.message : 'Unable to snooze task.');
        });
    }

    var presetBtns = pop.querySelectorAll('[data-snooze-preset]');
    for (var i = 0; i < presetBtns.length; i++) {
      presetBtns[i].addEventListener('click', function (e) {
        var preset = e.currentTarget.getAttribute('data-snooze-preset');
        submitSnooze({ type: 'SNOOZE_TASK', taskId: taskId, preset: preset });
      });
    }

    var form = pop.querySelector('.popover-date-form');
    if (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var wakeDate = dateInput ? dateInput.value : '';
        if (!wakeDate) return;
        submitSnooze({ type: 'SNOOZE_TASK', taskId: taskId, wakeDate: wakeDate });
      });
    }

    var cancelBtn = pop.querySelector('[data-close-popover]');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', function () {
        closeFloatingPopover(true);
      });
    }
    if (presetBtns[0]) presetBtns[0].focus();
  }

  function openOverflowMenu(anchorEl, taskId) {
    var task = tasksState.tasksById[taskId];
    if (!task) return;
    var pop = createFloatingPopover(anchorEl, 'cockpit-overflow-menu');
    if (!pop) return;
    pop.setAttribute('role', 'menu');

    var lockedFields = Array.isArray(task.lockedFields) ? task.lockedFields : [];
    var unlockHtml = '';
    if (lockedFields.length > 0) {
      unlockHtml =
        '<div class="overflow-divider"></div>' +
        '<div class="overflow-section-label">Unlock AI-managed fields</div>' +
        lockedFields.map(function (f) {
          return '<button type="button" role="menuitem" class="overflow-menu-item" data-unlock-field="' + escapeClientHtml(f) + '">Unlock ' + escapeClientHtml(f) + '</button>';
        }).join('') +
        (lockedFields.length > 1
          ? '<button type="button" role="menuitem" class="overflow-menu-item" data-unlock-all="true">Unlock all fields</button>'
          : '');
    }

    var nbList = Array.isArray(task.sourceNotebooks) && task.sourceNotebooks.length > 0
      ? task.sourceNotebooks.map(function (nb) { return nb.notebookName; }).join(', ')
      : 'None';

    pop.innerHTML =
      '<button type="button" role="menuitem" class="overflow-menu-item" data-overflow-merge="true">Mark as duplicate of…</button>' +
      '<button type="button" role="menuitem" class="overflow-menu-item" data-overflow-owner="true">Change owner / Waiting on…</button>' +
      unlockHtml +
      '<div class="overflow-divider"></div>' +
      '<div class="overflow-provenance">' +
      '<div class="overflow-prov-title">Source notebooks</div>' +
      '<div class="overflow-prov-text">' + escapeClientHtml(nbList) + '</div>' +
      '<div class="overflow-prov-sync">Synced: ' + escapeClientHtml(task.lastSyncedAt || '') + '</div>' +
      '</div>';

    positionFloatingPopover(pop, anchorEl);

    var mergeItem = pop.querySelector('[data-overflow-merge]');
    if (mergeItem) {
      mergeItem.addEventListener('click', function () {
        closeFloatingPopover(false);
        openMergeModal(task, anchorEl);
      });
    }

    var ownerItem = pop.querySelector('[data-overflow-owner]');
    if (ownerItem) {
      ownerItem.addEventListener('click', function () {
        closeFloatingPopover(false);
        openOwnerModal(task, anchorEl);
      });
    }

    var unlockBtns = pop.querySelectorAll('[data-unlock-field]');
    for (var i = 0; i < unlockBtns.length; i++) {
      unlockBtns[i].addEventListener('click', function (e) {
        var f = e.currentTarget.getAttribute('data-unlock-field');
        closeFloatingPopover(false);
        postTriage({ type: 'UNLOCK_TASK_FIELDS', taskId: taskId, fields: [f] })
          .then(function () {
            return fetchFragment(currentPath(), { focusSelector: '[data-task-id="' + taskId + '"] [data-open-overflow], #cockpit-main' }).then(function () {
              showInfoToast('Unlocked ' + f + ' field.');
            });
          })
          .catch(function (err) {
            showInfoToast(err && err.message ? err.message : 'Unable to unlock field.');
          });
      });
    }

    var unlockAllBtn = pop.querySelector('[data-unlock-all]');
    if (unlockAllBtn) {
      unlockAllBtn.addEventListener('click', function () {
        closeFloatingPopover(false);
        postTriage({ type: 'UNLOCK_TASK_FIELDS', taskId: taskId })
          .then(function () {
            return fetchFragment(currentPath(), { focusSelector: '[data-task-id="' + taskId + '"] [data-open-overflow], #cockpit-main' }).then(function () {
              showInfoToast('Unlocked all AI-managed fields.');
            });
          })
          .catch(function (err) {
            showInfoToast(err && err.message ? err.message : 'Unable to unlock fields.');
          });
      });
    }

    if (mergeItem) mergeItem.focus();
  }

  function closeModal(restoreFocus) {
    if (!activeModal) return;
    var anchor = activeModal.anchor;
    if (activeModal.el && activeModal.el.parentNode) {
      activeModal.el.parentNode.removeChild(activeModal.el);
    }
    activeModal = null;
    if (restoreFocus && anchor && typeof anchor.focus === 'function') {
      anchor.focus();
    }
  }

  function openMergeModal(sourceTask, anchorEl) {
    closeModal(false);
    var backdrop = document.createElement('div');
    backdrop.id = 'cockpit-modal-backdrop';
    backdrop.className = 'cockpit-modal-backdrop';
    backdrop.innerHTML =
      '<div class="cockpit-modal" role="dialog" aria-modal="true" aria-labelledby="merge-modal-title">' +
      '<div class="modal-header">' +
      '<h2 id="merge-modal-title" class="section-heading">Mark as duplicate of…</h2>' +
      '<button type="button" class="btn-ghost" data-close-modal="true" aria-label="Close modal">✕</button>' +
      '</div>' +
      '<p class="modal-subtitle">Folding <strong>' + escapeClientHtml(sourceTask.title) + '</strong> into an open or recent done parent task.</p>' +
      '<input id="merge-search-input" class="modal-search-input" type="search" placeholder="Search open or 90-day done tasks..." aria-label="Search merge target tasks" />' +
      '<div id="merge-candidate-list" class="merge-candidate-list" role="listbox" aria-label="Merge target candidates"></div>' +
      '<div class="modal-footer">' +
      '<button type="button" class="btn-ghost" data-close-modal="true">Cancel</button>' +
      '<button type="button" id="confirm-merge-btn" class="btn-primary" disabled>Merge duplicate</button>' +
      '</div></div>';

    document.body.appendChild(backdrop);
    activeModal = { el: backdrop, anchor: anchorEl };

    var selectedTargetId = null;
    var selectedTargetTitle = '';
    var searchInput = backdrop.querySelector('#merge-search-input');
    var listEl = backdrop.querySelector('#merge-candidate-list');
    var confirmBtn = backdrop.querySelector('#confirm-merge-btn');

    function renderCandidates() {
      if (!listEl) return;
      var q = (searchInput ? searchInput.value : '').trim().toLowerCase();
      var candidates = tasksState.mergeCandidates.filter(function (c) {
        if (c.id === sourceTask.id) return false;
        if (!q) return true;
        var hay = (
          c.id + ' ' + c.title + ' ' + c.primaryPillar + ' ' + (c.subtopic || '') + ' ' +
          (Array.isArray(c.aliases) ? c.aliases.join(' ') : '')
        ).toLowerCase();
        return hay.indexOf(q) !== -1;
      });

      if (candidates.length === 0) {
        listEl.innerHTML = '<div class="empty-panel">No matching open or 90-day done tasks found.</div>';
        return;
      }

      listEl.innerHTML = candidates.map(function (c) {
        var isSel = c.id === selectedTargetId;
        var statusLabel = c.status === 'done' ? 'done (recent)' : 'open';
        return '<button type="button" role="option" aria-selected="' + (isSel ? 'true' : 'false') + '" class="merge-candidate-item' + (isSel ? ' is-selected' : '') + '" data-merge-target-id="' + escapeClientHtml(c.id) + '" data-merge-target-title="' + escapeClientHtml(c.title) + '">' +
          '<div class="merge-cand-title">' + escapeClientHtml(c.title) + '</div>' +
          '<div class="merge-cand-meta">' + escapeClientHtml(c.id) + ' · ' + escapeClientHtml(c.primaryPillar) + ' · ' + escapeClientHtml(statusLabel) + '</div>' +
          '</button>';
      }).join('');
    }

    renderCandidates();

    if (searchInput) {
      searchInput.addEventListener('input', renderCandidates);
      searchInput.focus();
    }

    if (listEl) {
      listEl.addEventListener('click', function (e) {
        var opt = e.target && e.target.closest ? e.target.closest('[data-merge-target-id]') : null;
        if (!opt) return;
        selectedTargetId = opt.getAttribute('data-merge-target-id');
        selectedTargetTitle = opt.getAttribute('data-merge-target-title') || '';
        if (confirmBtn) confirmBtn.disabled = !selectedTargetId;
        renderCandidates();
      });
    }

    if (confirmBtn) {
      confirmBtn.addEventListener('click', function () {
        if (!selectedTargetId) return;
        confirmBtn.disabled = true;
        postTriage({
          type: 'MERGE_TASK',
          sourceTaskId: sourceTask.id,
          targetTaskId: selectedTargetId
        })
          .then(function () {
            closeModal(false);
            return fetchFragment(currentPath(), { focusSelector: '#cockpit-main' }).then(function () {
              showInfoToast('Merged into "' + selectedTargetTitle + '".');
            });
          })
          .catch(function (err) {
            confirmBtn.disabled = false;
            showInfoToast(err && err.message ? err.message : 'Unable to merge task.');
          });
      });
    }

    backdrop.addEventListener('click', function (e) {
      if (e.target === backdrop || (e.target && e.target.closest && e.target.closest('[data-close-modal]'))) {
        closeModal(true);
      }
    });
  }

  function openOwnerModal(task, anchorEl) {
    closeModal(false);
    var isWaiting = task.owner && task.owner.indexOf('waiting_on:') === 0;
    var currentDelegate = isWaiting ? task.owner.slice('waiting_on:'.length).trim() : '';
    var backdrop = document.createElement('div');
    backdrop.id = 'cockpit-modal-backdrop';
    backdrop.className = 'cockpit-modal-backdrop';
    backdrop.innerHTML =
      '<div class="cockpit-modal" role="dialog" aria-modal="true" aria-labelledby="owner-modal-title">' +
      '<div class="modal-header">' +
      '<h2 id="owner-modal-title" class="section-heading">Change owner / Waiting on</h2>' +
      '<button type="button" class="btn-ghost" data-close-modal="true" aria-label="Close modal">✕</button>' +
      '</div>' +
      '<form id="owner-chase-form" class="owner-chase-form">' +
      '<div class="owner-radio-group">' +
      '<label><input type="radio" name="ownerMode" value="me"' + (!isWaiting ? ' checked' : '') + ' /> Mine (me)</label>' +
      '<label><input type="radio" name="ownerMode" value="waiting_on"' + (isWaiting ? ' checked' : '') + ' /> Waiting on</label>' +
      '</div>' +
      '<div class="modal-field">' +
      '<label for="owner-delegate-input">Waiting on name</label>' +
      '<input id="owner-delegate-input" type="text" name="delegateName" value="' + escapeClientHtml(currentDelegate) + '" placeholder="e.g. Lawyer, Taz, Accountant"' + (!isWaiting ? ' disabled' : '') + ' />' +
      '</div>' +
      '<div class="modal-field">' +
      '<label for="owner-chase-date">Next chase date (optional)</label>' +
      '<input id="owner-chase-date" type="date" name="nextChaseDate" value="' + escapeClientHtml(task.nextChaseDate || '') + '"' + (!isWaiting ? ' disabled' : '') + ' />' +
      '</div>' +
      '<div class="modal-footer">' +
      '<button type="button" class="btn-ghost" data-close-modal="true">Cancel</button>' +
      '<button type="submit" class="btn-primary">Save owner</button>' +
      '</div></form></div>';

    document.body.appendChild(backdrop);
    activeModal = { el: backdrop, anchor: anchorEl };

    var form = backdrop.querySelector('#owner-chase-form');
    var radios = backdrop.querySelectorAll('input[name="ownerMode"]');
    var nameInput = backdrop.querySelector('#owner-delegate-input');
    var chaseInput = backdrop.querySelector('#owner-chase-date');

    function syncMode() {
      var mode = 'me';
      for (var i = 0; i < radios.length; i++) {
        if (radios[i].checked) mode = radios[i].value;
      }
      var waiting = mode === 'waiting_on';
      if (nameInput) nameInput.disabled = !waiting;
      if (chaseInput) chaseInput.disabled = !waiting;
    }

    for (var r = 0; r < radios.length; r++) {
      radios[r].addEventListener('change', syncMode);
    }

    if (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var mode = 'me';
        for (var i = 0; i < radios.length; i++) {
          if (radios[i].checked) mode = radios[i].value;
        }
        var fields = {};
        if (mode === 'me') {
          fields.owner = 'me';
          fields.nextChaseDate = null;
        } else {
          var delegate = nameInput ? nameInput.value.trim() : '';
          if (!delegate) {
            showInfoToast('Please enter who you are waiting on.');
            if (nameInput) nameInput.focus();
            return;
          }
          fields.owner = 'waiting_on:' + delegate;
          if (chaseInput && chaseInput.value) {
            fields.nextChaseDate = chaseInput.value;
          }
        }
        dispatchFieldUpdate(task.id, fields, 'Updated owner and locked field.');
      });
    }

    backdrop.addEventListener('click', function (e) {
      if (e.target === backdrop || (e.target && e.target.closest && e.target.closest('[data-close-modal]'))) {
        closeModal(true);
      }
    });

    if (isWaiting && nameInput) {
      nameInput.focus();
    } else if (radios[0]) {
      radios[0].focus();
    }
  }

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      if (activeModal) {
        closeModal(true);
        return;
      }
      if (activePopover) {
        closeFloatingPopover(true);
      }
    }
  });

  window.addEventListener('popstate', function () {
    fetchFragment(currentPath(), { showLoading: true, resetReferenceFromDom: true });
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      initReferenceView(true);
      initAllTasksView();
    });
  } else {
    initReferenceView(true);
    initAllTasksView();
  }
})();
`;
