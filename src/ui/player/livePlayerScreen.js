/**
 * Fullscreen Live TV & Stream Link Player Screen
 * Port of Jellio-TV LivePlayerScreen.kt / LivePlayerViewModel.kt:
 * - Transparent viewport (`jellio-playback-mode`) for Samsung AVPlay hardware plane + HTML5 fallback
 * - Opens Jellyfin Live TV channels via openLiveChannel() OR user Stream Links via playStreamLink()
 * - 30-second watching heartbeat (`reportLiveWatching` / `reportStreamLinkPlay`) & health reporting
 * - Debounced Up/Down/ChUp/ChDown channel zapping with clean stream teardown before switch
 * - Auto-hiding InfoBar (LIVE badge, logo, channel name/number, current/next EPG + progress)
 * - Slide-over GuideSheet channel picker drawer
 */
import {
  getImageUrl, openLiveChannel, closeLiveStream, stopEncoding, buildStreamUrl,
  reportLiveWatching, stopLiveWatching, reportLiveChannel,
  playStreamLink, reportStreamLinkPlay, getLiveChannels, getStreamLinks,
} from '../../data/api.js';
import { getSession, cleanServerAddress } from '../../data/session.js';
import { AvplayAdapter, PlayState } from '../../player/avplayAdapter.js';
import { showToast } from '../overlays/toasts.js';
import { focusElement, focusFirstIn, pushFocusTrap, popFocusTrap } from '../../input/spatialNav.js';
import { RemoteKey } from '../../input/remote.js';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatClockRange(startStr, endStr) {
  if (!startStr) return '';
  try {
    const s = new Date(startStr);
    const fmt = (d) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return endStr ? `${fmt(s)} - ${fmt(new Date(endStr))}` : fmt(s);
  } catch (e) {
    return '';
  }
}

function computeProgProgress(prog) {
  if (!prog || !prog.StartDate || !prog.EndDate) return 0;
  const start = Date.parse(prog.StartDate);
  const end = Date.parse(prog.EndDate);
  const now = Date.now();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  return Math.max(0, Math.min(100, Math.round(((now - start) / (end - start)) * 100)));
}

export class LivePlayerScreen {
  constructor(options = {}) {
    this.options = options;
    this.onExit = options.onExit || (() => {});
    this.channels = Array.isArray(options.channels) ? options.channels : [];
    this.container = null;
    this.channelId = null;
    this.channel = options.channel || null;

    this.adapter = null;
    this.liveStreamId = null;
    this.playSessionId = null;
    this.infoVisible = true;
    this.guideOpen = false;
    this.guideDrawerEl = null;

    this.infoHideTimer = null;
    this.zapDebounceTimer = null;
    this.heartbeatTimer = null;
    this.destroyed = false;
  }

  async render(container, channelId = null, channelsList = null) {
    this.container = container;
    if (channelId) this.channelId = channelId;
    if (Array.isArray(channelsList) && channelsList.length > 0) {
      this.channels = channelsList;
    }
    this.destroyed = false;

    if (!this.channel && this.channels.length > 0 && this.channelId) {
      this.channel = this.channels.find((c) => c.Id === this.channelId) || null;
    }

    this._enablePlaybackMode(true);
    this._buildDom();

    this.adapter = new AvplayAdapter({
      avplayEl: typeof document !== 'undefined' ? document.getElementById('av-player') : null,
      html5El: typeof document !== 'undefined' ? document.getElementById('html5-player') : null,
      mountEl: this.container,
    });

    this.adapter.on('statechange', (st) => {
      if (this.destroyed) return;
      const loadingEl = this.container && this.container.querySelector('#live-loading-overlay');
      if (st === PlayState.PLAYING) {
        if (loadingEl) loadingEl.style.display = 'none';
        if (this.channelId && !this._isStreamLink()) {
          reportLiveChannel(this.channelId, true, null);
        }
      } else if (st === PlayState.BUFFERING) {
        if (loadingEl) loadingEl.style.display = 'flex';
      }
    });

    this.adapter.on('ready', () => {
      if (!this.destroyed && this.adapter) this.adapter.play();
    });

    this.adapter.on('error', (err) => {
      if (this.destroyed) return;
      const msg = (err && err.message) || 'Stream playback error';
      if (this.channelId && !this._isStreamLink()) {
        reportLiveChannel(this.channelId, false, msg);
      }
      this._setLoadingText(`Channel unavailable: ${msg}`);
      showToast('Live channel failed to play', 'error');
    });

    if (this.channels.length === 0) {
      this._ensureChannelsLoaded();
    }

    await this._openCurrentChannel();
  }

