// Account switcher modal overlay matching AccountSwitcherOverlay.kt.
import { getSavedAccounts, switchAccount, removeAccount, getSession } from '../../data/session.js';
import { getUserImageUrl } from '../../data/api.js';
import { pushFocusTrap, popFocusTrap, focusFirstIn } from '../../input/spatialNav.js';
import { Route } from '../router.js';
import { t } from '../../runtime/i18n.js';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class AccountSwitcherOverlay {
  constructor(options = {}) {
    this.router = options.router || null;
    this.onSignOut = options.onSignOut || (() => {});
    this.onSwitchAccount = options.onSwitchAccount || null;
    this.onAddAccount = options.onAddAccount || options.onSignOut || (() => {});
    this.container = null;
  }

  show() {
    this.container = document.createElement('div');
    this.container.className = 'jellio-account-switcher-overlay';
    this.container.setAttribute('data-focus-group', 'account-switcher');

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
    const session = getSession();
    const savedAccounts = getSavedAccounts();

    let accountsHtml = '';
    for (const acc of savedAccounts) {
      const isCurrent =
        session &&
        session.userId === acc.userId &&
        session.serverAddress === acc.serverAddress;
      const avatarUrl = getUserImageUrl(acc.userId, null, 180, { serverAddress: acc.serverAddress });
      const initial = escapeHtml((acc.userName || 'U').charAt(0).toUpperCase());

      accountsHtml += `
        <div style="position: relative; display: flex; flex-direction: column; align-items: center;">
          <button type="button" class="jellio-btn" data-focusable="true" data-action="switch" data-user-id="${escapeHtml(acc.userId)}" data-server="${escapeHtml(acc.serverAddress)}" style="display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 14px 16px; border-radius: 16px; background: rgba(255,255,255,0.05); border: 1.5px solid ${isCurrent ? 'var(--jellio-trending)' : 'rgba(255,255,255,0.08)'}; min-width: 120px;">
            <div style="width: 72px; height: 72px; border-radius: 50%; background: #222; overflow: hidden; display: flex; align-items: center; justify-content: center; font-size: 26px; font-weight: 700;">
              <img src="${avatarUrl}" alt="" style="width: 100%; height: 100%; object-fit: cover;" onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';">
              <span style="display: none; width: 100%; height: 100%; align-items: center; justify-content: center;">${initial}</span>
            </div>
            <div style="font-size: 14px; font-weight: 700; text-align: center; max-width: 108px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(acc.userName || 'User')}</div>
            <div style="font-size: 11px; color: ${isCurrent ? 'var(--jellio-trending)' : 'var(--jellio-text-tertiary)'}; font-weight: 600;">
              ${isCurrent ? t('active', 'Active') : t('switch', 'Switch')}
            </div>
          </button>
          ${
            !isCurrent
              ? `<button type="button" class="jellio-btn" data-focusable="true" data-action="remove-saved" data-user-id="${escapeHtml(acc.userId)}" data-server="${escapeHtml(acc.serverAddress)}" title="Forget account" style="margin-top: 6px; padding: 4px 10px; font-size: 11px; border-radius: 999px; background: rgba(255,255,255,0.06); color: var(--jellio-text-secondary);">Forget</button>`
              : ''
          }
        </div>
      `;
    }

    accountsHtml += `
      <div style="display: flex; flex-direction: column; align-items: center;">
        <button type="button" class="jellio-btn" data-focusable="true" data-action="add-account" style="display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 14px 16px; border-radius: 16px; background: rgba(255,255,255,0.05); border: 1.5px dashed rgba(255,255,255,0.2); min-width: 120px;">
          <div style="width: 72px; height: 72px; border-radius: 50%; background: rgba(255,255,255,0.08); display: flex; align-items: center; justify-content: center; font-size: 30px; font-weight: 400;">
            +
          </div>
          <div style="font-size: 14px; font-weight: 700; text-align: center;">${escapeHtml(t('add_user', 'Add User'))}</div>
          <div style="font-size: 11px; color: var(--jellio-text-tertiary);">Sign in</div>
        </button>
      </div>
    `;

    const currentAvatar = session ? getUserImageUrl(session.userId, null, 160) : '';
    const currentInitial = escapeHtml((session ? session.userName : 'U').charAt(0).toUpperCase());

    this.container.innerHTML = `
      <div class="jellio-account-switcher-card">
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 16px;">
          <div style="display: flex; align-items: center; gap: 16px;">
            <div style="width: 64px; height: 64px; border-radius: 50%; background: #222; overflow: hidden; border: 2px solid rgba(255,255,255,0.25); display: flex; align-items: center; justify-content: center; font-size: 24px; font-weight: 700; flex-shrink: 0;">
              ${currentAvatar ? `<img src="${currentAvatar}" alt="" style="width: 100%; height: 100%; object-fit: cover;" onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';">` : ''}
              <span style="display: ${currentAvatar ? 'none' : 'flex'}; width: 100%; height: 100%; align-items: center; justify-content: center;">${currentInitial}</span>
            </div>
            <div>
              <h2 style="font-size: 22px; font-weight: 800;">${escapeHtml(session ? session.userName : 'Guest')}</h2>
              <div style="font-size: 13px; color: var(--jellio-text-secondary);">${escapeHtml(session ? session.serverAddress : '')}</div>
            </div>
          </div>
          <button type="button" class="jellio-btn" data-focusable="true" data-action="close" style="width: 40px; height: 40px; border-radius: 50%; padding: 0;">✕</button>
        </div>

        <div style="display: flex; gap: 10px; flex-wrap: wrap;">
          <button type="button" class="jellio-btn jellio-btn-primary" data-focusable="true" data-action="view-profile" style="padding: 9px 18px; font-size: 14px; border-radius: 999px;">
            ${escapeHtml(t('settings_view_profile', 'View Profile'))}
          </button>
          <button type="button" class="jellio-btn" data-focusable="true" data-action="open-settings" style="padding: 9px 18px; font-size: 14px; border-radius: 999px;">
            ${escapeHtml(t('nav_settings', 'Settings'))}
          </button>
          <button type="button" class="jellio-btn jellio-btn-danger" data-focusable="true" data-action="sign-out" style="padding: 9px 18px; font-size: 14px; border-radius: 999px;">
            ${escapeHtml(t('nav_log_out', 'Sign Out'))}
          </button>
        </div>

        <div style="border-top: 1px solid rgba(255,255,255,0.1); padding-top: 14px;">
          <div style="font-size: 13px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--jellio-text-tertiary); margin-bottom: 12px; font-weight: 700;">
            ${escapeHtml(t('nav_switch_account', 'Switch Account'))}
          </div>
          <div style="display: flex; gap: 14px; flex-wrap: wrap;">
            ${accountsHtml}
          </div>
        </div>
      </div>
    `;
  }

  attachEvents() {
    this.container.addEventListener('click', (e) => {
      if (e.target === this.container) {
        this.dismiss();
        return;
      }

      const actionBtn = e.target.closest('[data-action]');
      if (!actionBtn) return;

      const action = actionBtn.getAttribute('data-action');
      if (action === 'close') {
        this.dismiss();
      } else if (action === 'view-profile') {
        this.dismiss();
        if (this.router) this.router.switchTab(Route.Profile());
      } else if (action === 'open-settings') {
        this.dismiss();
        if (this.router) this.router.switchTab(Route.Settings());
      } else if (action === 'sign-out') {
        this.dismiss();
        this.onSignOut();
      } else if (action === 'add-account') {
        this.dismiss();
        this.onAddAccount();
      } else if (action === 'remove-saved') {
        const userId = actionBtn.getAttribute('data-user-id');
        const server = actionBtn.getAttribute('data-server');
        if (userId && server) {
          removeAccount(userId, server);
          this.render();
          focusFirstIn(this.container);
        }
      } else if (action === 'switch') {
        const userId = actionBtn.getAttribute('data-user-id');
        const server = actionBtn.getAttribute('data-server');
        const current = getSession();
        if (current && current.userId === userId && current.serverAddress === server) {
          this.dismiss();
          if (this.router) this.router.switchTab(Route.Profile());
          return;
        }
        if (userId && server && switchAccount(userId, server)) {
          const nextSess = getSession();
          this.dismiss();
          if (typeof this.onSwitchAccount === 'function') {
            this.onSwitchAccount(nextSess);
          } else {
            window.location.reload();
          }
        }
      }
    });
  }

  dismiss() {
    if (this.container) {
      popFocusTrap(this.container);
      this.container.remove();
      this.container = null;
    }
  }
}
