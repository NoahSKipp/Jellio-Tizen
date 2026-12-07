/**
 * Player Side Drawers
 * Port of Jellio-TV PlayerMenus.kt:
 * - EpisodesPanel (season selector chips + episode thumbnails)
 * - StreamsPanel (Ready & Edition badges + stream switch)
 * - SubtitleDrawer (track picker + size/color/edge/position + live offset sync ms)
 * - AudioDrawer (track picker + audio delay ms + dialogue boost + passthrough)
 * - SleepDrawer (sleep timer options)
 * - ReactionDrawer (Group Watch emoji reactions)
 */
import { getImageUrl } from '../../data/api.js';
import { isSourceReady, sourceResolutionLabel, sourceAudioLabel } from '../overlays/streamPicker.js';
import { detectSourceEdition } from '../../runtime/editions.js';
import { PlayerPrefs } from '../../data/prefs.js';
import { focusFirstIn, pushFocusTrap, popFocusTrap } from '../../input/spatialNav.js';
import { isBackKey } from '../../input/remote.js';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class SimpleListDrawer {
  constructor(containerOrOptions = {}, maybeOptions = {}) {
    let container = null;
    let options = containerOrOptions || {};
    if (containerOrOptions && typeof containerOrOptions.appendChild === 'function' && !containerOrOptions.parentEl && !containerOrOptions.title) {
      container = containerOrOptions;
      options = maybeOptions || {};
    }

    this.options = options;
    this.parentEl = options.parentEl || container || null;
    this.container = null;
    this.title = options.title || '';
    this.visible = false;
    this.onClose = options.onClose || (() => {});
    this._keyHandler = this._handleKeyDown.bind(this);
  }

  get isOpen() {
    return this.visible;
  }

  set isOpen(v) {
    this.visible = !!v;
  }

  _host() {
    return this.parentEl || (typeof document !== 'undefined' ? (document.getElementById('jellio-overlay-root') || document.body) : null);
  }

  _openHtml(innerHtml) {
    this.close(false);
    this.visible = true;

    const scrim = document.createElement('div');
    scrim.className = 'jellio-quickhub-scrim';
    scrim.id = 'jellio-player-drawer-scrim';
    scrim.innerHTML = `
      <div class="jellio-quickhub-panel" id="jellio-player-drawer-panel" style="padding:28px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;">
          <h2 style="font-size:22px;font-weight:800;color:#fff;">${escapeHtml(this.title)}</h2>
          <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" id="drawer-close-btn">Close</button>
        </div>
        <div id="drawer-content-host" style="flex:1;overflow-y:auto;">${innerHtml}</div>
      </div>
    `;

    scrim.addEventListener('click', (e) => {
      if (e.target === scrim) this.close(true);
    });

    this.container = scrim;
    const host = this._host();
    if (host) host.appendChild(scrim);

    const closeBtn = scrim.querySelector('#drawer-close-btn');
    if (closeBtn) closeBtn.addEventListener('click', () => this.close(true));

    const panel = scrim.querySelector('#jellio-player-drawer-panel');
    if (panel) pushFocusTrap(panel);
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('keydown', this._keyHandler, true);
    }
    focusFirstIn(scrim);
  }

  open(innerHtml) {
    if (typeof innerHtml === 'string') {
      this._openHtml(innerHtml);
    }
  }

  _handleKeyDown(e) {
    if (!this.visible) return;
    if (isBackKey(e)) {
      e.preventDefault();
      e.stopPropagation();
      this.close(true);
    }
  }

  close(notify = false) {
    const wasVisible = this.visible;
    this.visible = false;
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('keydown', this._keyHandler, true);
    }
    if (this.container) {
      popFocusTrap();
      this.container.remove();
      this.container = null;
    }
    if (wasVisible && notify && this.onClose) this.onClose();
  }
}

export class EpisodesPanel extends SimpleListDrawer {
  constructor(containerOrOptions = {}, maybeOptions = {}) {
    const isParentDom = containerOrOptions && typeof containerOrOptions.appendChild === 'function' && !containerOrOptions.parentEl;
    const opts = isParentDom ? maybeOptions : containerOrOptions;
    super(containerOrOptions, Object.assign({ title: 'Episodes' }, opts));
    this.seasons = opts.seasons || [];
    this.episodes = opts.episodes || [];
    this.currentSeasonId = opts.currentSeasonId || null;
    this.currentEpisodeId = opts.currentEpisodeId || null;
    this.onSelectEpisode = opts.onSelectEpisode || (() => {});
    this.onSwitchSeason = opts.onSwitchSeason || null;
  }

