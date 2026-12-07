/**
 * Live TV & EPG Guide Screen + External Stream Links & QR Pairing
 * Port of Jellio-TV LiveTvScreen.kt & PairingOverlay.kt:
 * - Category filter chips (All, Favorites, Channel Groups, Stream Links)
 * - On-Screen Keyboard search filtering channels and programs
 * - "+ Add Stream Link (QR)" PairingOverlay with QR SVG + pairing code + 3s status polling
 * - Stream Links management (Play, Refresh, Remove)
 * - EPG detail pane with progress bar & Favorite toggle
 * - Unified ErrorState on network/channel failure
 */
import {
  getLiveChannels, getImageUrl, toggleFavorite,
  getStreamLinks, refreshStreamLink, removeStreamLink,
  createStreamPairing, streamPairingStatus,
} from '../../data/api.js';
import { getSession, cleanServerAddress } from '../../data/session.js';
import { renderQrSvg } from '../../runtime/qrcode.js';
import { openOnScreenKeyboard } from '../components/onScreenKeyboard.js';
import { renderErrorState } from '../components/errorState.js';
import { showToast } from '../overlays/toasts.js';
import { focusFirstIn, focusElement, pushFocusTrap, popFocusTrap } from '../../input/spatialNav.js';
import { isBackKey } from '../../input/remote.js';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class LiveTvScreen {
  constructor(options = {}) {
    this.options = options;
    this.container = null;
    this.channels = [];
    this.streamLinks = [];
    this.selectedChannel = null;
    this.activeFilter = 'All'; // 'All' | 'Favorites' | 'StreamLinks' | <GroupName>
    this.searchQuery = '';
    this.loadError = null;
    this.pairingModal = null;
    this.pairingPollTimer = null;
    this.destroyed = false;
  }

  async render(container) {
    this.container = container;
    this.destroyed = false;
    this.container.innerHTML = `
      <div class="jellio-screen" data-focus-group="livetv-screen">
        <div class="jellio-screen-scroll" id="livetv-scroll-container">
          <div style="padding: 36px 48px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:18px;">
              <h1 class="jellio-title-hero" style="font-size: 32px; margin: 0;">Live TV &amp; EPG Guide</h1>
              <div style="display:flex;gap:10px;align-items:center;">
                <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" id="livetv-search-btn">Search</button>
                <button type="button" class="jellio-btn jellio-btn-primary" data-focusable="true" id="livetv-add-qr-btn">+ Add Stream Link (QR)</button>
              </div>
            </div>

            <div id="livetv-filter-chips" style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:20px;"></div>
            <div id="livetv-error-host"></div>

            <div id="livetv-layout" style="display: flex; gap: 32px; align-items: flex-start;">
              <div id="livetv-channels-list" style="width: 460px; display: flex; flex-direction: column; gap: 10px;">
                <div style="color: var(--jellio-text-secondary);">Loading channels...</div>
              </div>

              <div id="livetv-epg-details" style="flex: 1; background: var(--jellio-bg-elevated); border: 1px solid var(--jellio-border); border-radius: 20px; padding: 32px; display: flex; flex-direction: column; gap: 18px; min-height: 360px;">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
                  <h2 id="epg-channel-name" style="font-size: 24px; font-weight: 700; color: var(--jellio-text);">Select a channel</h2>
                  <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" id="livetv-fav-btn" style="display:none;padding:8px 16px;">Favorite</button>
                </div>

                <div id="epg-current-program" style="display: flex; flex-direction: column; gap: 8px;">
                  <div style="font-size: 13px; font-weight: 700; color: var(--jellio-trending); text-transform: uppercase;">Now Playing</div>
                  <div id="epg-current-title" style="font-size: 20px; font-weight: 600; color: var(--jellio-text);">-</div>
                  <div id="epg-current-time" style="font-size: 14px; color: var(--jellio-text-secondary);">-</div>
                  <div style="height:5px;background:rgba(255,255,255,0.14);border-radius:999px;overflow:hidden;max-width:480px;">
                    <div id="epg-current-progress" style="height:100%;width:0%;background:var(--jellio-accent);"></div>
                  </div>
                  <p id="epg-current-desc" style="font-size: 15px; color: var(--jellio-text-secondary); line-height: 1.5; margin-top: 6px;"></p>
                </div>

                <div id="epg-next-program" style="display: flex; flex-direction: column; gap: 6px; border-top: 1px solid var(--jellio-border); padding-top: 16px;">
                  <div style="font-size: 13px; font-weight: 700; color: var(--jellio-text-tertiary); text-transform: uppercase;">Up Next</div>
                  <div id="epg-next-title" style="font-size: 17px; font-weight: 600; color: var(--jellio-text);">-</div>
                  <div id="epg-next-time" style="font-size: 14px; color: var(--jellio-text-secondary);">-</div>
                </div>

                <div style="margin-top: auto; display:flex; gap:12px; flex-wrap:wrap;" id="epg-action-row">
                  <button type="button" class="jellio-btn jellio-btn-primary" data-focusable="true" id="livetv-tune-btn" style="padding: 14px 28px; font-size: 18px;">Watch Channel</button>
                  <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" id="livetv-link-refresh-btn" style="display:none;padding: 14px 20px;">Refresh Link</button>
                  <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" id="livetv-link-remove-btn" style="display:none;padding: 14px 20px;color:#ff8a80;">Remove Link</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    this.bindControls();
    await this.loadData();
  }

  bindControls() {
    const tuneBtn = this.container.querySelector('#livetv-tune-btn');
    if (tuneBtn) {
      tuneBtn.onclick = () => {
        if (this.selectedChannel && this.options.onChannelSelect) {
          this.options.onChannelSelect(this.selectedChannel);
        }
      };
    }

    const favBtn = this.container.querySelector('#livetv-fav-btn');
    if (favBtn) {
      favBtn.onclick = async () => {
        const ch = this.selectedChannel;
        if (!ch || ch._streamLink) return;
        const nextFav = !(ch.UserData && ch.UserData.IsFavorite);
        try {
          await toggleFavorite(ch.Id, nextFav);
          ch.UserData = Object.assign({}, ch.UserData, { IsFavorite: nextFav });
          favBtn.textContent = nextFav ? 'Favorited' : 'Favorite';
          showToast(nextFav ? 'Channel added to favorites' : 'Removed from favorites', 'success');
          if (this.activeFilter === 'Favorites') this.renderChannelsList();
        } catch (err) {
          showToast('Failed to update favorite', 'error');
        }
      };
    }

    const searchBtn = this.container.querySelector('#livetv-search-btn');
    if (searchBtn) {
      searchBtn.onclick = () => {
        openOnScreenKeyboard({
          title: 'Search Live Channels',
          initialValue: this.searchQuery,
          placeholder: 'Channel name or program...',
          onSubmit: (val) => {
            this.searchQuery = String(val || '').trim();
            searchBtn.textContent = this.searchQuery ? `Search: ${this.searchQuery}` : 'Search';
            this.renderChannelsList();
          },
        });
      };
    }

    const addQrBtn = this.container.querySelector('#livetv-add-qr-btn');
    if (addQrBtn) {
      addQrBtn.onclick = () => this.openPairingModal();
    }

    const refBtn = this.container.querySelector('#livetv-link-refresh-btn');
    if (refBtn) {
      refBtn.onclick = async () => {
        const meta = this.selectedChannel && this.selectedChannel._streamLink;
        if (!meta) return;
        try {
          await refreshStreamLink(meta.linkId);
          showToast('Stream link refreshed', 'success');
          await this.loadData();
        } catch (err) {
          showToast('Failed to refresh link', 'error');
        }
      };
    }

    const remBtn = this.container.querySelector('#livetv-link-remove-btn');
    if (remBtn) {
      remBtn.onclick = async () => {
        const meta = this.selectedChannel && this.selectedChannel._streamLink;
        if (!meta) return;
        try {
          await removeStreamLink(meta.linkId);
          showToast('Stream link removed', 'info');
          this.selectedChannel = null;
          await this.loadData();
        } catch (err) {
          showToast('Failed to remove stream link', 'error');
        }
      };
    }
  }

  async loadData() {
    this.loadError = null;
    const errHost = this.container && this.container.querySelector('#livetv-error-host');
    if (errHost) errHost.innerHTML = '';

    try {
      const [channels, links] = await Promise.all([
        getLiveChannels(250),
        getStreamLinks().catch(() => []),
      ]);
      if (this.destroyed) return;

      this.channels = Array.isArray(channels) ? channels : [];
      this.streamLinks = Array.isArray(links) ? links : [];

      const linkItems = this._streamLinkItems();
      if (typeof this.options.onChannelsLoaded === 'function') {
        this.options.onChannelsLoaded([...this.channels, ...linkItems]);
      }

      this.renderFilterChips();
      this.renderChannelsList();

      const visible = this._filteredItems();
      if (visible.length > 0 && (!this.selectedChannel || !visible.some((c) => c.Id === this.selectedChannel.Id))) {
        this.selectChannel(visible[0]);
      }
      focusFirstIn(this.container);
    } catch (err) {
      if (this.destroyed) return;
      this.loadError = (err && err.message) || 'Failed to load Live TV channels';
      if (errHost) {
        errHost.innerHTML = '';
        errHost.appendChild(renderErrorState({
          title: 'Could not load Live TV',
          detail: this.loadError,
          onRetry: () => this.loadData(),
        }));
      }
      const listEl = this.container && this.container.querySelector('#livetv-channels-list');
      if (listEl) listEl.innerHTML = '';
      focusFirstIn(this.container);
    }
  }

  _streamLinkItems() {
    const out = [];
    for (const link of this.streamLinks) {
      if (!link) continue;
      if (Array.isArray(link.Entries) && link.Entries.length > 0) {
        link.Entries.forEach((entry, idx) => {
          out.push({
            Id: `link:${link.Id}:${entry.Index != null ? entry.Index : idx}`,
            Name: entry.Name || link.Name || 'Stream Link',
            Number: 'LINK',
            _streamLink: { linkId: link.Id, entry: entry.Index != null ? entry.Index : idx, link },
            CurrentProgram: {
              Name: link.Name || link.SiteName || 'External Stream',
              Overview: link.Description || link.Url || '',
            },
          });
        });
      } else {
        out.push({
          Id: `link:${link.Id}`,
          Name: link.Name || link.SiteName || 'Stream Link',
          Number: 'LINK',
          _streamLink: { linkId: link.Id, entry: null, link },
          CurrentProgram: {
            Name: link.SiteName || 'External Stream',
            Overview: link.Description || link.Url || '',
          },
        });
      }
    }
    return out;
  }

  _extractGroups() {
    const groups = new Set();
    for (const ch of this.channels) {
      if (Array.isArray(ch.Tags)) ch.Tags.forEach((t) => { if (t) groups.add(t); });
      else if (ch.ChannelGroup) groups.add(ch.ChannelGroup);
    }
    return Array.from(groups).slice(0, 8);
  }

  renderFilterChips() {
    const host = this.container && this.container.querySelector('#livetv-filter-chips');
    if (!host) return;
    host.innerHTML = '';

    const chips = [
      { id: 'All', label: `All (${this.channels.length})` },
      { id: 'Favorites', label: 'Favorites' },
      ...this._extractGroups().map((g) => ({ id: `group:${g}`, label: g })),
      { id: 'StreamLinks', label: `Stream Links (${this.streamLinks.length})` },
    ];

    chips.forEach((c) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `jellio-edition-pill ${this.activeFilter === c.id ? 'active' : ''}`;
      btn.setAttribute('data-focusable', 'true');
      btn.textContent = c.label;
      btn.addEventListener('click', () => {
        this.activeFilter = c.id;
        this.renderFilterChips();
        this.renderChannelsList();
        const active = host.querySelector('.jellio-edition-pill.active');
        if (active) focusElement(active);
      });
      host.appendChild(btn);
    });
  }

  _filteredItems() {
    let list;
    if (this.activeFilter === 'StreamLinks') {
      list = this._streamLinkItems();
    } else if (this.activeFilter === 'Favorites') {
      list = this.channels.filter((ch) => ch.UserData && ch.UserData.IsFavorite);
    } else if (this.activeFilter.startsWith('group:')) {
      const grp = this.activeFilter.slice(6);
      list = this.channels.filter((ch) => (Array.isArray(ch.Tags) && ch.Tags.includes(grp)) || ch.ChannelGroup === grp);
    } else {
      list = [...this.channels, ...this._streamLinkItems()];
    }

    if (this.searchQuery) {
      const q = this.searchQuery.toLowerCase();
      list = list.filter((ch) => {
        const name = String(ch.Name || '').toLowerCase();
        const num = String(ch.Number || '').toLowerCase();
        const prog = String((ch.CurrentProgram && ch.CurrentProgram.Name) || '').toLowerCase();
        return name.includes(q) || num.includes(q) || prog.includes(q);
      });
    }
    return list;
  }

  renderChannelsList() {
    const listEl = this.container && this.container.querySelector('#livetv-channels-list');
    if (!listEl) return;
    listEl.innerHTML = '';

    const items = this._filteredItems();
    if (items.length === 0) {
      listEl.innerHTML = '<div style="color: var(--jellio-text-secondary); padding: 16px 0;">No channels match your filter.</div>';
      return;
    }

    items.forEach((channel) => {
      const row = document.createElement('div');
      row.className = 'jellio-channel-row';
      row.style.cssText = 'background:var(--jellio-bg-elevated);border:1px solid var(--jellio-border);border-radius:14px;padding:12px 16px;display:flex;align-items:center;gap:14px;cursor:pointer;';
      row.setAttribute('data-focusable', 'true');
      row.setAttribute('tabindex', '-1');

      const isLink = !!channel._streamLink;
      const logoUrl = !isLink ? getImageUrl(channel.Id, channel.ImageTags && channel.ImageTags.Primary, 'Primary', 100) : '';
      const progName = (channel.CurrentProgram && channel.CurrentProgram.Name) || 'Live Broadcast';

      row.innerHTML = `
        ${logoUrl
          ? `<img src="${logoUrl}" style="width: 44px; height: 44px; object-fit: contain; border-radius: 6px; background: rgba(0,0,0,0.3);" alt="${escapeHtml(channel.Name)}" onerror="this.style.display='none'" />`
          : `<div style="width:44px;height:44px;border-radius:6px;background:rgba(255,255,255,0.08);display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;color:var(--jellio-accent);">${isLink ? 'WEB' : 'TV'}</div>`}
        <div style="flex: 1; overflow: hidden;">
          <div style="font-size: 16px; font-weight: 700; color: var(--jellio-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
            ${channel.Number ? `<span style="color:var(--jellio-text-tertiary);margin-right:6px;">${escapeHtml(channel.Number)}</span>` : ''}${escapeHtml(channel.Name || 'Channel')}
          </div>
          <div style="font-size: 13px; color: var(--jellio-trending); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(progName)}</div>
        </div>
      `;

      row.onclick = () => {
        this.selectChannel(channel);
        if (this.options.onChannelSelect) {
          this.options.onChannelSelect(channel);
        }
      };

      row.onfocus = () => {
        this.selectChannel(channel);
      };

      listEl.appendChild(row);
    });
  }

  selectChannel(channel) {
    this.selectedChannel = channel;
    if (!this.container || !channel) return;

    const nameEl = this.container.querySelector('#epg-channel-name');
    const favBtn = this.container.querySelector('#livetv-fav-btn');
    const curTitle = this.container.querySelector('#epg-current-title');
    const curTime = this.container.querySelector('#epg-current-time');
    const curProg = this.container.querySelector('#epg-current-progress');
    const curDesc = this.container.querySelector('#epg-current-desc');
    const nextTitle = this.container.querySelector('#epg-next-title');
    const nextTime = this.container.querySelector('#epg-next-time');
    const refBtn = this.container.querySelector('#livetv-link-refresh-btn');
    const remBtn = this.container.querySelector('#livetv-link-remove-btn');

    const isLink = !!channel._streamLink;
    if (nameEl) nameEl.textContent = channel.Name || 'Live Channel';
    if (favBtn) {
      favBtn.style.display = isLink ? 'none' : '';
      favBtn.textContent = (channel.UserData && channel.UserData.IsFavorite) ? 'Favorited' : 'Favorite';
    }
    if (refBtn) refBtn.style.display = isLink ? '' : 'none';
    if (remBtn) remBtn.style.display = isLink ? '' : 'none';

    const cur = channel.CurrentProgram;
    if (cur) {
      if (curTitle) curTitle.textContent = cur.Name || 'Live Program';
      if (curTime) curTime.textContent = this.formatTimeRange(cur.StartDate, cur.EndDate);
      if (curDesc) curDesc.textContent = cur.Overview || 'No description provided.';
      if (curProg && cur.StartDate && cur.EndDate) {
        const s = Date.parse(cur.StartDate);
        const e = Date.parse(cur.EndDate);
        const pct = e > s ? Math.max(0, Math.min(100, Math.round(((Date.now() - s) / (e - s)) * 100))) : 0;
        curProg.style.width = `${pct}%`;
      } else if (curProg) {
        curProg.style.width = '0%';
      }
    } else {
      if (curTitle) curTitle.textContent = 'Live Broadcast';
      if (curTime) curTime.textContent = 'Now';
      if (curDesc) curDesc.textContent = 'Channel stream is live.';
      if (curProg) curProg.style.width = '0%';
    }

    const nxt = channel.NextProgram;
    if (nxt) {
      if (nextTitle) nextTitle.textContent = nxt.Name || 'Upcoming Program';
      if (nextTime) nextTime.textContent = this.formatTimeRange(nxt.StartDate, nxt.EndDate);
    } else {
      if (nextTitle) nextTitle.textContent = 'Schedule unavailable';
      if (nextTime) nextTime.textContent = '';
    }
  }

  async openPairingModal() {
    this.closePairingModal();
    const root = document.getElementById('jellio-overlay-root') || document.body;
    const modal = document.createElement('div');
    modal.className = 'jellio-modal-backdrop';
    modal.innerHTML = `
      <div class="jellio-modal" style="max-width:740px;">
        <div class="jellio-modal-title">Add External Stream Link</div>
        <div class="jellio-modal-subtitle">Scan this QR code with your phone to paste any live stream or channel page URL.</div>
        <div id="pairing-body" style="display:flex;gap:32px;align-items:center;margin:20px 0;">
          <div id="pairing-qr-box" style="width:240px;height:240px;background:#fff;border-radius:16px;padding:12px;display:flex;align-items:center;justify-content:center;">
            <div class="jellio-spinner" style="border-color:#ccc;border-top-color:#111;"></div>
          </div>
          <div style="flex:1;">
            <div id="pairing-status-text" style="font-size:15px;color:var(--jellio-text-secondary);">Generating pairing code...</div>
            <div id="pairing-code-display" style="font-size:36px;font-weight:800;font-family:monospace;letter-spacing:0.18em;color:#fff;margin:14px 0;"></div>
            <div id="pairing-url-display" style="font-size:13px;color:var(--jellio-text-tertiary);word-break:break-all;"></div>
          </div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:12px;">
          <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" id="pairing-refresh-btn">New Code</button>
          <button type="button" class="jellio-btn jellio-btn-primary" data-focusable="true" id="pairing-close-btn">Done</button>
        </div>
      </div>
    `;

    const keyHandler = (e) => {
      if (isBackKey(e)) {
        e.preventDefault();
        e.stopPropagation();
        this.closePairingModal();
      }
    };
    modal._pairingKeyHandler = keyHandler;
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('keydown', keyHandler, true);
    }

    root.appendChild(modal);
    this.pairingModal = modal;
    pushFocusTrap(modal, () => this.closePairingModal());
    focusFirstIn(modal);

    modal.querySelector('#pairing-close-btn').addEventListener('click', () => this.closePairingModal());
    modal.querySelector('#pairing-refresh-btn').addEventListener('click', () => startPairFlow());

    const startPairFlow = async () => {
      if (this.pairingPollTimer) clearInterval(this.pairingPollTimer);
      try {
        const pair = await createStreamPairing();
        if (!this.pairingModal || !pair) return;
        const code = pair.Code || pair.code || '';
        const session = getSession();
        const server = cleanServerAddress((session && session.serverAddress) || '');
        const path = pair.Path || `/Jellio/add?code=${encodeURIComponent(code)}`;
        const fullUrl = path.startsWith('http') ? path : `${server}${path}`;

        const qrBox = modal.querySelector('#pairing-qr-box');
        if (qrBox) qrBox.innerHTML = renderQrSvg(fullUrl, 216);
        const codeEl = modal.querySelector('#pairing-code-display');
        if (codeEl) codeEl.textContent = code;
        const urlEl = modal.querySelector('#pairing-url-display');
        if (urlEl) urlEl.textContent = fullUrl;
        const stEl = modal.querySelector('#pairing-status-text');
        if (stEl) stEl.textContent = 'Waiting for link submission on your phone...';

        this.pairingPollTimer = setInterval(async () => {
          try {
            const st = await streamPairingStatus(code);
            if (!st || !this.pairingModal) return;
            const status = String(st.Status || st.status || '').toLowerCase();
            if (status === 'paired' || status === 'completed' || st.LinkId) {
              clearInterval(this.pairingPollTimer);
              this.pairingPollTimer = null;
              showToast(`Added ${st.LinkName || 'stream link'}`, 'success');
              this.closePairingModal();
              await this.loadData();
            } else if (status === 'expired') {
              clearInterval(this.pairingPollTimer);
              this.pairingPollTimer = null;
              if (stEl) stEl.textContent = 'Code expired. Select New Code.';
            }
          } catch (err) {}
        }, 3000);
      } catch (err) {
        const stEl = modal.querySelector('#pairing-status-text');
        if (stEl) stEl.textContent = 'Failed to create pairing code.';
      }
    };

    await startPairFlow();
  }

  closePairingModal() {
    if (this.pairingPollTimer) {
      clearInterval(this.pairingPollTimer);
      this.pairingPollTimer = null;
    }
    if (this.pairingModal) {
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function' && this.pairingModal._pairingKeyHandler) {
        window.removeEventListener('keydown', this.pairingModal._pairingKeyHandler, true);
      }
      popFocusTrap();
      this.pairingModal.remove();
      this.pairingModal = null;
    }
  }

  formatTimeRange(startStr, endStr) {
    if (!startStr) return '';
    try {
      const s = new Date(startStr);
      const startFmt = s.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      if (!endStr) return startFmt;
      const e = new Date(endStr);
      const endFmt = e.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      return `${startFmt} - ${endFmt}`;
    } catch (_) {
      return '';
    }
  }

  destroy() {
    this.destroyed = true;
    this.closePairingModal();
    this.channels = [];
    this.selectedChannel = null;
  }
}