  async _ensureChannelsLoaded() {
    try {
      const [ch, links] = await Promise.all([
        getLiveChannels(200).catch(() => []),
        getStreamLinks().catch(() => []),
      ]);
      if (this.destroyed) return;
      const linkItems = (links || []).map((l) => ({
        Id: `link:${l.Id}`,
        Name: l.Name || l.SiteName || 'Stream Link',
        Number: 'WEB',
        _streamLink: { linkId: l.Id, entry: null },
        CurrentProgram: { Name: l.Description || l.SiteName || 'External Stream' },
      }));
      this.channels = [...(ch || []), ...linkItems];
      if (!this.channel && this.channelId) {
        this.channel = this.channels.find((c) => c.Id === this.channelId) || null;
        this._updateInfoBarDom();
      }
    } catch (e) {}
  }

  _isStreamLink(ch = this.channel, cid = this.channelId) {
    return !!(ch && ch._streamLink) || String(cid || '').startsWith('link:');
  }

  _buildDom() {
    if (!this.container) return;
    this.container.innerHTML = `
      <div class="jellio-screen" id="jellio-live-player-root" style="background:transparent;">
        <div id="live-loading-overlay" style="position:absolute;inset:0;background:radial-gradient(circle,rgba(0,0,0,0.55),rgba(0,0,0,0.92));display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;z-index:20;">
          <div class="jellio-spinner"></div>
          <div id="live-loading-text" style="font-size:16px;font-weight:600;color:#fff;">Tuning channel...</div>
        </div>

        <div class="jellio-live-infobar" id="jellio-live-infobar">
          <div style="display:flex;align-items:center;gap:20px;">
            <img id="live-channel-logo" src="" alt="" style="width:72px;height:72px;object-fit:contain;border-radius:12px;background:rgba(255,255,255,0.06);padding:6px;display:none;">
            <div style="flex:1;min-width:0;">
              <div style="display:flex;align-items:center;gap:10px;margin-bottom:4px;">
                <span class="jellio-live-badge">LIVE</span>
                <span id="live-channel-num" style="font-size:14px;font-weight:700;color:var(--jellio-text-secondary);"></span>
                <span id="live-channel-name" style="font-size:24px;font-weight:800;color:#fff;"></span>
              </div>
              <div id="live-prog-now" style="font-size:16px;font-weight:600;color:#e5e7eb;">Live Broadcast</div>
              <div style="display:flex;align-items:center;gap:12px;margin-top:8px;">
                <div style="flex:1;max-width:440px;height:5px;border-radius:999px;background:rgba(255,255,255,0.2);overflow:hidden;">
                  <div id="live-prog-bar" style="height:100%;width:0%;background:var(--jellio-accent);"></div>
                </div>
                <span id="live-prog-time" style="font-size:12px;color:var(--jellio-text-secondary);"></span>
              </div>
              <div id="live-prog-next" style="font-size:13px;color:var(--jellio-text-tertiary);margin-top:6px;"></div>
            </div>
            <div style="display:flex;flex-direction:column;gap:8px;align-items:flex-end;">
              <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" id="live-btn-guide" style="padding:10px 18px;">Channel Guide</button>
              <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" id="live-btn-back" style="padding:8px 16px;">Exit</button>
            </div>
          </div>
        </div>

        <div id="live-guide-host"></div>
      </div>
    `;

    const guideBtn = this.container.querySelector('#live-btn-guide');
    if (guideBtn) guideBtn.addEventListener('click', () => this.openGuide());
    const backBtn = this.container.querySelector('#live-btn-back');
    if (backBtn) backBtn.addEventListener('click', () => this.onExit());

    this._updateInfoBarDom();
    this._scheduleInfoHide();
  }