  open(params = {}) {
    return this.show(params);
  }

  show(params = {}) {
    const episodes = params.episodes || this.episodes || [];
    const seasons = params.seasons || this.seasons || [];
    const currentSeasonId = params.currentSeasonId !== undefined ? params.currentSeasonId : this.currentSeasonId;
    const currentEpisodeId = params.currentEpisodeId !== undefined ? params.currentEpisodeId : this.currentEpisodeId;

    this.episodes = episodes;
    this.seasons = seasons;
    this.currentSeasonId = currentSeasonId;
    this.currentEpisodeId = currentEpisodeId;

    const seasonChips = seasons.length > 1 ? `
      <div style="display:flex;gap:8px;overflow-x:auto;margin-bottom:14px;">
        ${seasons.map((s) => `
          <button type="button" class="jellio-edition-pill ${s.Id === currentSeasonId ? 'active' : ''}" data-focusable="true" data-drawer-season-id="${escapeHtml(s.Id)}">
            ${escapeHtml(s.Name || `Season ${s.IndexNumber}`)}
          </button>
        `).join('')}
      </div>
    ` : '';

    const epList = episodes.map((ep, idx) => {
      const active = ep.Id === currentEpisodeId;
      const thumbUrl = getImageUrl(ep.Id, ep.ImageTags && ep.ImageTags.Primary, 'Primary', 320);
      return `
        <button
          type="button"
          class="jellio-btn ${active ? 'jellio-btn-primary' : 'jellio-btn-secondary'}"
          data-focusable="true"
          data-episode-id="${escapeHtml(ep.Id)}"
          style="display:flex;gap:12px;align-items:center;width:100%;text-align:left;padding:10px;margin-bottom:10px;border-radius:12px;"
        >
          <div style="width:110px;height:62px;border-radius:8px;background:#111 url('${thumbUrl}') center/cover no-repeat;flex-shrink:0;"></div>
          <div style="flex:1;min-width:0;">
            <div style="font-size:14px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
              ${ep.IndexNumber != null ? `E${ep.IndexNumber}: ` : ''}${escapeHtml(ep.Name || `Episode ${idx + 1}`)}
            </div>
            <div style="font-size:12px;color:var(--jellio-text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
              ${escapeHtml(ep.Overview || '')}
            </div>
          </div>
        </button>
      `;
    }).join('');

    this._openHtml(seasonChips);
    const listHost = this.container && this.container.querySelector('#drawer-content-host');

    this.container.querySelectorAll('[data-drawer-season-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sid = btn.getAttribute('data-drawer-season-id');
        if (this.onSwitchSeason && sid) this.onSwitchSeason(sid);
      });
    });

    if (listHost) {
      episodes.forEach((ep, idx) => {
        const active = ep.Id === currentEpisodeId;
        const thumbUrl = getImageUrl(ep.Id, ep.ImageTags && ep.ImageTags.Primary, 'Primary', 320);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `jellio-btn ${active ? 'jellio-btn-primary' : 'jellio-btn-secondary'}`;
        btn.setAttribute('data-focusable', 'true');
        btn.setAttribute('data-episode-id', ep.Id);
        btn.style.cssText = 'display:flex;gap:12px;align-items:center;width:100%;text-align:left;padding:10px;margin-bottom:10px;border-radius:12px;';
        btn.innerHTML = `
          <span style="width:110px;height:62px;border-radius:8px;background:#111 url('${thumbUrl}') center/cover no-repeat;flex-shrink:0;display:block;"></span>
          <span style="flex:1;min-width:0;display:block;">
            <span style="font-size:14px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block;">
              ${ep.IndexNumber != null ? `E${ep.IndexNumber}: ` : ''}${escapeHtml(ep.Name || `Episode ${idx + 1}`)}
            </span>
            <span style="font-size:12px;color:var(--jellio-text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block;">
              ${escapeHtml(ep.Overview || '')}
            </span>
          </span>
        `;
        btn.addEventListener('click', () => {
          this.close(false);
          this.onSelectEpisode(ep.Id, ep);
        });
        listHost.appendChild(btn);
      });
    }
    focusFirstIn(this.container);
  }
}

