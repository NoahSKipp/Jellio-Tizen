/**
 * Stream Picker Overlay
 * Matches Jellio-TV's StreamPickerModal with Edition/Quality/Language filter chips,
 * async MediaSource fetching when needed, Ready/Direct badges, and bad-source indicators.
 */
import { getPlaybackInfo, normalizeSourceId } from '../../data/api.js';
import { badSourceKind } from '../../runtime/streamHealth.js';
import { detectSourceEdition, getAvailableEditions } from '../../runtime/editions.js';
import { normalizeLanguage, languageName } from '../../runtime/languages.js';
import { focusElement, focusFirstIn, pushFocusTrap, popFocusTrap } from '../../input/spatialNav.js';
import { isBackKey, isEnterKey } from '../../input/remote.js';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function isSourceReady(source, readyMap) {
  if (!source) return false;
  if (readyMap !== undefined) {
    if (!readyMap) return false;
    const rawId = String(source.Id || '');
    const normId = normalizeSourceId(rawId);
    if (readyMap instanceof Set) {
      return readyMap.has(normId) || readyMap.has(rawId);
    }
    if (readyMap instanceof Map) {
      return Boolean(readyMap.get(normId) || readyMap.get(rawId));
    }
    if (typeof readyMap === 'object') {
      return Boolean(readyMap[normId] || readyMap[rawId]);
    }
    return false;
  }

  if (source.IsInfiniteStream) return true;
  if (source.SupportsDirectStream || source.SupportsDirectPlay) {
    const url = source.DirectStreamUrl || source.Path || '';
    const isCachedName = /cached|instant|ready|\[\+\]|⚡/i.test(source.Name || '');
    return isCachedName || !!url;
  }
  return false;
}

export function sourceResolutionLabel(source) {
  const streams = (source && source.MediaStreams) || [];
  const video = streams.find((s) => s.Type === 'Video');
  if (video) {
    if (video.Height >= 2000 || video.Width >= 3800) return '4K';
    if (video.Height >= 1000 || video.Width >= 1900) return '1080p';
    if (video.Height >= 700) return '720p';
    if (video.Height) return `${video.Height}p`;
  }
  const name = source && source.Name ? source.Name : '';
  if (/2160p|4k|uhd/i.test(name)) return '4K';
  if (/1080p|fhd/i.test(name)) return '1080p';
  if (/720p/i.test(name)) return '720p';
  return 'SD';
}

export function sourceAudioLabel(source) {
  const streams = (source && source.MediaStreams) || [];
  const audio = streams.find((s) => s.Type === 'Audio');
  if (!audio) return '';
  const parts = [];
  if (audio.Codec) parts.push(audio.Codec.toUpperCase());
  if (audio.Channels) parts.push(`${audio.Channels}ch`);
  return parts.join(' ');
}

export function sourceLanguageCodes(source) {
  const streams = (source && source.MediaStreams) || [];
  const audios = streams.filter((s) => s && s.Type === 'Audio');
  const codes = new Set();
  for (const a of audios) {
    const code = normalizeLanguage(a.Language || '');
    if (code) codes.add(code);
  }
  return Array.from(codes);
}

export function sourceVideoExtras(source) {
  const streams = (source && source.MediaStreams) || [];
  const video = streams.find((s) => s && s.Type === 'Video');
  const badges = [];
  const name = (source && source.Name) || '';
  if (video) {
    const vr = String(video.VideoRangeType || video.VideoRange || '').toUpperCase();
    if (vr.includes('DOVI') || /dolby.?vision|\bdv\b/i.test(name)) badges.push('DV');
    else if (vr.includes('HDR10PLUS')) badges.push('HDR10+');
    else if (vr.includes('HDR')) badges.push('HDR');
    if (video.Codec) badges.push(String(video.Codec).toUpperCase());
  } else {
    if (/dolby.?vision|\bdv\b/i.test(name)) badges.push('DV');
    else if (/hdr10|hdr/i.test(name)) badges.push('HDR');
    if (/hevc|x265|h\.?265/i.test(name)) badges.push('HEVC');
    else if (/av1/i.test(name)) badges.push('AV1');
  }
  return badges;
}