  _updateInfoBarDom() {
    if (!this.container) return;
    const ch = this.channel || { Id: this.channelId, Name: 'Live Channel' };
    const nameEl = this.container.querySelector('#live-channel-name');
    const numEl = this.container.querySelector('#live-channel-num');
    const logoEl = this.container.querySelector('#live-channel-logo');
    const nowEl = this.container.querySelector('#live-prog-now');
    const timeEl = this.container.querySelector('#live-prog-time');
    const barEl = this.container.querySelector('#live-prog-bar');
    const nextEl = this.container.querySelector('#live-prog-next');

    if (nameEl) nameEl.textContent = ch.Name || 'Live Channel';
    if (numEl) numEl.textContent = ch.Number ? `#${ch.Number}` : '';

    if (logoEl) {
      if (ch.Id && !this._isStreamLink(ch, ch.Id)) {
        const logoUrl = getImageUrl(ch.Id, ch.ImageTags && ch.ImageTags.Primary, 'Primary', 140);
        logoEl.src = logoUrl;
        logoEl.style.display = 'block';
        logoEl.onerror = () => { logoEl.style.display = 'none'; };
      } else {
        logoEl.style.display = 'none';
      }
    }

    const cur = ch.CurrentProgram;
    const nxt = ch.NextProgram;
    if (nowEl) nowEl.textContent = (cur && cur.Name) || 'Live Broadcast';
    if (timeEl) timeEl.textContent = cur ? formatClockRange(cur.StartDate, cur.EndDate) : '';
    if (barEl) barEl.style.width = `${computeProgProgress(cur)}%`;
    if (nextEl) {
      nextEl.textContent = nxt && nxt.Name
        ? `Up Next: ${nxt.Name} (${formatClockRange(nxt.StartDate, nxt.EndDate)})`
        : '';
    }
  }

  _setLoadingText(txt) {
    const el = this.container && this.container.querySelector('#live-loading-text');
    const wrap = this.container && this.container.querySelector('#live-loading-overlay');
    if (wrap) wrap.style.display = 'flex';
    if (el) el.textContent = txt;
  }

  async _closeCurrentBackendStream() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    const sid = this.liveStreamId;
    const psid = this.playSessionId;
    this.liveStreamId = null;
    this.playSessionId = null;