export class StreamsPanel extends SimpleListDrawer {
  constructor(containerOrOptions = {}, maybeOptions = {}) {
    const isParentDom = containerOrOptions && typeof containerOrOptions.appendChild === 'function' && !containerOrOptions.parentEl;
    const opts = isParentDom ? maybeOptions : containerOrOptions;
    super(containerOrOptions, Object.assign({ title: 'Streams' }, opts));
    this.sources = opts.sources || [];
    this.currentSourceId = opts.currentSourceId || null;
    this.onSelectSource = opts.onSelectSource || (() => {});
  }

  open(params = {}) {
    return this.show(params);
  }

  show(params = {}) {
    const sources = params.sources || this.sources || [];
    const currentSourceId = params.currentSourceId !== undefined ? params.currentSourceId : this.currentSourceId;
    this.sources = sources;
    this.currentSourceId = currentSourceId;

    this._openHtml(sources.length === 0 ? '<p style="color:var(--jellio-text-secondary);">No streams available.</p>' : '');
    const listHost = this.container && this.container.querySelector('#drawer-content-host');

    if (listHost) {
      sources.forEach((src, idx) => {
        const active = src.Id === currentSourceId;
        const ready = isSourceReady(src);
        const edition = detectSourceEdition(src);
        const res = sourceResolutionLabel(src);
        const audio = sourceAudioLabel(src);
        const id = src.Id || String(idx);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `jellio-btn ${active ? 'jellio-btn-primary' : 'jellio-btn-secondary'}`;
        btn.setAttribute('data-focusable', 'true');
        btn.setAttribute('data-source-id', id);
        btn.style.cssText = 'display:flex;flex-direction:column;align-items:flex-start;width:100%;text-align:left;padding:12px 14px;margin-bottom:10px;border-radius:12px;';
        btn.innerHTML = `
          <span style="font-size:14px;font-weight:700;color:#fff;width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block;">
            ${escapeHtml(src.Name || `Stream ${idx + 1}`)}
          </span>
          <span style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">
            ${ready ? `<span class="jellio-badge" style="color:#2ecc71;border-color:rgba(46,204,113,0.4);">Ready</span>` : ''}
            <span class="jellio-badge">${escapeHtml(res)}</span>
            ${audio ? `<span class="jellio-badge">${escapeHtml(audio)}</span>` : ''}
            ${edition !== 'Standard' ? `<span class="jellio-badge">${escapeHtml(edition)}</span>` : ''}
          </span>
        `;
        btn.addEventListener('click', () => {
          this.close(false);
          this.onSelectSource(src);
        });
        listHost.appendChild(btn);
      });
    }
    focusFirstIn(this.container);
  }
}

export class SubtitleDrawer extends SimpleListDrawer {
  constructor(containerOrOptions = {}, maybeOptions = {}) {
    const isParentDom = containerOrOptions && typeof containerOrOptions.appendChild === 'function' && !containerOrOptions.parentEl;
    const opts = isParentDom ? maybeOptions : containerOrOptions;
    super(containerOrOptions, Object.assign({ title: 'Subtitles & Sync' }, opts));
    this.onSelectTrack = opts.onSelectTrack || (() => {});
    this.onStyleChange = opts.onStyleChange || (() => {});
    this.onOffsetChange = opts.onOffsetChange || (() => {});
  }

  open(params = {}) {
    return this.show(params);
  }

