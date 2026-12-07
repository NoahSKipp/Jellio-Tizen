// Changelog popup matching ChangelogPopup.kt with expandable Previous Versions history.
import { CURRENT_CHANGELOG, LATEST_BIG_CHANGELOG, CHANGELOG_RELEASES } from '../changelog/changelog.js';
import { ChangelogPrefs } from '../../data/prefs.js';
import { getSession } from '../../data/session.js';
import { pushFocusTrap, popFocusTrap, focusFirstIn } from '../../input/spatialNav.js';
import { t } from '../../runtime/i18n.js';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class ChangelogPopup {
  constructor(options = {}) {
    this.release = options.release || LATEST_BIG_CHANGELOG || CURRENT_CHANGELOG;
    this.onDismiss = options.onDismiss || (() => {});
    this.container = null;
    this.showHistory = false;
  }

  show() {
    this.container = document.createElement('div');
    this.container.className = 'jellio-card-dialog-scrim';
    this.container.setAttribute('data-focus-group', 'changelog-popup');

    this.render();
    this.attachEvents();

    const overlayRoot = document.getElementById('jellio-overlay-root');
    if (overlayRoot) {
      overlayRoot.appendChild(this.container);
      pushFocusTrap(this.container, () => this.dismiss());
    }
  }

  render() {
    if (!this.container) return;
    const items = this.release.highlights || this.release.features || [];
    const highlightsHtml = items
      .map(
        (h) => `
        <div class="jellio-changelog-highlight-card" data-focusable="true">
          <div style="font-weight: 700; font-size: 15px; margin-bottom: 4px; color: var(--jellio-text);">${escapeHtml(h.title)}</div>
          <div style="font-size: 13px; color: var(--jellio-text-secondary); line-height: 1.45;">${escapeHtml(h.description)}</div>
        </div>
      `
      )
      .join('');

    const previousReleases = CHANGELOG_RELEASES.filter((r) => r.version !== this.release.version);
    const historyHtml = this.showHistory
      ? `
        <div style="margin-top: 14px; display: flex; flex-direction: column; gap: 12px; border-top: 1px solid var(--jellio-border); padding-top: 14px;">
          ${previousReleases
            .map(
              (rel) => `
              <div class="jellio-changelog-highlight-card" data-focusable="true">
                <div style="display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 4px;">
                  <span style="font-weight: 700; font-size: 15px; color: #ffffff;">Version ${escapeHtml(rel.version)}</span>
                </div>
                <div style="font-size: 13px; color: var(--jellio-text-secondary); line-height: 1.4;">${escapeHtml(rel.summary || '')}</div>
              </div>
            `
            )
            .join('')}
        </div>
      `
      : '';

    this.container.innerHTML = `
      <div class="jellio-changelog-modal">
        <div style="display: flex; align-items: center; gap: 14px;">
          <div style="width: 44px; height: 44px; border-radius: 50%; background: rgba(255, 152, 0, 0.18); display: flex; align-items: center; justify-content: center; color: var(--jellio-trending); font-size: 20px; font-weight: 800;">
            ★
          </div>
          <div>
            <h2 style="font-size: 23px; font-weight: 800;">${escapeHtml(this.release.title)}</h2>
            <p style="font-size: 13px; color: var(--jellio-text-secondary);">${escapeHtml(this.release.subtitle)} - ${escapeHtml(this.release.summary || '')}</p>
          </div>
        </div>

        <div style="max-height: 400px; overflow-y: auto; padding-right: 4px;">
          <div class="jellio-changelog-highlights">
            ${highlightsHtml}
          </div>
          ${historyHtml}
        </div>

        <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 6px;">
          ${
            previousReleases.length > 0
              ? `<button class="jellio-btn" data-focusable="true" data-action="toggle-history">
                   ${this.showHistory ? t('hide_previous_versions', 'Hide Previous Versions') : t('previous_versions', 'Previous Versions')}
                 </button>`
              : '<span></span>'
          }
          <button class="jellio-btn jellio-btn-primary jellio-btn-pill" data-focusable="true" data-action="continue" style="height: 46px; padding: 0 28px;">
            ${t('changelog_continue', 'Continue')}
          </button>
        </div>
      </div>
    `;
  }

  attachEvents() {
    this.container.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-action');
      if (action === 'continue') {
        const sess = getSession();
        ChangelogPrefs.markChangelogSeen(this.release.version, sess ? sess.userId : 'global');
        this.dismiss();
      } else if (action === 'toggle-history') {
        this.showHistory = !this.showHistory;
        this.render();
        const toggleBtn = this.container.querySelector('[data-action="toggle-history"]');
        if (toggleBtn) toggleBtn.focus();
        else focusFirstIn(this.container);
      }
    });
  }

  dismiss() {
    if (this.container) {
      const sess = getSession();
      ChangelogPrefs.markChangelogSeen(this.release.version, sess ? sess.userId : 'global');
      popFocusTrap(this.container);
      this.container.remove();
      this.container = null;
      this.onDismiss();
    }
  }
}