    if (this.adapter) {
      this.adapter.destroy();
    }
    const tasks = [];
    if (sid) tasks.push(closeLiveStream(sid));
    if (psid) tasks.push(stopEncoding(psid));
    tasks.push(stopLiveWatching());
    await Promise.all(tasks).catch(() => {});
  }

  async _openCurrentChannel() {
    if (this.destroyed || !this.channelId) return;
    this._updateInfoBarDom();
    this._showInfoBar();
    this._setLoadingText(`Tuning ${(this.channel && this.channel.Name) || 'channel'}...`);

    const cid = this.channelId;
    const isLink = this._isStreamLink();

    try {
      let url = '';
      let mime = 'application/x-mpegURL';

      if (isLink) {
        const linkMeta = (this.channel && this.channel._streamLink) || {
          linkId: String(cid).replace(/^link:/, '').split(':')[0],
          entry: null,
        };
        const res = await playStreamLink(linkMeta.linkId, linkMeta.entry);
        if (this.destroyed || this.channelId !== cid) return;
        const session = getSession();
        const server = cleanServerAddress((session && session.serverAddress) || '');
        if (res && res.ProxyPath) {
          const sep = res.ProxyPath.includes('?') ? '&' : '?';
          const token = session && session.accessToken ? `api_key=${encodeURIComponent(session.accessToken)}` : '';
          url = `${server}${res.ProxyPath}${token ? `${sep}${token}` : ''}`;
        } else if (res && res.DirectUrl) {
          url = res.DirectUrl;
        }
        mime = (res && res.Mime) || 'application/x-mpegURL';
        this._startHeartbeat(true, linkMeta);
      } else {
        const info = await openLiveChannel(cid);
        if (this.destroyed || this.channelId !== cid) return;
        const src = (info && info.MediaSources && info.MediaSources[0]) || null;
        this.playSessionId = (info && info.PlaySessionId) || null;
        this.liveStreamId = (src && src.LiveStreamId) || null;

        if (src && (src.DirectStreamUrl || src.Path)) {
          const raw = src.DirectStreamUrl || src.Path;
          if (/^https?:\/\//i.test(raw)) {
            url = raw;
          } else {
            url = buildStreamUrl(cid, src, { playSessionId: this.playSessionId, directPlay: true });
          }
        } else if (src) {
          url = buildStreamUrl(cid, src, { playSessionId: this.playSessionId, directPlay: true });
        }
        this._startHeartbeat(false);
      }

      if (!url) {
        throw new Error('No playable Live TV stream URL returned');
      }

      this.adapter.loadStream(url, 0, { mimeType: mime, isLive: true });
    } catch (err) {
      if (this.destroyed) return;
      const msg = (err && err.message) || 'Failed to tune channel';
      if (!isLink && this.channelId) reportLiveChannel(this.channelId, false, msg);
      this._setLoadingText(msg);
      showToast(msg, 'error');
    }
  }

  _startHeartbeat(isLink, linkMeta = null) {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    const send = () => {
      if (this.destroyed) return;
      if (isLink && linkMeta) {
        reportStreamLinkPlay(linkMeta.linkId, true, null);
      } else if (this.channelId) {
        reportLiveWatching(this.channelId);
      }
    };
    send();
    this.heartbeatTimer = setInterval(send, 30000);
  }

  _showInfoBar() {
    this.infoVisible = true;
    const bar = this.container && this.container.querySelector('#jellio-live-infobar');
    if (bar && bar.classList) bar.classList.remove('hidden');
    this._scheduleInfoHide();
  }

  _hideInfoBar() {
    this.infoVisible = false;
    if (this.infoHideTimer) clearTimeout(this.infoHideTimer);
    const bar = this.container && this.container.querySelector('#jellio-live-infobar');
    if (bar && bar.classList) bar.classList.add('hidden');
  }

  _scheduleInfoHide() {
    if (this.infoHideTimer) clearTimeout(this.infoHideTimer);
    this.infoHideTimer = setTimeout(() => {
      if (!this.guideOpen) this._hideInfoBar();
    }, 6000);
  }

  _zapChannel(delta) {
    if (this.channels.length <= 1) return;
    const curIdx = this.channels.findIndex((c) => c.Id === this.channelId);
    const baseIdx = curIdx === -1 ? 0 : curIdx;
    const nextIdx = (baseIdx + delta + this.channels.length) % this.channels.length;
    const nextCh = this.channels[nextIdx];
    if (!nextCh) return;

    this.channel = nextCh;
    this.channelId = nextCh.Id;
    this._updateInfoBarDom();
    this._showInfoBar();
    this._setLoadingText(`Switching to ${nextCh.Name || 'channel'}...`);

    if (this.zapDebounceTimer) clearTimeout(this.zapDebounceTimer);
    this.zapDebounceTimer = setTimeout(async () => {
      await this._closeCurrentBackendStream();
      if (!this.destroyed) {
        await this._openCurrentChannel();
      }
    }, 500);
  }

  openGuide() {
    if (this.guideOpen) return;
    this.guideOpen = true;
    const host = this.container && this.container.querySelector('#live-guide-host');
    if (!host) return;

    const scrim = document.createElement('div');
    scrim.className = 'jellio-quickhub-scrim';
    scrim.innerHTML = `
      <div class="jellio-quickhub-panel" id="jellio-live-guide-drawer" style="padding:24px;left:0;right:auto;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
          <h2 style="font-size:20px;font-weight:800;color:#fff;">Channel Guide</h2>
          <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" id="live-guide-close">Close</button>
        </div>
        <div id="live-guide-items" style="flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:8px;"></div>
      </div>
    `;
    scrim.addEventListener('click', (e) => {
      if (e.target === scrim) this.closeGuide();
    });
    host.appendChild(scrim);
    this.guideDrawerEl = scrim;

    const listEl = scrim.querySelector('#live-guide-items');
    this.channels.forEach((ch) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const active = ch.Id === this.channelId;
      btn.className = `jellio-btn ${active ? 'jellio-btn-primary' : 'jellio-btn-secondary'}`;
      btn.setAttribute('data-focusable', 'true');
      btn.style.cssText = 'text-align:left;padding:12px 14px;border-radius:10px;';
      btn.innerHTML = `
        <div style="font-size:15px;font-weight:700;color:#fff;">${ch.Number ? `#${escapeHtml(ch.Number)} ` : ''}${escapeHtml(ch.Name || 'Channel')}</div>
        <div style="font-size:12px;color:var(--jellio-text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml((ch.CurrentProgram && ch.CurrentProgram.Name) || 'Live')}</div>
      `;
      btn.addEventListener('click', async () => {
        this.closeGuide();
        if (ch.Id !== this.channelId) {
          this.channel = ch;
          this.channelId = ch.Id;
          await this._closeCurrentBackendStream();
          if (!this.destroyed) await this._openCurrentChannel();
        }
      });
      listEl.appendChild(btn);
    });

    const closeBtn = scrim.querySelector('#live-guide-close');
    if (closeBtn) closeBtn.addEventListener('click', () => this.closeGuide());

    const panel = scrim.querySelector('#jellio-live-guide-drawer');
    if (panel) pushFocusTrap(panel, () => this.closeGuide());
    focusFirstIn(scrim);
  }

  closeGuide() {
    if (!this.guideOpen) return;
    this.guideOpen = false;
    if (this.guideDrawerEl) {
      popFocusTrap();
      this.guideDrawerEl.remove();
      this.guideDrawerEl = null;
    }
  }

  handleRemoteKey(normalizedKey) {
    if (this.destroyed) return false;
    if (normalizedKey === RemoteKey.BACK) {
      if (this.guideOpen) {
        this.closeGuide();
      } else if (this.infoVisible) {
        this._hideInfoBar();
      } else {
        this.onExit();
      }
      return true;
    }

    if (this.guideOpen) return false;

    if (normalizedKey === RemoteKey.UP || normalizedKey === RemoteKey.CHANNEL_UP) {
      this._zapChannel(-1);
      return true;
    }
    if (normalizedKey === RemoteKey.DOWN || normalizedKey === RemoteKey.CHANNEL_DOWN) {
      this._zapChannel(1);
      return true;
    }
    if (normalizedKey === RemoteKey.INFO || normalizedKey === RemoteKey.ENTER) {
      if (this.infoVisible) this._hideInfoBar();
      else {
        this._showInfoBar();
        const btn = this.container && this.container.querySelector('#live-btn-guide');
        if (btn) focusElement(btn);
      }
      return true;
    }
    if (normalizedKey === RemoteKey.GUIDE || normalizedKey === RemoteKey.LEFT) {
      this.openGuide();
      return true;
    }

    return false;
  }

  destroy() {
    this.destroyed = true;
    if (this.infoHideTimer) clearTimeout(this.infoHideTimer);
    if (this.zapDebounceTimer) clearTimeout(this.zapDebounceTimer);
    this.closeGuide();
    this._closeCurrentBackendStream();
    this._enablePlaybackMode(false);
  }
}