  show({ itemId = null, tracks = [], activeTrackKey = 'off' } = {}) {
    const renderBody = () => {
      const curStyle = PlayerPrefs.getSubtitleStyle();
      const curOffset = PlayerPrefs.getSubtitleOffsetMs(itemId);
      const tracksHtml = [
        `<button type="button" class="jellio-btn ${activeTrackKey === 'off' ? 'jellio-btn-primary' : 'jellio-btn-secondary'}" data-focusable="true" data-sub-key="off" style="width:100%;text-align:left;margin-bottom:8px;">Off</button>`,
        ...tracks.map((tr) => `
          <button type="button" class="jellio-btn ${activeTrackKey === tr.key ? 'jellio-btn-primary' : 'jellio-btn-secondary'}" data-focusable="true" data-sub-key="${escapeHtml(tr.key)}" style="width:100%;text-align:left;margin-bottom:8px;">
            ${escapeHtml(tr.label || 'Subtitle')}
          </button>
        `),
      ].join('');

      const sizes = ['small', 'normal', 'large', 'xlarge'];
      const colors = ['white', 'yellow', 'cyan', 'green'];
      const edges = ['outline', 'shadow', 'none'];
      const positions = ['bottom', 'low', 'high'];

      return `
        <div style="margin-bottom:18px;">
          <div style="font-size:13px;font-weight:700;color:var(--jellio-text-secondary);margin-bottom:8px;">SUBTITLE TRACK</div>
          ${tracksHtml}
        </div>
        <div style="margin-bottom:16px;">
          <div style="font-size:13px;font-weight:700;color:var(--jellio-text-secondary);margin-bottom:8px;">TIMING SYNC (${curOffset >= 0 ? '+' : ''}${curOffset} ms)</div>
          <div style="display:flex;gap:8px;">
            <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" data-offset-delta="-100" style="flex:1;">-100ms</button>
            <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" data-offset-reset="true">Reset</button>
            <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" data-offset-delta="100" style="flex:1;">+100ms</button>
          </div>
        </div>
        <div style="margin-bottom:14px;">
          <div style="font-size:13px;font-weight:700;color:var(--jellio-text-secondary);margin-bottom:8px;">SIZE</div>
          <div style="display:flex;gap:8px;">
            ${sizes.map((s) => `<button type="button" class="jellio-edition-pill ${curStyle.size === s ? 'active' : ''}" data-focusable="true" data-sub-size="${s}">${s}</button>`).join('')}
          </div>
        </div>
        <div style="margin-bottom:14px;">
          <div style="font-size:13px;font-weight:700;color:var(--jellio-text-secondary);margin-bottom:8px;">COLOR</div>
          <div style="display:flex;gap:8px;">
            ${colors.map((c) => `<button type="button" class="jellio-edition-pill ${curStyle.color === c ? 'active' : ''}" data-focusable="true" data-sub-color="${c}">${c}</button>`).join('')}
          </div>
        </div>
        <div style="margin-bottom:14px;">
          <div style="font-size:13px;font-weight:700;color:var(--jellio-text-secondary);margin-bottom:8px;">EDGE</div>
          <div style="display:flex;gap:8px;">
            ${edges.map((e) => `<button type="button" class="jellio-edition-pill ${curStyle.edge === e ? 'active' : ''}" data-focusable="true" data-sub-edge="${e}">${e}</button>`).join('')}
          </div>
        </div>
        <div>
          <div style="font-size:13px;font-weight:700;color:var(--jellio-text-secondary);margin-bottom:8px;">POSITION</div>
          <div style="display:flex;gap:8px;">
            ${positions.map((p) => `<button type="button" class="jellio-edition-pill ${curStyle.position === p ? 'active' : ''}" data-focusable="true" data-sub-pos="${p}">${p}</button>`).join('')}
          </div>
        </div>
      `;
    };

    const mountAndBind = () => {
      this._openHtml(renderBody());
      this.container.querySelectorAll('[data-sub-key]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const key = btn.getAttribute('data-sub-key');
          this.onSelectTrack(key);
          this.close(true);
        });
      });
      this.container.querySelectorAll('[data-offset-delta]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const delta = parseInt(btn.getAttribute('data-offset-delta'), 10);
          const next = PlayerPrefs.getSubtitleOffsetMs(itemId) + delta;
          PlayerPrefs.setSubtitleOffsetMs(itemId, next);
          this.onOffsetChange(next);
          mountAndBind();
        });
      });
      const resetBtn = this.container.querySelector('[data-offset-reset]');
      if (resetBtn) {
        resetBtn.addEventListener('click', () => {
          PlayerPrefs.setSubtitleOffsetMs(itemId, 0);
          this.onOffsetChange(0);
          mountAndBind();
        });
      }
      this.container.querySelectorAll('[data-sub-size]').forEach((btn) => {
        btn.addEventListener('click', () => {
          PlayerPrefs.setSubtitleSize(btn.getAttribute('data-sub-size'));
          this.onStyleChange(PlayerPrefs.getSubtitleStyle());
          mountAndBind();
        });
      });
      this.container.querySelectorAll('[data-sub-color]').forEach((btn) => {
        btn.addEventListener('click', () => {
          PlayerPrefs.setSubtitleColor(btn.getAttribute('data-sub-color'));
          this.onStyleChange(PlayerPrefs.getSubtitleStyle());
          mountAndBind();
        });
      });
      this.container.querySelectorAll('[data-sub-edge]').forEach((btn) => {
        btn.addEventListener('click', () => {
          PlayerPrefs.setSubtitleEdge(btn.getAttribute('data-sub-edge'));
          this.onStyleChange(PlayerPrefs.getSubtitleStyle());
          mountAndBind();
        });
      });
      this.container.querySelectorAll('[data-sub-pos]').forEach((btn) => {
        btn.addEventListener('click', () => {
          PlayerPrefs.setSubtitlePosition(btn.getAttribute('data-sub-pos'));
          this.onStyleChange(PlayerPrefs.getSubtitleStyle());
          mountAndBind();
        });
      });
    };

    mountAndBind();
  }
}

