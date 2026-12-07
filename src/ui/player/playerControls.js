/**
 * Player Controls HUD
 * Port of Jellio-TV PlayerControls.kt (NuvioTV-style bottom title-above-scrubber layout,
 * circular 56/68/96px transport buttons, PauseClock, PauseOverlay metadata,
 * SeekFlashBadge, and Group Watch React pill).
 */

export function formatTime(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '0:00';
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n) => (n < 10 ? `0${n}` : `${n}`);
  if (hours > 0) {
    return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${minutes}:${pad(seconds)}`;
}

export class PlayerControls {
  constructor(containerOrOptions = {}, maybeOptions = {}) {
    let container = null;
    let options = containerOrOptions || {};
    if (containerOrOptions && typeof containerOrOptions.querySelector === 'function' && !containerOrOptions.title && !containerOrOptions.onPlayPause) {
      container = containerOrOptions;
      options = maybeOptions || {};
    }

    this.container = container;
    this.el = null;
    this.onPlayPause = options.onPlayPause || (() => {});
    this.onSeekDelta = options.onSeekDelta || (() => {});
    this.onSeekTo = options.onSeekTo || (() => {});
    this.onPreviousEpisode = options.onPreviousEpisode || (() => {});
    this.onNextEpisode = options.onNextEpisode || (() => {});
    this.onOpenEpisodes = options.onOpenEpisodes || (() => {});
    this.onOpenStreams = options.onOpenStreams || (() => {});
    this.onOpenSubtitles = options.onOpenSubtitles || (() => {});
    this.onOpenAudio = options.onOpenAudio || (() => {});
    this.onOpenSleep = options.onOpenSleep || (() => {});
    this.onOpenReactions = options.onOpenReactions || (() => {});
    this.onBack = options.onBack || (() => {});
    this.autoHideDelayMs = options.autoHideDelayMs != null ? options.autoHideDelayMs : 5000;

    this.visible = false;
    this.paused = false;
    this.currentTimeMs = 0;
    this.durationMs = options.durationMs || 0;
    this.bufferedMs = 0;
    this.title = options.title || '';
    this.subtitle = options.subtitle || '';
    this.seriesName = options.seriesName || '';
    this.seasonEpisode = options.seasonEpisode || '';
    this.qualityBadge = options.qualityBadge || '';
    this.overview = options.overview || '';
    this.metaLine = options.metaLine || '';
    this.isEpisode = !!options.isEpisode;
    this.hasPrev = !!(options.hasPreviousEpisode || options.hasPrev);
    this.hasNext = !!(options.hasNextEpisode || options.hasNext);
    this.groupWatchActive = !!options.groupWatchActive;
    this.sleepLabel = '';

    this.autoHideTimer = null;
    this.seekFlashTimer = null;

    if (this.container) {
      this.render();
    }
  }

  get isVisible() {
    return this.visible;
  }

  set isVisible(val) {
    this.visible = !!val;
  }

  render(targetContainer = null) {
    if (targetContainer) this.container = targetContainer;
    if (!this.el) {
      const root = document.createElement('div');
      root.className = 'jellio-player-controls-root';
      root.id = 'jellio-hud-root';
      root.style.display = 'none';
      root.innerHTML = `
        <div class="jellio-player-top-bar">
          <button type="button" class="jellio-transport-btn-sm" data-focusable="true" id="hud-btn-back" title="Back">&#8592;</button>
          <div style="display:flex;align-items:center;gap:10px;">
            <span class="jellio-pause-clock" id="hud-pause-clock" style="display:none;"></span>
            <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" id="hud-btn-react" style="display:none;border-radius:999px;padding:8px 16px;">&#128515; React</button>
            <button type="button" class="jellio-transport-btn-sm" data-focusable="true" id="hud-btn-sleep" title="Sleep Timer">&#9201;</button>
            <button type="button" class="jellio-transport-btn-sm" data-focusable="true" id="hud-btn-subtitles" title="Subtitles">CC</button>
            <button type="button" class="jellio-transport-btn-sm" data-focusable="true" id="hud-btn-audio" title="Audio Track">&#128266;</button>
            <button type="button" class="jellio-transport-btn-sm" data-focusable="true" id="hud-btn-streams" title="Streams">&#9776;</button>
            <button type="button" class="jellio-transport-btn-sm" data-focusable="true" id="hud-btn-episodes" title="Episodes" style="display:none;">&#128250;</button>
          </div>
        </div>

        <div class="jellio-seek-flash-badge" id="hud-seek-flash"></div>

        <div class="jellio-player-pause-meta" id="hud-pause-meta">
          <div id="hud-pause-title" style="font-size:28px;font-weight:800;color:#fff;margin-bottom:6px;"></div>
          <div id="hud-pause-sub" style="font-size:15px;color:var(--jellio-accent);font-weight:600;margin-bottom:8px;"></div>
          <div id="hud-pause-overview" style="font-size:14px;color:rgba(255,255,255,0.8);max-width:620px;line-height:1.45;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;"></div>
        </div>

        <div class="jellio-player-bottom-bar">
          <div class="jellio-player-bottom-meta">
            <div>
              <div id="hud-bottom-title" style="font-size:22px;font-weight:800;color:#fff;"></div>
              <div id="hud-bottom-sub" style="font-size:14px;color:var(--jellio-text-secondary);margin-top:2px;"></div>
            </div>
            <div style="display:flex;align-items:center;gap:10px;">
              <span id="hud-quality-badge" class="jellio-badge" style="display:none;"></span>
              <div id="hud-sleep-badge" style="font-size:13px;color:var(--jellio-accent);font-weight:600;"></div>
            </div>
          </div>

          <div class="jellio-scrubber-row" style="display:flex;align-items:center;gap:14px;margin:10px 0 14px 0;">
            <span id="hud-time-current" style="font-size:13px;font-variant-numeric:tabular-nums;color:#fff;min-width:64px;">0:00</span>
            <div class="jellio-progress-track" id="hud-progress-track" style="flex:1;height:6px;background:rgba(255,255,255,0.22);border-radius:999px;position:relative;cursor:pointer;">
              <div id="hud-progress-buffered" style="position:absolute;top:0;left:0;height:100%;width:0%;background:rgba(255,255,255,0.35);border-radius:999px;"></div>
              <div id="hud-progress-fill" style="position:absolute;top:0;left:0;height:100%;width:0%;background:var(--jellio-accent);border-radius:999px;"></div>
            </div>
            <span id="hud-time-duration" style="font-size:13px;font-variant-numeric:tabular-nums;color:var(--jellio-text-secondary);min-width:64px;text-align:right;">0:00</span>
          </div>

          <div class="jellio-transport-row" style="display:flex;align-items:center;justify-content:center;gap:18px;">
            <button type="button" class="jellio-transport-btn-sm" data-focusable="true" id="hud-btn-prev-ep" title="Previous Episode" style="display:none;">&#9198;</button>
            <button type="button" class="jellio-transport-btn-sm" data-focusable="true" id="hud-btn-rewind10" title="Rewind 10s">-10</button>
            <button type="button" class="jellio-transport-btn-lg" data-focusable="true" id="hud-btn-playpause" title="Play / Pause">&#10074;&#10074;</button>
            <button type="button" class="jellio-transport-btn-sm" data-focusable="true" id="hud-btn-forward30" title="Forward 30s">+30</button>
            <button type="button" class="jellio-transport-btn-sm" data-focusable="true" id="hud-btn-next-ep" title="Next Episode" style="display:none;">&#9197;</button>
          </div>
        </div>
      `;

      this.el = root;
      const bind = (selector, fn) => {
        const el = root.querySelector(selector);
        if (el) {
          el.addEventListener('click', () => {
            this.resetAutoHide();
            fn();
          });
        }
      };

      bind('#hud-btn-back', () => this.onBack());
      bind('#hud-btn-playpause', () => this.onPlayPause());
      bind('#hud-btn-rewind10', () => this.onSeekDelta(-10));
      bind('#hud-btn-forward30', () => this.onSeekDelta(30));
      bind('#hud-btn-prev-ep', () => this.onPreviousEpisode());
      bind('#hud-btn-next-ep', () => this.onNextEpisode());
      bind('#hud-btn-episodes', () => this.onOpenEpisodes());
      bind('#hud-btn-streams', () => this.onOpenStreams());
      bind('#hud-btn-subtitles', () => this.onOpenSubtitles());
      bind('#hud-btn-audio', () => this.onOpenAudio());
      bind('#hud-btn-sleep', () => this.onOpenSleep());
      bind('#hud-btn-react', () => this.onOpenReactions());

      const track = root.querySelector('#hud-progress-track');
      if (track) {
        track.addEventListener('click', (e) => {
          if (!this.durationMs || !track.getBoundingClientRect) return;
          const rect = track.getBoundingClientRect();
          if (!rect.width) return;
          const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
          this.onSeekTo(Math.round(frac * this.durationMs));
        });
      }
    }

    if (this.container && this.el && this.el.parentElement !== this.container) {
      this.container.innerHTML = '';
      this.container.appendChild(this.el);
    }

    this.update({});
    return this.el;
  }

  _updateClock() {
    if (!this.el) return;
    const el = this.el.querySelector('#hud-pause-clock');
    if (!el) return;
    if (!this.paused) {
      if (el.style) el.style.display = 'none';
      return;
    }
    if (el.style) el.style.display = 'inline-block';
    const now = new Date();
    el.textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  show(autoHide = true) {
    if (!this.el) this.render();
    this.visible = true;
    if (this.el) {
      if (this.el.style) this.el.style.display = 'flex';
      if (this.el.classList) this.el.classList.add('visible');
    }
    this._updateClock();
    if (autoHide && !this.paused) {
      this.resetAutoHide();
    } else {
      this.clearAutoHide();
    }
  }

  hide() {
    this.visible = false;
    this.clearAutoHide();
    if (this.el) {
      if (this.el.classList) this.el.classList.remove('visible');
      if (this.el.style) this.el.style.display = 'none';
    }
  }

  resetAutoHide() {
    this.clearAutoHide();
    if (!this.visible || this.paused) return;
    this.autoHideTimer = setTimeout(() => {
      this.hide();
    }, this.autoHideDelayMs);
  }

  clearAutoHide() {
    if (this.autoHideTimer) {
      clearTimeout(this.autoHideTimer);
      this.autoHideTimer = null;
    }
  }

  flashSeek(deltaSeconds) {
    if (!this.el) return;
    const badge = this.el.querySelector('#hud-seek-flash');
    if (!badge) return;
    const sign = deltaSeconds >= 0 ? '+' : '';
    badge.textContent = `${sign}${Math.round(deltaSeconds)}s`;
    if (badge.classList) badge.classList.add('visible');
    if (this.seekFlashTimer) clearTimeout(this.seekFlashTimer);
    this.seekFlashTimer = setTimeout(() => {
      if (badge.classList) badge.classList.remove('visible');
    }, 900);
  }

  updateProgress(currentTimeMs, durationMs, bufferedPercent = 0) {
    const dur = durationMs != null ? durationMs : this.durationMs;
    const bufMs = dur > 0 ? Math.round((Math.max(0, Math.min(100, Number(bufferedPercent) || 0)) / 100) * dur) : 0;
    this.update({
      currentTimeMs: currentTimeMs || 0,
      durationMs: dur,
      bufferedMs: bufMs,
    });
  }

  update(state = {}) {
    if (state.title !== undefined) this.title = state.title;
    if (state.subtitle !== undefined) this.subtitle = state.subtitle;
    if (state.overview !== undefined) this.overview = state.overview;
    if (state.metaLine !== undefined) this.metaLine = state.metaLine;
    if (state.qualityBadge !== undefined) this.qualityBadge = state.qualityBadge;
    if (state.paused !== undefined) this.paused = !!state.paused;
    if (state.currentTimeMs !== undefined) this.currentTimeMs = state.currentTimeMs;
    if (state.durationMs !== undefined) this.durationMs = state.durationMs;
    if (state.bufferedMs !== undefined) this.bufferedMs = state.bufferedMs;
    if (state.isEpisode !== undefined) this.isEpisode = !!state.isEpisode;
    if (state.hasPrev !== undefined) this.hasPrev = !!state.hasPrev;
    if (state.hasNext !== undefined) this.hasNext = !!state.hasNext;
    if (state.groupWatchActive !== undefined) this.groupWatchActive = !!state.groupWatchActive;
    if (state.sleepLabel !== undefined) this.sleepLabel = state.sleepLabel;

    if (!this.el) return;

    const setText = (sel, val) => {
      const el = this.el.querySelector(sel);
      if (el) el.textContent = val || '';
    };

    const effectiveTitle = this.seriesName ? `${this.seriesName} ${this.seasonEpisode}`.trim() || this.title : this.title;
    setText('#hud-bottom-title', effectiveTitle || this.title);
    setText('#hud-bottom-sub', this.subtitle || this.metaLine);
    setText('#hud-pause-title', effectiveTitle || this.title);
    setText('#hud-pause-sub', this.subtitle || this.metaLine);
    setText('#hud-pause-overview', this.overview);
    setText('#hud-sleep-badge', this.sleepLabel);
    setText('#hud-time-current', formatTime(this.currentTimeMs));
    setText('#hud-time-duration', formatTime(this.durationMs));

    const qb = this.el.querySelector('#hud-quality-badge');
    if (qb) {
      qb.textContent = this.qualityBadge || '';
      if (qb.style) qb.style.display = this.qualityBadge ? '' : 'none';
    }

    const playBtn = this.el.querySelector('#hud-btn-playpause');
    if (playBtn) {
      playBtn.innerHTML = this.paused ? '&#9654;' : '&#10074;&#10074;';
    }

    const pauseMeta = this.el.querySelector('#hud-pause-meta');
    if (pauseMeta && pauseMeta.classList) {
      if (this.paused) pauseMeta.classList.add('jellio-meta-visible');
      else pauseMeta.classList.remove('jellio-meta-visible');
    }

    const pct = this.durationMs > 0 ? Math.min(100, Math.max(0, (this.currentTimeMs / this.durationMs) * 100)) : 0;
    const bufPct = this.durationMs > 0 ? Math.min(100, Math.max(0, (this.bufferedMs / this.durationMs) * 100)) : 0;
    const fill = this.el.querySelector('#hud-progress-fill');
    if (fill && fill.style) fill.style.width = `${pct.toFixed(2)}%`;
    const buf = this.el.querySelector('#hud-progress-buffered');
    if (buf && buf.style) buf.style.width = `${bufPct.toFixed(2)}%`;

    const toggleEl = (sel, on) => {
      const el = this.el.querySelector(sel);
      if (el && el.style) el.style.display = on ? '' : 'none';
    };
    toggleEl('#hud-btn-episodes', this.isEpisode);
    toggleEl('#hud-btn-prev-ep', this.hasPrev);
    toggleEl('#hud-btn-next-ep', this.hasNext);
    toggleEl('#hud-btn-react', this.groupWatchActive);

    this._updateClock();
    if (this.paused && this.visible) {
      this.clearAutoHide();
    }
  }

  destroy() {
    this.clearAutoHide();
    if (this.seekFlashTimer) clearTimeout(this.seekFlashTimer);
  }
}