export function sourceBitrateLabel(source) {
  const streams = (source && source.MediaStreams) || [];
  const video = streams.find((s) => s && s.Type === 'Video');
  const anyWithBitrate = streams.find((s) => s && (s.BitRate || s.Bitrate));
  const bps =
    (source && (source.Bitrate || source.BitRate)) ||
    (video && (video.BitRate || video.Bitrate)) ||
    (anyWithBitrate && (anyWithBitrate.BitRate || anyWithBitrate.Bitrate));
  if (!bps) return '';
  const mbps = bps / 1000000;
  return `${mbps.toFixed(1)} Mbps`;
}

export function sourceSizeLabel(source) {
  const bytes = source && source.Size;
  if (!bytes || bytes <= 0) return '';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${Math.round(mb)} MB`;
}

export class StreamPickerOverlay {
  constructor(options = {}) {
    this.options = options;
    this.container = null;
    this.el = null;
    this.item = options.item || null;
    this.sources = Array.isArray(options.sources) ? options.sources : [];
    this.readyInfo = options.readyInfo !== undefined ? options.readyInfo : undefined;
    this.loading = false;
    this.error = null;
    this.editionFilter = options.selectedEdition || 'All';
    this.qualityFilter = 'All';
    this.languageFilter = 'All';
    this.onSelect = options.onSelect || null;
    this.onCancel = options.onCancel || null;
    this._keyHandler = this._handleKeyDown.bind(this);
  }

  show(itemOrOptions = null, extraOptions = {}) {
    this.close();

    let item = this.item;
    let opts = Object.assign({}, this.options, extraOptions);
    if (itemOrOptions && typeof itemOrOptions === 'object') {
      if (Array.isArray(itemOrOptions.sources) && !itemOrOptions.Id) {
        opts = Object.assign({}, opts, itemOrOptions);
        item = opts.item || this.item;
      } else {
        item = itemOrOptions;
      }
    }

    this.item = item;
    this.onSelect = opts.onSelect || this.onSelect;
    this.onCancel = opts.onCancel || this.onCancel;
    this.readyInfo = opts.readyInfo !== undefined ? opts.readyInfo : this.readyInfo;
    this.sources = Array.isArray(opts.sources)
      ? opts.sources
      : (item && Array.isArray(item.MediaSources) ? item.MediaSources : this.sources);
    this.editionFilter = opts.selectedEdition || 'All';
    this.qualityFilter = 'All';
    this.languageFilter = 'All';
    this.loading = false;
    this.error = null;

    const root = document.getElementById('jellio-overlay-root') || document.body;
    const modal = document.createElement('div');
    modal.className = 'jellio-modal-backdrop';
    modal.id = 'jellio-stream-picker-backdrop';
    modal.addEventListener('click', (e) => {
      if (e.target === modal) this.cancel();
    });

    this.el = modal;
    this.container = modal;
    root.appendChild(modal);

    if (this.sources.length === 0 && item && item.Id && !opts.skipFetch) {
      this.loading = true;
      this.render();
      this._fetchSources(item.Id, opts.onLoadSources);
    } else {
      this.render();
    }

    pushFocusTrap(modal);
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('keydown', this._keyHandler, true);
    }
    focusFirstIn(modal);
    return modal;
  }

  async _fetchSources(itemId, customLoader) {
    try {
      let fetched = null;
      if (typeof customLoader === 'function') {
        fetched = await customLoader(itemId);
      } else {
        const info = await getPlaybackInfo(itemId);
        fetched = (info && info.MediaSources) || [];
      }
      if (!this.el) return;
      this.loading = false;
      this.sources = Array.isArray(fetched) ? fetched : [];
      this.render();
      focusFirstIn(this.el);
    } catch (err) {
      if (!this.el) return;
      this.loading = false;
      this.error = (err && err.message) || 'Failed to load streams';
      this.render();
      focusFirstIn(this.el);
    }
  }

  _getFilteredSources() {
    let list = this.sources.slice();

    if (this.editionFilter && this.editionFilter !== 'All') {
      list = list.filter((s) => detectSourceEdition(s) === this.editionFilter);
    }

    if (this.qualityFilter === '4K') {
      list = list.filter((s) => sourceResolutionLabel(s).includes('4K'));
    } else if (this.qualityFilter === '1080p') {
      list = list.filter((s) => sourceResolutionLabel(s).includes('1080p'));
    } else if (this.qualityFilter === '720p') {
      list = list.filter((s) => sourceResolutionLabel(s).includes('720p'));
    } else if (this.qualityFilter === 'Direct') {
      list = list.filter((s) => s.SupportsDirectPlay || s.SupportsDirectStream);
    }

    if (this.languageFilter && this.languageFilter !== 'All') {
      list = list.filter((s) => sourceLanguageCodes(s).includes(this.languageFilter));
    }

    return list;
  }

  render() {
    if (!this.el) return;

    const item = this.item || {};
    const editions = getAvailableEditions(this.sources);
    const allLangs = new Set();
    this.sources.forEach((s) => {
      sourceLanguageCodes(s).forEach((c) => allLangs.add(c));
    });
    const langList = Array.from(allLangs);
    const filtered = this._getFilteredSources();
    const itemId = item.Id || '';

    const editionChipsHtml = editions.length > 1
      ? `<div class="jellio-editions-row" style="margin-bottom:10px;">
          ${['All', ...editions].map((ed) => `
            <button type="button" class="jellio-edition-pill ${this.editionFilter === ed ? 'active' : ''}" data-focusable="true" data-filter-edition="${escapeHtml(ed)}">${escapeHtml(ed === 'All' ? 'All Editions' : ed)}</button>
          `).join('')}
        </div>`
      : '';

    const qualities = ['All', '4K', '1080p', '720p', 'Direct'];
    const qualityChipsHtml = this.sources.length > 1
      ? `<div class="jellio-editions-row" style="margin-bottom:12px;">
          ${qualities.map((q) => `
            <button type="button" class="jellio-edition-pill ${this.qualityFilter === q ? 'active' : ''}" data-focusable="true" data-filter-quality="${escapeHtml(q)}">${escapeHtml(q === 'All' ? 'All Quality' : q)}</button>
          `).join('')}
          ${langList.length > 1 ? langList.slice(0, 6).map((code) => `
            <button type="button" class="jellio-edition-pill ${this.languageFilter === code ? 'active' : ''}" data-focusable="true" data-filter-lang="${escapeHtml(code)}">${escapeHtml(languageName(code))}</button>
          `).join('') : ''}
        </div>`
      : '';

    let bodyHtml = '';
    if (this.loading) {
      bodyHtml = `<div style="padding:36px;text-align:center;color:var(--jellio-text-secondary);">Loading available streams...</div>`;
    } else if (this.error) {
      bodyHtml = `
        <div style="padding:28px;text-align:center;color:#ff8a80;">
          <p style="margin-bottom:16px;">${escapeHtml(this.error)}</p>
          <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" id="jellio-sp-retry">Retry</button>
        </div>
      `;
    } else if (filtered.length === 0) {
      bodyHtml = `
        <div style="padding:28px;text-align:center;color:var(--jellio-text-secondary);">
          ${this.sources.length === 0 ? 'No media streams found.' : 'No streams match the current filter.'}
        </div>
      `;
    } else {
      bodyHtml = `
        <div class="jellio-stream-picker-list" style="display:flex;flex-direction:column;gap:10px;max-height:54vh;overflow-y:auto;">
          ${filtered.map((src, idx) => {
            const ready = isSourceReady(src, this.readyInfo);
            const res = sourceResolutionLabel(src);
            const audio = sourceAudioLabel(src);
            const bitrate = sourceBitrateLabel(src);
            const size = sourceSizeLabel(src);
            const edition = detectSourceEdition(src);
            const extras = sourceVideoExtras(src);
            const langs = sourceLanguageCodes(src).slice(0, 3).map((c) => languageName(c)).join('/');
            const badKind = itemId ? badSourceKind(itemId, src) : null;
            const label = src.Name || `Stream ${idx + 1}`;
            const rawIdx = this.sources.indexOf(src);

            return `
              <button
                type="button"
                class="jellio-btn jellio-btn-secondary jellio-stream-row"
                data-focusable="true"
                data-source-idx="${rawIdx >= 0 ? rawIdx : idx}"
                style="display:flex;justify-content:space-between;align-items:center;text-align:left;padding:14px 18px;width:100%;border-radius:12px;${badKind ? 'opacity:0.65;' : ''}"
              >
                <div style="flex:1;min-width:0;padding-right:16px;">
                  <div style="font-size:15px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                    ${escapeHtml(label)}
                  </div>
                  <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;align-items:center;">
                    <span class="jellio-badge">${escapeHtml(res)}</span>
                    ${extras.map((b) => `<span class="jellio-badge">${escapeHtml(b)}</span>`).join('')}
                    ${audio ? `<span class="jellio-badge">${escapeHtml(audio)}</span>` : ''}
                    ${langs ? `<span class="jellio-badge">${escapeHtml(langs)}</span>` : ''}
                    ${edition !== 'Standard' ? `<span class="jellio-badge">${escapeHtml(edition)}</span>` : ''}
                    ${bitrate ? `<span class="jellio-badge">${escapeHtml(bitrate)}</span>` : ''}
                    ${size ? `<span class="jellio-badge">${escapeHtml(size)}</span>` : ''}
                    ${badKind ? `<span class="jellio-badge" style="color:#ff8a80;border-color:rgba(255,107,107,0.4);">Unreliable</span>` : ''}
                  </div>
                </div>
                ${ready ? `<span class="jellio-stream-ready-badge" style="background:rgba(46,204,113,0.22);color:#2ecc71;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;flex-shrink:0;">Ready</span>` : ''}
              </button>
            `;
          }).join('')}
        </div>
      `;
    }

    this.el.innerHTML = `
      <div class="jellio-modal" style="max-width:860px;width:90%;">
        <div class="jellio-modal-title">${escapeHtml(item.Name || 'Select Stream')}</div>
        <div class="jellio-modal-subtitle">Choose a playback source (${filtered.length} of ${this.sources.length} streams)</div>
        ${editionChipsHtml}
        ${qualityChipsHtml}
        ${bodyHtml}
        <div style="margin-top:18px;display:flex;justify-content:flex-end;">
          <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" id="jellio-sp-cancel">Cancel</button>
        </div>
      </div>
    `;

    this.el.querySelectorAll('[data-filter-edition]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.editionFilter = btn.getAttribute('data-filter-edition') || 'All';
        this.render();
        const active = this.el && this.el.querySelector(`[data-filter-edition="${this.editionFilter}"]`);
        if (active) focusElement(active);
      });
    });

    this.el.querySelectorAll('[data-filter-quality]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.qualityFilter = btn.getAttribute('data-filter-quality') || 'All';
        this.render();
        const active = this.el && this.el.querySelector(`[data-filter-quality="${this.qualityFilter}"]`);
        if (active) focusElement(active);
      });
    });

    this.el.querySelectorAll('[data-filter-lang]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const code = btn.getAttribute('data-filter-lang');
        this.languageFilter = this.languageFilter === code ? 'All' : code;
        this.render();
        focusFirstIn(this.el);
      });
    });

    const retryBtn = this.el.querySelector('#jellio-sp-retry');
    if (retryBtn) {
      retryBtn.addEventListener('click', () => {
        if (item.Id) {
          this.loading = true;
          this.error = null;
          this.render();
          this._fetchSources(item.Id);
        }
      });
    }

    this.el.querySelectorAll('.jellio-stream-row').forEach((row) => {
      row.addEventListener('click', () => {
        const idx = parseInt(row.getAttribute('data-source-idx'), 10);
        const selected = this.sources[idx] || this.sources[0];
        this.close();
        if (this.onSelect) this.onSelect(selected);
      });
    });

    const cancelBtn = this.el.querySelector('#jellio-sp-cancel');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', () => this.cancel());
    }
  }

  _handleKeyDown(e) {
    if (!this.el) return;
    if (isBackKey(e)) {
      e.preventDefault();
      e.stopPropagation();
      this.cancel();
      return;
    }
    if (isEnterKey(e)) {
      const focused = this.el.querySelector('.jellio-focused');
      if (focused) {
        e.preventDefault();
        e.stopPropagation();
        focused.click();
      }
    }
  }

  cancel() {
    const cb = this.onCancel;
    this.close();
    if (cb) cb();
  }

  close() {
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('keydown', this._keyHandler, true);
    }
    if (this.el) {
      popFocusTrap();
      this.el.remove();
      this.el = null;
      this.container = null;
    }
  }
}