export class AudioDrawer extends SimpleListDrawer {
  constructor(containerOrOptions = {}, maybeOptions = {}) {
    const isParentDom = containerOrOptions && typeof containerOrOptions.appendChild === 'function' && !containerOrOptions.parentEl;
    const opts = isParentDom ? maybeOptions : containerOrOptions;
    super(containerOrOptions, Object.assign({ title: 'Audio & Enhancement' }, opts));
    this.onSelectTrack = opts.onSelectTrack || (() => {});
    this.onBoostChange = opts.onBoostChange || (() => {});
    this.onDelayChange = opts.onDelayChange || (() => {});
  }

  open(params = {}) {
    return this.show(params);
  }

  show({ tracks = [], activeIndex = 0 } = {}) {
    const renderBody = () => {
      const boost = PlayerPrefs.getDialogueBoost();
      const delayMs = PlayerPrefs.getAudioDelayMs();
      const passthrough = PlayerPrefs.getAudioPassthrough();

      const tracksHtml = (tracks || []).map((tr, i) => {
        const idx = tr.index != null ? tr.index : i;
        const active = idx === activeIndex;
        return `
          <button type="button" class="jellio-btn ${active ? 'jellio-btn-primary' : 'jellio-btn-secondary'}" data-focusable="true" data-audio-idx="${idx}" style="width:100%;text-align:left;margin-bottom:8px;">
            ${escapeHtml(tr.label || `Audio Track ${i + 1}`)}
          </button>
        `;
      }).join('');

      return `
        <div style="margin-bottom:18px;">
          <div style="font-size:13px;font-weight:700;color:var(--jellio-text-secondary);margin-bottom:8px;">AUDIO TRACK</div>
          ${tracksHtml || '<div style="color:var(--jellio-text-secondary);">Default audio track</div>'}
        </div>
        <div style="margin-bottom:16px;">
          <div style="font-size:13px;font-weight:700;color:var(--jellio-text-secondary);margin-bottom:8px;">DIALOGUE BOOST</div>
          <button type="button" class="jellio-btn ${boost ? 'jellio-btn-primary' : 'jellio-btn-secondary'}" data-focusable="true" id="audio-dialogue-boost-btn" style="width:100%;">
            Dialogue Boost: ${boost ? 'On' : 'Off'}
          </button>
        </div>
        <div style="margin-bottom:16px;">
          <div style="font-size:13px;font-weight:700;color:var(--jellio-text-secondary);margin-bottom:8px;">AUDIO DELAY (${delayMs} ms)</div>
          <div style="display:flex;gap:8px;">
            <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" data-delay-delta="-50" style="flex:1;">-50ms</button>
            <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" data-delay-reset="true">0ms</button>
            <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" data-delay-delta="50" style="flex:1;">+50ms</button>
          </div>
        </div>
        <div>
          <button type="button" class="jellio-btn ${passthrough ? 'jellio-btn-primary' : 'jellio-btn-secondary'}" data-focusable="true" id="audio-passthrough-btn" style="width:100%;">
            HDMI Passthrough: ${passthrough ? 'On' : 'Off'}
          </button>
        </div>
      `;
    };

    const mountAndBind = () => {
      this._openHtml(renderBody());
      this.container.querySelectorAll('[data-audio-idx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = parseInt(btn.getAttribute('data-audio-idx'), 10);
          this.onSelectTrack(idx);
          this.close(true);
        });
      });
      const boostBtn = this.container.querySelector('#audio-dialogue-boost-btn');
      if (boostBtn) {
        boostBtn.addEventListener('click', () => {
          const next = !PlayerPrefs.getDialogueBoost();
          PlayerPrefs.setDialogueBoost(next);
          this.onBoostChange(next);
          mountAndBind();
        });
      }
      this.container.querySelectorAll('[data-delay-delta]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const next = PlayerPrefs.getAudioDelayMs() + parseInt(btn.getAttribute('data-delay-delta'), 10);
          PlayerPrefs.setAudioDelayMs(next);
          this.onDelayChange(next);
          mountAndBind();
        });
      });
      const resetDelay = this.container.querySelector('[data-delay-reset]');
      if (resetDelay) {
        resetDelay.addEventListener('click', () => {
          PlayerPrefs.setAudioDelayMs(0);
          this.onDelayChange(0);
          mountAndBind();
        });
      }
      const ptBtn = this.container.querySelector('#audio-passthrough-btn');
      if (ptBtn) {
        ptBtn.addEventListener('click', () => {
          PlayerPrefs.setAudioPassthrough(!PlayerPrefs.getAudioPassthrough());
          mountAndBind();
        });
      }
    };

    mountAndBind();
  }
}

