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

  function applyFragmentPayload(payload) {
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
        applyFragmentPayload(payload);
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
    return fetchFragment(pathAndSearch, { showLoading: true, focusMain: true });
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
      fetchFragment(retryPath, { showLoading: true, focusMain: true });
    }
  });

  window.addEventListener('popstate', function () {
    fetchFragment(currentPath(), { showLoading: true });
  });
})();
`;
