// TopBar 1:1 with Jellio-TV HomeClock.kt, QuickHubEntry.kt, and NewNotificationsPill.
import { DisplayPreferences, QuickHubPrefs } from '../../data/prefs.js';
import { getUserImageUrl, TICKS_PER_MS } from '../../data/api.js';
import { isImmersive } from '../router.js';
import { t } from '../../runtime/i18n.js';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class TopBar {
  constructor(options = {}) {
    this.router = options.router;
    this.onOpenNotifications = options.onOpenNotifications || (() => {});
    this.onOpenQuickHub = options.onOpenQuickHub || options.onOpenNotifications || (() => {});
    this.container = null;
    this.clockEl = null;
    this.quickHubEl = null;
    this.startupBannerEl = null;
    this.clockTimer = null;
    this.cycleTimer = null;
    this.pillTimeout = null;
    this.startupBannerShown = false;

    this.notificationCount = 0;
    this.sessions = [];
    this.cycleIndex = 0;
    this.lastPollAtMs = Date.now();
    this.nowPlayingState = {
      activeCount: 0,
      title: '',
      subtitle: '',
      isPaused: false,
      progressPct: 0,
      avatarUrl: null,
    };
  }

  render() {
    if (!this.container) {
      this.container = document.createElement('div');
      this.container.className = 'jellio-topbar-fixture';

      // 1. HomeClock sits ABOVE QuickHubEntry pill (1:1 HomeScreen.kt)
      this.clockEl = document.createElement('div');
      this.clockEl.className = 'jellio-home-clock';
      this.clockEl.id = 'jellio-home-clock';
      this.container.appendChild(this.clockEl);

      // 2. QuickHubEntry pill button (Dynamic Island NowPlayingPill / QuickHubPill)
      this.quickHubEl = document.createElement('button');
      this.quickHubEl.className = 'jellio-quickhub-pill';
      this.quickHubEl.setAttribute('data-focusable', 'true');
      this.quickHubEl.addEventListener('click', () => {
        this.onOpenQuickHub();
      });
      this.container.appendChild(this.quickHubEl);

      this.refreshPillDom();
      this.startClock();
      this.updateClock();

      if (this.router) {
        this.router.subscribe((route) => {
          const immersive = isImmersive(route);
          this.container.style.display = immersive ? 'none' : 'flex';
        });
      }
    }
    return this.container;
  }

  mount(parentEl) {
    if (!parentEl) return;
    parentEl.appendChild(this.render());
  }

  computeSessionProgress(sess) {
    if (!sess) return 0;
    const item = sess.Item || sess.NowPlayingItem || {};
    const runtime = Number(item.RunTimeTicks || sess.RunTimeTicks || 0);
    if (runtime <= 0) return 0;
    let pos = Number((sess.PlayState && sess.PlayState.PositionTicks) ?? sess.PositionTicks ?? 0);
    const isPaused = Boolean((sess.PlayState && sess.PlayState.IsPaused) ?? sess.IsPaused);
    if (!isPaused && this.lastPollAtMs > 0) {
      pos += Math.max(0, Date.now() - this.lastPollAtMs) * TICKS_PER_MS;
    }
    return Math.max(0, Math.min(100, (pos / runtime) * 100));
  }

  renderQuickHubContent() {
    const showNowPlaying = DisplayPreferences.getShowNowPlayingPill();
    const activeSessions = this.sessions.length;

    if (showNowPlaying && (activeSessions > 0 || this.nowPlayingState.activeCount > 0)) {
      if (activeSessions > 0) {
        const sess = this.sessions[this.cycleIndex % activeSessions];
        const item = sess.Item || sess.NowPlayingItem || {};
        const title = item.Name || this.nowPlayingState.title || t('now_playing', 'Now Playing');
        const user = sess.UserName || '';
        const isPaused = Boolean((sess.PlayState && sess.PlayState.IsPaused) ?? sess.IsPaused);
        const sub = isPaused
          ? `${user ? user + ' · ' : ''}${t('paused', 'Paused')}`
          : user
            ? `${user}${activeSessions > 1 ? ` (+${activeSessions - 1})` : ''}`
            : t('now_playing', 'Now Playing');
        const avatarUrl = sess.UserId ? getUserImageUrl(sess.UserId, sess.UserPrimaryImageTag || null, 64) : null;
        const pct = this.computeSessionProgress(sess);
        const dotClass = isPaused ? 'jellio-nowplaying-dot paused' : 'jellio-nowplaying-dot';

        return `
          ${avatarUrl ? `<img class="jellio-nowplaying-avatar" src="${avatarUrl}" alt="" onerror="this.style.display='none'">` : `<span class="${dotClass}"></span>`}
          <div class="jellio-nowplaying-meta">
            <span class="jellio-nowplaying-title">${escapeHtml(title)}</span>
            <span class="jellio-nowplaying-sub">${escapeHtml(sub)}</span>
          </div>
          ${this.notificationCount > 0 ? `<span class="jellio-quickhub-badge">${this.notificationCount}</span>` : `<span class="${dotClass}"></span>`}
          ${pct > 0 ? `<div class="jellio-nowplaying-pill-progress"><div class="jellio-nowplaying-pill-progress-fill" style="width: ${pct.toFixed(1)}%;"></div></div>` : ''}
        `;
      }

      const stateText = this.nowPlayingState.isPaused ? t('paused', 'Paused') : (this.nowPlayingState.title || t('now_playing', 'Now Playing'));
      const dotClass = this.nowPlayingState.isPaused ? 'jellio-nowplaying-dot paused' : 'jellio-nowplaying-dot';
      return `
        <span class="${dotClass}"></span>
        <span class="jellio-quickhub-pill-text">${escapeHtml(stateText)}</span>
        ${this.notificationCount > 0 ? `<span class="jellio-quickhub-badge">${this.notificationCount}</span>` : ''}
      `;
    }

    const hasBadge = this.notificationCount > 0;
    const badgeHtml = hasBadge ? `<span class="jellio-quickhub-badge">${this.notificationCount}</span>` : '';
    return `
      <svg class="jellio-quickhub-icon" viewBox="0 0 24 24">
        <path d="M12 22c1.1 0 2-.9 2-2h-4c0 1.1.89 2 2 2zm6-6v-5c0-3.07-1.64-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.68C7.63 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2z"/>
      </svg>
      <span class="jellio-quickhub-pill-text">${escapeHtml(t('quick_hub_title', 'Quick Hub'))}</span>
      ${badgeHtml}
    `;
  }

  refreshPillDom() {
    if (!this.quickHubEl) return;
    const showPill = QuickHubPrefs.getShowPill();
    this.quickHubEl.style.display = showPill ? 'inline-flex' : 'none';
    const isNowPlayingMode =
      DisplayPreferences.getShowNowPlayingPill() &&
      (this.sessions.length > 0 || this.nowPlayingState.activeCount > 0);
    this.quickHubEl.classList.toggle('jellio-nowplaying-pill', isNowPlayingMode);
    this.quickHubEl.innerHTML = this.renderQuickHubContent();
  }

  setSessions(sessions = []) {
    this.sessions = Array.isArray(sessions) ? sessions : [];
    this.lastPollAtMs = Date.now();
    if (this.cycleIndex >= Math.max(1, this.sessions.length)) {
      this.cycleIndex = 0;
    }

    if (this.cycleTimer) {
      clearInterval(this.cycleTimer);
      this.cycleTimer = null;
    }
    if (this.sessions.length > 1) {
      this.cycleTimer = setInterval(() => {
        this.cycleIndex = (this.cycleIndex + 1) % this.sessions.length;
        this.refreshPillDom();
      }, 4500);
    }

    const first = this.sessions[0];
    const item = first && (first.Item || first.NowPlayingItem);
    this.nowPlayingState = {
      activeCount: this.sessions.length,
      title: (item && item.Name) || '',
      isPaused: Boolean(first && ((first.PlayState && first.PlayState.IsPaused) ?? first.IsPaused)),
    };
    this.refreshPillDom();
  }

  setNowPlayingState(state = {}) {
    if (Array.isArray(state.sessions)) {
      this.setSessions(state.sessions);
      return;
    }
    this.nowPlayingState = {
      activeCount: Number(state.activeCount) || 0,
      title: state.title || '',
      isPaused: Boolean(state.isPaused),
    };
    this.refreshPillDom();
  }

  startClock() {
    this.stopClock();
    this.clockTimer = setInterval(() => {
      this.updateClock();
      if (this.sessions.length > 0 && DisplayPreferences.getShowNowPlayingPill()) {
        const fill = this.quickHubEl && this.quickHubEl.querySelector('.jellio-nowplaying-pill-progress-fill');
        if (fill) {
          const sess = this.sessions[this.cycleIndex % this.sessions.length];
          fill.style.width = `${this.computeSessionProgress(sess).toFixed(1)}%`;
        }
      }
    }, 1000);
  }

  stopClock() {
    if (this.clockTimer) {
      clearInterval(this.clockTimer);
      this.clockTimer = null;
    }
  }

  updateClock() {
    if (!this.clockEl) return;
    const showClock = DisplayPreferences.getShowClock();
    if (!showClock) {
      this.clockEl.style.display = 'none';
      return;
    }
    this.clockEl.style.display = 'inline-flex';

    const use24h = DisplayPreferences.getClockUse24h();
    const now = new Date();
    let hours = now.getHours();
    const minutes = String(now.getMinutes()).padStart(2, '0');
    let period = null;

    if (!use24h) {
      period = hours < 12 ? 'AM' : 'PM';
      hours = hours % 12 || 12;
    }
    const formattedHours = use24h ? String(hours).padStart(2, '0') : String(hours);

    if (period) {
      this.clockEl.innerHTML = `
        <span class="jellio-clock-time">${formattedHours}:${minutes}</span>
        <span class="jellio-clock-period">${period}</span>
      `;
    } else {
      this.clockEl.innerHTML = `
        <span class="jellio-clock-time">${formattedHours}:${minutes}</span>
      `;
    }
  }

  showStartupNotificationBanner(count) {
    if (this.startupBannerShown || !count || count <= 0 || typeof document === 'undefined') return;
    this.startupBannerShown = true;

    const host = document.getElementById('jellio-overscan-frame') || document.body;
    const banner = document.createElement('div');
    banner.className = 'jellio-new-notif-pill';
    banner.innerHTML = `
      <span class="jellio-quickhub-badge">${count}</span>
      <span>${count === 1 ? '1 unread notification in Quick Hub' : `${count} unread notifications in Quick Hub`}</span>
    `;
    host.appendChild(banner);
    this.startupBannerEl = banner;

    requestAnimationFrame(() => banner.classList.add('visible'));
    setTimeout(() => {
      banner.classList.remove('visible');
      setTimeout(() => banner.remove(), 280);
    }, 3200);
  }

  showNotificationPill(count, durationMs = 4000) {
    const nextCount = Number(count) || 0;
    const grew = nextCount > this.notificationCount;
    this.notificationCount = nextCount;
    this.refreshPillDom();

    if (grew && !this.startupBannerShown) {
      this.showStartupNotificationBanner(nextCount);
    }

    if (this.quickHubEl) {
      this.quickHubEl.classList.add('jellio-pill-visible');
    }

    if (this.pillTimeout) clearTimeout(this.pillTimeout);
    if (durationMs > 0) {
      this.pillTimeout = setTimeout(() => {
        this.hideNotificationPill();
      }, durationMs);
    }
  }

  hideNotificationPill() {
    if (!this.quickHubEl) return;
    this.quickHubEl.classList.remove('jellio-pill-visible');
    if (this.pillTimeout) {
      clearTimeout(this.pillTimeout);
      this.pillTimeout = null;
    }
  }

  destroy() {
    this.stopClock();
    if (this.cycleTimer) clearInterval(this.cycleTimer);
    if (this.pillTimeout) clearTimeout(this.pillTimeout);
    if (this.startupBannerEl) this.startupBannerEl.remove();
    if (this.container) this.container.remove();
  }
}