export class SleepDrawer extends SimpleListDrawer {
  constructor(containerOrOptions = {}, maybeOptions = {}) {
    const isParentDom = containerOrOptions && typeof containerOrOptions.appendChild === 'function' && !containerOrOptions.parentEl;
    const opts = isParentDom ? maybeOptions : containerOrOptions;
    super(containerOrOptions, Object.assign({ title: 'Sleep Timer' }, opts));
    this.onSelectOption = opts.onSelectOption || (() => {});
  }

  open(mode = 'off') {
    return this.show(mode);
  }

  show(currentMode = 'off') {
    const opts = [
      { id: 'off', label: 'Off', minutes: 0 },
      { id: '15', label: '15 minutes', minutes: 15 },
      { id: '30', label: '30 minutes', minutes: 30 },
      { id: '45', label: '45 minutes', minutes: 45 },
      { id: '60', label: '60 minutes', minutes: 60 },
      { id: '90', label: '90 minutes', minutes: 90 },
      { id: 'end', label: 'End of this video', minutes: -1 },
    ];
    this._openHtml(opts.map((o) => `
      <button type="button" class="jellio-btn ${currentMode === o.id ? 'jellio-btn-primary' : 'jellio-btn-secondary'}" data-focusable="true" data-sleep-id="${o.id}" style="width:100%;text-align:left;margin-bottom:10px;">
        ${escapeHtml(o.label)}
      </button>
    `).join(''));

    this.container.querySelectorAll('[data-sleep-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-sleep-id');
        const found = opts.find((o) => o.id === id);
        this.close(true);
        if (found) this.onSelectOption(found);
      });
    });
  }
}

export class ReactionDrawer extends SimpleListDrawer {
  constructor(containerOrOptions = {}, maybeOptions = {}) {
    const isParentDom = containerOrOptions && typeof containerOrOptions.appendChild === 'function' && !containerOrOptions.parentEl;
    const opts = isParentDom ? maybeOptions : containerOrOptions;
    super(containerOrOptions, Object.assign({ title: 'Group Watch Reactions' }, opts));
    this.onSendReaction = opts.onSendReaction || (() => {});
  }

  open() {
    return this.show();
  }

  show() {
    const emojis = [
      { code: '😂', label: 'Haha' },
      { code: '😮', label: 'Whoa' },
      { code: '🔥', label: 'Fire' },
      { code: '❤️', label: 'Love' },
      { code: '👏', label: 'Clap' },
      { code: '😢', label: 'Sad' },
    ];
    this._openHtml(`
      <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:12px;">
        ${emojis.map((em) => `
          <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" data-emoji="${em.code}" style="padding:18px;font-size:22px;">
            ${em.code} <span style="font-size:14px;display:block;margin-top:4px;">${escapeHtml(em.label)}</span>
          </button>
        `).join('')}
      </div>
    `);

    this.container.querySelectorAll('[data-emoji]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const emoji = btn.getAttribute('data-emoji');
        this.close(true);
        this.onSendReaction(emoji);
      });
    });
  }
}
