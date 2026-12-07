// Right-side slide-over Quick Hub drawer (1:1 with NowPlayingDrawer.kt).
// Supports 4 tabs: Now Playing (live 1s progress + account-safe handoff), Notifications (timestamps, posters, Undo, Clear All),
// Group Watch (create, join by code, join/leave active groups), and Friends (incoming accept/decline, add-friend search, profile view).
import {
  QuickHubTab,
  visibleQuickHubTabs,
  resolveQuickHubTab,
  quickHubNeighbourTab,
} from '../../runtime/quickHubLogic.js';
import { pushFocusTrap, popFocusTrap, focusFirstIn } from '../../input/spatialNav.js';
import { getSession } from '../../data/session.js';
import {
  getImageUrl,
  getUserImageUrl,
  markJellioNotificationsRead,
  deleteJellioNotification,
  clearJellioNotifications,
  toggleFavorite,
  joinGroupWatchByCode,
  TICKS_PER_MS,
  TICKS_PER_SECOND,
} from '../../data/api.js';
import { friendsRepository } from '../../data/friends.js';
import { syncPlayManager, sameId } from '../../data/syncplay.js';
import { Route } from '../router.js';
import { openOnScreenKeyboard } from '../screens/login.js';
import { showToast } from '../overlays/toasts.js';
import { t } from '../../runtime/i18n.js';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatTicksShort(ticks) {
  const totalSec = Math.max(0, Math.floor((Number(ticks) || 0) / TICKS_PER_SECOND));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatRelativeTime(isoOrTs) {
  if (!isoOrTs) return '';
  const ts = typeof isoOrTs === 'number' ? isoOrTs : Date.parse(isoOrTs);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

const TAB_ICONS = {
  [QuickHubTab.NOW_PLAYING]: `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>`,
  [QuickHubTab.NOTIFICATIONS]: `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M12 22c1.1 0 2-.9 2-2h-4c0 1.1.89 2 2 2zm6-6v-5c0-3.07-1.64-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.68C7.63 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2z"/></svg>`,
  [QuickHubTab.GROUP_WATCH]: `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z"/></svg>`,
  [QuickHubTab.FRIENDS]: `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M15 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm-9-2V7H4v3H1v2h3v3h2v-3h3v-2H6zm9 4c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/></svg>`,
};

export class QuickHubDrawer {
  constructor(options = {}) {
    this.session = options.session || null;
    this.router = options.router || null;
    this.friendsAvailable = options.friendsAvailable !== false;
    this.activeTab = QuickHubTab.NOW_PLAYING;
    this.isOpen = false;
    this.container = null;
    this.scrimEl = null;
    this.liveTimer = null;
    this.sessionsUpdatedAtMs = Date.now();

    this.onClose = options.onClose || (() => {});
    this.onHandoff = options.onHandoff || (() => {});
    this.onResumeLocal = options.onResumeLocal || (() => {});
    this.onDismissLocal = options.onDismissLocal || (() => {});
    this.onNotificationsChanged = options.onNotificationsChanged || (() => {});

    // State data
    this.sessions = [];
    this.localPaused = null;
    this.notifications = [];
    this.groups = [];
    this.friends = [];
    this.incomingRequests = [];
    this.friendSearchQuery = '';
    this.friendSearchResults = null;
  }

  setFriendsAvailable(available) {
    this.friendsAvailable = Boolean(available);
    if (!this.friendsAvailable && this.activeTab === QuickHubTab.FRIENDS) {
      this.activeTab = QuickHubTab.NOW_PLAYING;
    }
    if (this.isOpen) this.render();
  }

  updateData({ sessions, localPaused, notifications, groups, friends, incomingRequests } = {}) {
    if (sessions !== undefined) {
      this.sessions = sessions || [];
      this.sessionsUpdatedAtMs = Date.now();
    }
    if (localPaused !== undefined) this.localPaused = localPaused;
    if (notifications !== undefined) this.notifications = notifications || [];
    if (groups !== undefined) this.groups = groups || [];
    if (friends !== undefined) this.friends = friends || [];
    if (incomingRequests !== undefined) this.incomingRequests = incomingRequests || [];

    if (this.isOpen) {
      this.render();
    }
  }

  open(tab = null) {
    this.session = getSession() || this.session;
    if (tab) {
      this.activeTab = resolveQuickHubTab(tab, this.friendsAvailable);
    } else if (this.sessions.length === 0 && !this.localPaused && this.notifications.some((n) => !n.Read)) {
      this.activeTab = QuickHubTab.NOTIFICATIONS;
    }
    this.isOpen = true;
    this.friendSearchResults = null;

    if (this.activeTab === QuickHubTab.NOTIFICATIONS) {
      this.markVisibleNotificationsRead();
    }
    this.refreshGroupList();

    this.render();

    const overlayRoot = document.getElementById('jellio-overlay-root');
    if (overlayRoot && this.container) {
      if (!this.scrimEl) {
        this.scrimEl = document.createElement('div');
        this.scrimEl.className = 'jellio-quickhub-scrim';
        this.scrimEl.addEventListener('click', () => this.close());
      }
      overlayRoot.appendChild(this.scrimEl);
      overlayRoot.appendChild(this.container);
      setTimeout(() => {
        if (this.scrimEl) this.scrimEl.classList.add('open');
        if (this.container) {
          this.container.classList.add('jellio-drawer-open');
          pushFocusTrap(this.container, () => this.close());
        }
      }, 16);
    }

    this.startLiveProgressTicker();
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.stopLiveProgressTicker();

    if (this.scrimEl) {
      this.scrimEl.classList.remove('open');
    }
    if (this.container) {
      this.container.classList.remove('jellio-drawer-open');
      popFocusTrap(this.container);
      setTimeout(() => {
        if (!this.isOpen) {
          if (this.scrimEl) this.scrimEl.remove();
          if (this.container) this.container.remove();
        }
      }, 220);
    }
    this.onClose();
  }

  startLiveProgressTicker() {
    this.stopLiveProgressTicker();
    this.liveTimer = setInterval(() => {
      if (!this.isOpen || this.activeTab !== QuickHubTab.NOW_PLAYING || !this.container) return;
      const cards = this.container.querySelectorAll('[data-np-idx]');
      cards.forEach((card) => {
        const idx = Number(card.getAttribute('data-np-idx'));
        const sess = this.sessions[idx];
        if (!sess) return;
        const { posTicks, runtimeTicks, pct } = this.computeLiveProgress(sess);
        const bar = card.querySelector('.jellio-qh-np-fill');
        const timeEl = card.querySelector('.jellio-qh-np-time');
        if (bar) bar.style.width = `${pct.toFixed(1)}%`;
        if (timeEl && runtimeTicks > 0) {
          timeEl.textContent = `${formatTicksShort(posTicks)} / ${formatTicksShort(runtimeTicks)} (${Math.round(pct)}%)`;
        }
      });
    }, 1000);
  }

  stopLiveProgressTicker() {
    if (this.liveTimer) {
      clearInterval(this.liveTimer);
      this.liveTimer = null;
    }
  }

  computeLiveProgress(sess) {
    const item = sess.Item || sess.NowPlayingItem || {};
    const runtimeTicks = Number(item.RunTimeTicks || sess.RunTimeTicks || 0);
    let posTicks = Number((sess.PlayState && sess.PlayState.PositionTicks) ?? sess.PositionTicks ?? 0);
    const isPaused = Boolean((sess.PlayState && sess.PlayState.IsPaused) ?? sess.IsPaused);
    if (!isPaused) {
      posTicks += Math.max(0, Date.now() - this.sessionsUpdatedAtMs) * TICKS_PER_MS;
    }
    if (runtimeTicks > 0) posTicks = Math.min(runtimeTicks, posTicks);
    const pct = runtimeTicks > 0 ? Math.max(0, Math.min(100, (posTicks / runtimeTicks) * 100)) : 0;
    return { posTicks, runtimeTicks, pct, isPaused };
  }

  async refreshGroupList() {
    try {
      const list = await syncPlayManager.listGroups();
      this.groups = Array.isArray(list) ? list : [];
      if (this.isOpen && this.activeTab === QuickHubTab.GROUP_WATCH) {
        this.renderBodyOnly();
      }
    } catch (_) {}
  }

  markVisibleNotificationsRead() {
    const unread = this.notifications.filter((n) => !n.Read && n.Id);
    if (unread.length === 0) return;
    const ids = unread.map((n) => n.Id);
    for (const n of this.notifications) n.Read = true;
    markJellioNotificationsRead(ids).then(() => this.onNotificationsChanged(this.notifications));
  }

  renderBodyOnly() {
    if (!this.container) return;
    const body = this.container.querySelector('#quickhub-tab-body');
    if (body) body.innerHTML = this.renderTabBody();
  }

  render() {
    if (!this.container) {
      this.container = document.createElement('div');
      this.container.className = 'jellio-quickhub-drawer';
      this.container.setAttribute('data-focus-group', 'quickhub');
      this.attachEvents();
    }

    const tabs = visibleQuickHubTabs(this.friendsAvailable);
    const nowPlayingCount = this.sessions.length + (this.localPaused ? 1 : 0);
    const notifCount = this.notifications.filter((n) => !n.Read).length;
    const gwCount = syncPlayManager.group ? 1 : this.groups.length;

    let tabsHtml = '';
    for (const tab of tabs) {
      const isSelected = tab === this.activeTab;
      const selectedClass = isSelected ? ' jellio-tab-selected' : '';

      let count = 0;
      if (tab === QuickHubTab.NOW_PLAYING) count = nowPlayingCount;
      else if (tab === QuickHubTab.NOTIFICATIONS) count = notifCount;
      else if (tab === QuickHubTab.GROUP_WATCH) count = gwCount;
      else if (tab === QuickHubTab.FRIENDS) count = this.incomingRequests.length;

      let label = tab;
      if (tab === QuickHubTab.NOW_PLAYING) label = t('quick_hub_tab_now_playing', 'Now Playing');
      else if (tab === QuickHubTab.NOTIFICATIONS) label = t('quick_hub_tab_notifications', 'Alerts');
      else if (tab === QuickHubTab.GROUP_WATCH) label = t('nav_group_watch', 'Party');
      else if (tab === QuickHubTab.FRIENDS) label = t('quick_hub_tab_friends', 'Friends');

      tabsHtml += `
        <button type="button" class="jellio-quickhub-tab${selectedClass}" data-focusable="true" data-tab="${tab}">
          ${TAB_ICONS[tab] || ''}
          <span class="jellio-qh-tab-label">${escapeHtml(label)}</span>
          ${count > 0 ? `<span class="jellio-quickhub-badge">${count}</span>` : ''}
        </button>
      `;
    }

    this.container.innerHTML = `
      <div class="jellio-quickhub-header" style="padding: 22px 24px 8px; display: flex; justify-content: space-between; align-items: center;">
        <h2 style="font-size: 20px; font-weight: 800;">${escapeHtml(t('quick_hub_title', 'Quick Hub'))}</h2>
        <button type="button" class="jellio-btn" data-focusable="true" data-action="close" style="background: rgba(255,255,255,0.08); border-radius: 50%; width: 38px; height: 38px; padding: 0;">✕</button>
      </div>
      <div class="jellio-quickhub-tabs">
        ${tabsHtml}
      </div>
      <div class="jellio-quickhub-content" id="quickhub-tab-body">
        ${this.renderTabBody()}
      </div>
    `;

    return this.container;
  }

  renderTabBody() {
    switch (this.activeTab) {
      case QuickHubTab.NOW_PLAYING:
        return this.renderNowPlayingTab();
      case QuickHubTab.NOTIFICATIONS:
        return this.renderNotificationsTab();
      case QuickHubTab.GROUP_WATCH:
        return this.renderGroupWatchTab();
      case QuickHubTab.FRIENDS:
        return this.renderFriendsTab();
      default:
        return '';
    }
  }

  renderNowPlayingTab() {
    let html = '';
    const activeSession = getSession() || this.session;
    const myUserId = activeSession ? activeSession.userId : '';
    const myDeviceId = activeSession ? activeSession.deviceId : '';

    if (this.localPaused) {
      const pct = this.localPaused.runTimeTicks > 0
        ? Math.min(100, (this.localPaused.positionTicks / this.localPaused.runTimeTicks) * 100)
        : 0;
      html += `
        <div class="jellio-qh-card">
          <div style="font-size: 11px; letter-spacing: 0.08em; color: var(--jellio-trending); font-weight: 800;">PAUSED ON THIS TV</div>
          <div style="font-weight: 700; font-size: 16px;">${escapeHtml(this.localPaused.title || 'Untitled')}</div>
          ${this.localPaused.subtitle ? `<div style="font-size: 13px; color: var(--jellio-text-secondary);">${escapeHtml(this.localPaused.subtitle)}</div>` : ''}
          ${pct > 0 ? `<div style="height: 4px; background: rgba(255,255,255,0.16); border-radius: 999px; overflow: hidden;"><div style="height: 100%; width: ${pct.toFixed(1)}%; background: var(--jellio-trending);"></div></div>` : ''}
          <div style="display: flex; gap: 8px; margin-top: 4px;">
            <button type="button" class="jellio-btn jellio-btn-primary" data-focusable="true" data-action="resume-local" style="padding: 8px 16px; font-size: 13px; border-radius: 999px;">Resume</button>
            <button type="button" class="jellio-btn" data-focusable="true" data-action="dismiss-local" style="padding: 8px 16px; font-size: 13px; border-radius: 999px;">Dismiss</button>
          </div>
        </div>
      `;
    }

    if (this.sessions.length === 0 && !this.localPaused) {
      return `<div style="color: var(--jellio-text-secondary); text-align: center; margin-top: 48px; font-size: 15px;">${escapeHtml(t('now_playing_empty', 'Nothing playing right now'))}</div>`;
    }

    this.sessions.forEach((sess, idx) => {
      const item = sess.Item || sess.NowPlayingItem || {};
      const title = item.Name || 'Media';
      const epTag = item.SeriesName
        ? `${item.SeriesName}${item.ParentIndexNumber != null && item.IndexNumber != null ? ` · S${item.ParentIndexNumber}E${item.IndexNumber}` : ''}`
        : '';
      const user = sess.UserName || 'User';
      const device = sess.DeviceName || sess.Client || 'Device';
      const isMine = myUserId && sameId(sess.UserId, myUserId);
      const isThisTv = myDeviceId && sess.DeviceId === myDeviceId;
      const canHandoff = isMine && !isThisTv;
      const { posTicks, runtimeTicks, pct, isPaused } = this.computeLiveProgress(sess);
      const avatarUrl = sess.UserId ? getUserImageUrl(sess.UserId, sess.UserPrimaryImageTag || null, 80) : '';

      html += `
        <div class="jellio-qh-card" data-np-idx="${idx}" ${canHandoff ? `data-focusable="true" data-action="handoff" data-session-id="${escapeHtml(sess.Id || String(idx))}"` : (item.Id ? `data-focusable="true" data-action="open-item" data-item-id="${escapeHtml(item.Id)}"` : '')}>
          <div style="display: flex; align-items: center; gap: 10px;">
            ${avatarUrl ? `<img src="${avatarUrl}" alt="" style="width: 30px; height: 30px; border-radius: 50%; object-fit: cover;" onerror="this.style.display='none'">` : ''}
            <div style="flex: 1; min-width: 0;">
              <div style="font-weight: 700; font-size: 15px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(title)}</div>
              ${epTag ? `<div style="font-size: 12px; color: var(--jellio-text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(epTag)}</div>` : ''}
            </div>
            <span class="jellio-nowplaying-dot ${isPaused ? 'paused' : ''}"></span>
          </div>
          <div style="font-size: 12px; color: var(--jellio-text-secondary); display: flex; justify-content: space-between;">
            <span>${escapeHtml(user)} · ${escapeHtml(device)}</span>
            <span class="jellio-qh-np-time">${runtimeTicks > 0 ? `${formatTicksShort(posTicks)} / ${formatTicksShort(runtimeTicks)} (${Math.round(pct)}%)` : (isPaused ? 'Paused' : 'Live')}</span>
          </div>
          ${runtimeTicks > 0 ? `<div style="height: 4px; background: rgba(255,255,255,0.14); border-radius: 999px; overflow: hidden;"><div class="jellio-qh-np-fill" style="height: 100%; width: ${pct.toFixed(1)}%; background: var(--jellio-trending);"></div></div>` : ''}
          ${
            canHandoff
              ? `<div style="font-size: 12px; color: var(--jellio-trending); font-weight: 600;">Select to continue watching on this TV</div>`
              : item.Id
                ? `<div style="font-size: 12px; color: var(--jellio-text-tertiary);">Select to view title details</div>`
                : ''
          }
        </div>
      `;
    });

    return html;
  }

  renderNotificationsTab() {
    if (this.notifications.length === 0) {
      return `<div style="color: var(--jellio-text-secondary); text-align: center; margin-top: 48px; font-size: 15px;">${escapeHtml(t('notifications_nothing_new', 'No notifications'))}</div>`;
    }

    let html = `
      <div style="display: flex; justify-content: flex-end;">
        <button type="button" class="jellio-btn" data-focusable="true" data-action="notif-clear-all" style="padding: 6px 14px; font-size: 12px; border-radius: 999px;">
          ${escapeHtml(t('clear_all', 'Clear All'))}
        </button>
      </div>
    `;

    for (const n of this.notifications) {
      const id = n.Id || '';
      const itemId = n.ItemId || '';
      const title = n.Title || n.Name || 'Notification';
      const body = n.Body || n.Description || '';
      const relTime = formatRelativeTime(n.CreatedAt || n.Timestamp || n.Date);
      const posterUrl = itemId ? getImageUrl(itemId, null, 'Primary', 120) : '';
      const kind = String(n.Type || n.Kind || '').toLowerCase();
      const isWatchlistAdded = kind.includes('watchlist') && itemId;

      html += `
        <div class="jellio-qh-card" style="flex-direction: row; align-items: flex-start; gap: 12px;">
          ${posterUrl ? `<img src="${posterUrl}" alt="" style="width: 48px; height: 72px; border-radius: 8px; object-fit: cover; flex-shrink: 0; background: #1c1c1e;" onerror="this.style.display='none'">` : ''}
          <div style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px;">
            <div style="display: flex; justify-content: space-between; gap: 8px; align-items: baseline;">
              <div style="font-weight: 700; font-size: 14px; color: #ffffff;">${escapeHtml(title)}</div>
              ${relTime ? `<span style="font-size: 11px; color: var(--jellio-text-tertiary); flex-shrink: 0;">${escapeHtml(relTime)}</span>` : ''}
            </div>
            ${body ? `<div style="font-size: 13px; color: var(--jellio-text-secondary); line-height: 1.38;">${escapeHtml(body)}</div>` : ''}
            <div style="display: flex; gap: 8px; flex-wrap: wrap; margin-top: 2px;">
              ${itemId ? `<button type="button" class="jellio-btn jellio-btn-primary" data-focusable="true" data-action="notif-click" data-notif-id="${escapeHtml(id)}" data-item-id="${escapeHtml(itemId)}" style="padding: 5px 12px; font-size: 12px; border-radius: 999px;">View</button>` : ''}
              ${isWatchlistAdded ? `<button type="button" class="jellio-btn" data-focusable="true" data-action="notif-undo-watchlist" data-notif-id="${escapeHtml(id)}" data-item-id="${escapeHtml(itemId)}" style="padding: 5px 12px; font-size: 12px; border-radius: 999px;">Undo</button>` : ''}
              ${id ? `<button type="button" class="jellio-btn" data-focusable="true" data-action="notif-dismiss" data-notif-id="${escapeHtml(id)}" style="padding: 5px 10px; font-size: 12px; border-radius: 999px;">Dismiss</button>` : ''}
            </div>
          </div>
        </div>
      `;
    }
    return html;
  }

  renderGroupWatchTab() {
    const activeGroup = syncPlayManager.group;
    let html = '';

    if (activeGroup) {
      html += `
        <div class="jellio-qh-card" style="border-color: var(--jellio-trending); background: rgba(255, 152, 0, 0.08);">
          <div style="font-size: 11px; font-weight: 800; letter-spacing: 0.08em; color: var(--jellio-trending);">ACTIVE WATCH PARTY</div>
          <div style="font-size: 17px; font-weight: 800;">${escapeHtml(activeGroup.groupName || 'Group Watch')}</div>
          <div style="font-size: 13px; color: var(--jellio-text-secondary);">
            Participants (${(activeGroup.participants || []).length}): ${escapeHtml((activeGroup.participants || []).join(', ') || 'Just you')}
          </div>
          <button type="button" class="jellio-btn jellio-btn-danger" data-focusable="true" data-action="gw-leave" style="margin-top: 4px; border-radius: 999px; padding: 8px 18px; font-size: 13px; align-self: flex-start;">
            Leave Watch Party
          </button>
        </div>
      `;
    } else {
      html += `
        <div style="display: flex; gap: 10px;">
          <button type="button" class="jellio-btn jellio-btn-primary" data-focusable="true" data-action="gw-create" style="flex: 1; padding: 10px; border-radius: 999px; font-size: 14px;">Create Party</button>
          <button type="button" class="jellio-btn" data-focusable="true" data-action="gw-join" style="flex: 1; padding: 10px; border-radius: 999px; font-size: 14px;">Join with Code</button>
        </div>
      `;
    }

    if (this.groups.length === 0) {
      html += `<div style="color: var(--jellio-text-secondary); text-align: center; margin-top: 28px; font-size: 14px;">No other open watch parties on server</div>`;
    } else {
      html += `<div style="font-size: 12px; font-weight: 700; letter-spacing: 0.08em; color: var(--jellio-text-tertiary); margin-top: 8px;">OPEN PARTIES</div>`;
      for (const g of this.groups) {
        const isCurrent = activeGroup && sameId(activeGroup.groupId, g.GroupId);
        html += `
          <button type="button" class="jellio-qh-card" data-focusable="true" data-action="gw-select" data-group-id="${escapeHtml(g.GroupId)}" style="text-align: left; cursor: pointer; width: 100%;">
            <div style="display: flex; justify-content: space-between; width: 100%; align-items: center;">
              <span style="font-weight: 700; font-size: 15px; color: #ffffff;">${escapeHtml(g.GroupName || 'Watch Party')}</span>
              <span style="font-size: 12px; color: ${isCurrent ? 'var(--jellio-trending)' : 'var(--jellio-text-secondary)'}; font-weight: 600;">
                ${isCurrent ? 'Joined' : 'Join'}
              </span>
            </div>
            <div style="font-size: 12px; color: var(--jellio-text-secondary);">${(g.Participants || []).length} watching</div>
          </button>
        `;
      }
    }
    return html;
  }

  renderFriendsTab() {
    let html = `
      <div style="display: flex; gap: 8px;">
        <button type="button" class="jellio-btn jellio-btn-primary" data-focusable="true" data-action="friend-add" style="flex: 1; padding: 10px; border-radius: 999px; font-size: 14px;">
          + ${escapeHtml(t('add_friend', 'Find / Add Friend'))}
        </button>
      </div>
    `;

    if (Array.isArray(this.friendSearchResults)) {
      html += `<div style="font-size: 12px; font-weight: 700; color: var(--jellio-text-tertiary); letter-spacing: 0.08em;">SEARCH RESULTS (${escapeHtml(this.friendSearchQuery)})</div>`;
      if (this.friendSearchResults.length === 0) {
        html += `<div style="font-size: 13px; color: var(--jellio-text-secondary);">No matching users found.</div>`;
      } else {
        for (const u of this.friendSearchResults) {
          const uid = u.UserId || u.Id || '';
          const uname = u.UserName || u.Name || 'User';
          html += `
            <div class="jellio-qh-card" style="flex-direction: row; align-items: center; justify-content: space-between;">
              <span style="font-weight: 700; font-size: 14px;">${escapeHtml(uname)}</span>
              <button type="button" class="jellio-btn jellio-btn-primary" data-focusable="true" data-action="friend-send-req" data-user-id="${escapeHtml(uid)}" style="padding: 6px 14px; font-size: 12px; border-radius: 999px;">Send Request</button>
            </div>
          `;
        }
      }
    }

    if (this.incomingRequests.length > 0) {
      html += `<div style="font-weight: 700; font-size: 12px; letter-spacing: 0.08em; color: var(--jellio-trending); margin-top: 6px;">INCOMING REQUESTS</div>`;
      for (const req of this.incomingRequests) {
        const reqId = req.RequestId || req.Id || req.UserId || '';
        html += `
          <div class="jellio-qh-card">
            <div style="font-weight: 700; font-size: 15px;">${escapeHtml(req.UserName || 'User')}</div>
            <div style="display: flex; gap: 8px;">
              <button type="button" class="jellio-btn jellio-btn-primary" data-focusable="true" data-action="friend-accept" data-req-id="${escapeHtml(reqId)}" style="padding: 6px 14px; font-size: 13px; border-radius: 999px;">Accept</button>
              <button type="button" class="jellio-btn" data-focusable="true" data-action="friend-decline" data-req-id="${escapeHtml(reqId)}" style="padding: 6px 14px; font-size: 13px; border-radius: 999px;">Decline</button>
            </div>
          </div>
        `;
      }
    }

    html += `<div style="font-weight: 700; font-size: 12px; letter-spacing: 0.08em; margin-top: 8px; color: var(--jellio-text-tertiary);">FRIENDS (${this.friends.length})</div>`;
    if (this.friends.length === 0) {
      html += `<div style="color: var(--jellio-text-secondary); font-size: 13px;">No friends added yet.</div>`;
    } else {
      for (const f of this.friends) {
        const avatarUrl = f.UserId ? getUserImageUrl(f.UserId, f.PrimaryImageTag || null, 80) : '';
        html += `
          <button type="button" class="jellio-qh-card" data-focusable="true" data-action="friend-view" data-user-id="${escapeHtml(f.UserId)}" style="flex-direction: row; align-items: center; gap: 12px; text-align: left; cursor: pointer; width: 100%;">
            ${avatarUrl ? `<img src="${avatarUrl}" alt="" style="width: 36px; height: 36px; border-radius: 50%; object-fit: cover;" onerror="this.style.display='none'">` : ''}
            <div style="flex: 1; min-width: 0;">
              <div style="font-weight: 700; font-size: 15px; color: #ffffff;">${escapeHtml(f.UserName || 'Friend')}</div>
              <div style="font-size: 12px; color: var(--jellio-text-secondary);">${escapeHtml(f.NowPlayingTitle ? `Watching ${f.NowPlayingTitle}` : (f.Status || 'View Profile'))}</div>
            </div>
          </button>
        `;
      }
    }

    return html;
  }

  attachEvents() {
    this.container.addEventListener('click', async (e) => {
      const tabBtn = e.target.closest('[data-tab]');
      if (tabBtn) {
        const tab = tabBtn.getAttribute('data-tab');
        this.activeTab = tab;
        if (tab === QuickHubTab.NOTIFICATIONS) this.markVisibleNotificationsRead();
        if (tab === QuickHubTab.GROUP_WATCH) this.refreshGroupList();
        this.render();
        focusFirstIn(this.container.querySelector('#quickhub-tab-body')) || focusFirstIn(this.container);
        return;
      }

      const actionBtn = e.target.closest('[data-action]');
      if (!actionBtn) return;

      const action = actionBtn.getAttribute('data-action');
      if (action === 'close') {
        this.close();
      } else if (action === 'resume-local') {
        this.onResumeLocal();
        this.close();
      } else if (action === 'dismiss-local') {
        this.onDismissLocal();
        this.render();
        focusFirstIn(this.container);
      } else if (action === 'handoff') {
        const sessId = actionBtn.getAttribute('data-session-id');
        const sess = this.sessions.find((s, i) => (s.Id || String(i)) === sessId);
        const mySession = getSession() || this.session;
        // Strict account-safe handoff guard (v0.83.0): only handoff own user sessions
        if (sess && mySession && sameId(sess.UserId, mySession.userId)) {
          this.onHandoff(sess);
          this.close();
        }
      } else if (action === 'open-item') {
        const itemId = actionBtn.getAttribute('data-item-id');
        if (itemId && this.router) {
          this.close();
          this.router.push(Route.Detail(itemId));
        }
      } else if (action === 'notif-click') {
        const itemId = actionBtn.getAttribute('data-item-id');
        if (itemId && this.router) {
          this.close();
          this.router.push(Route.Detail(itemId));
        }
      } else if (action === 'notif-undo-watchlist') {
        const itemId = actionBtn.getAttribute('data-item-id');
        const notifId = actionBtn.getAttribute('data-notif-id');
        if (itemId) {
          await toggleFavorite(itemId, false).catch(() => {});
          showToast('Removed from Watchlist', 'info');
        }
        if (notifId) {
          this.notifications = this.notifications.filter((n) => n.Id !== notifId);
          deleteJellioNotification(notifId);
          this.onNotificationsChanged(this.notifications);
          this.render();
          focusFirstIn(this.container);
        }
      } else if (action === 'notif-dismiss') {
        const notifId = actionBtn.getAttribute('data-notif-id');
        this.notifications = this.notifications.filter((n) => n.Id !== notifId);
        deleteJellioNotification(notifId);
        this.onNotificationsChanged(this.notifications);
        this.render();
        focusFirstIn(this.container);
      } else if (action === 'notif-clear-all') {
        this.notifications = [];
        clearJellioNotifications();
        this.onNotificationsChanged([]);
        this.render();
        focusFirstIn(this.container);
      } else if (action === 'gw-create') {
        const sess = getSession() || this.session;
        const defaultName = sess && sess.userName ? `${sess.userName}'s Party` : 'Watch Party';
        openOnScreenKeyboard({
          title: 'Create Watch Party',
          initialValue: defaultName,
          placeholder: 'Party Name',
          onConfirm: async (name) => {
            const clean = (name || '').trim() || defaultName;
            try {
              await syncPlayManager.create(clean);
              await this.refreshGroupList();
              this.render();
              focusFirstIn(this.container);
              showToast(`Created "${clean}"`, 'info');
            } catch (_) {
              showToast('Could not create watch party', 'error');
            }
          },
        });
      } else if (action === 'gw-join') {
        openOnScreenKeyboard({
          title: 'Enter Watch Party Code',
          initialValue: '',
          placeholder: 'CODE',
          onConfirm: async (code) => {
            const clean = (code || '').trim();
            if (!clean) return;
            try {
              const res = await joinGroupWatchByCode(clean).catch(() => null);
              if (res && res.GroupId) {
                await syncPlayManager.join(res.GroupId);
              } else {
                await syncPlayManager.join(clean);
              }
              await this.refreshGroupList();
              this.render();
              focusFirstIn(this.container);
              showToast('Joined Watch Party', 'info');
            } catch (_) {
              showToast('Invalid or expired party code', 'error');
            }
          },
        });
      } else if (action === 'gw-select') {
        const groupId = actionBtn.getAttribute('data-group-id');
        if (groupId) {
          try {
            await syncPlayManager.join(groupId);
            await this.refreshGroupList();
            this.render();
            focusFirstIn(this.container);
            showToast('Joined Watch Party', 'info');
          } catch (_) {
            showToast('Unable to join watch party', 'error');
          }
        }
      } else if (action === 'gw-leave') {
        await syncPlayManager.leave();
        await this.refreshGroupList();
        this.render();
        focusFirstIn(this.container);
      } else if (action === 'friend-add') {
        openOnScreenKeyboard({
          title: 'Search Users by Name',
          initialValue: this.friendSearchQuery,
          placeholder: 'Username',
          onConfirm: async (q) => {
            this.friendSearchQuery = (q || '').trim();
            try {
              this.friendSearchResults = await friendsRepository.people(this.friendSearchQuery);
            } catch (_) {
              this.friendSearchResults = [];
            }
            this.render();
            focusFirstIn(this.container.querySelector('#quickhub-tab-body')) || focusFirstIn(this.container);
          },
        });
      } else if (action === 'friend-send-req') {
        const uid = actionBtn.getAttribute('data-user-id');
        if (uid) {
          try {
            await friendsRepository.sendRequest(uid);
            showToast('Friend request sent', 'info');
            const snap = await friendsRepository.list(true).catch(() => null);
            if (snap) {
              this.friends = snap.Friends || [];
              this.incomingRequests = snap.Incoming || [];
            }
            this.friendSearchResults = null;
            this.render();
            focusFirstIn(this.container);
          } catch (err) {
            showToast((err && err.message) || 'Could not send request', 'error');
          }
        }
      } else if (action === 'friend-accept' || action === 'friend-decline') {
        const reqId = actionBtn.getAttribute('data-req-id');
        if (reqId) {
          try {
            if (action === 'friend-accept') await friendsRepository.accept(reqId);
            else await friendsRepository.decline(reqId);
            const snap = await friendsRepository.list(true).catch(() => null);
            if (snap) {
              this.friends = snap.Friends || [];
              this.incomingRequests = snap.Incoming || [];
            } else {
              this.incomingRequests = this.incomingRequests.filter((r) => (r.RequestId || r.Id || r.UserId) !== reqId);
            }
            this.render();
            focusFirstIn(this.container);
          } catch (_) {
            showToast('Friend request action failed', 'error');
          }
        }
      } else if (action === 'friend-view') {
        const uid = actionBtn.getAttribute('data-user-id');
        if (uid && this.router) {
          this.close();
          this.router.push(Route.Profile(uid));
        }
      }
    });

    this.container.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const activeTabPill = document.activeElement ? document.activeElement.closest('[data-tab]') : null;
        if (activeTabPill) {
          const step = e.key === 'ArrowRight' ? 1 : -1;
          const visible = visibleQuickHubTabs(this.friendsAvailable);
          const nextTab = quickHubNeighbourTab(visible, this.activeTab, step);
          if (nextTab) {
            e.preventDefault();
            this.activeTab = nextTab;
            if (nextTab === QuickHubTab.NOTIFICATIONS) this.markVisibleNotificationsRead();
            if (nextTab === QuickHubTab.GROUP_WATCH) this.refreshGroupList();
            this.render();
            const targetPill = this.container.querySelector(`[data-tab="${nextTab}"]`);
            if (targetPill) targetPill.focus();
          }
        }
      }
    });
  }
}
