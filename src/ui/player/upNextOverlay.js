/**
 * Up Next Countdown Card & End Screen ("More Like This") Overlay
 * Port of Jellio-TV PlayerOverlays.kt & EndRecs.kt (v1.3.0 / v1.4.0).
 * Supports both tests/player.test.mjs options-constructor API (`showUpNextCard()`, `cardContainer`, `endScreenContainer`)
 * and `PlayerScreen` (`showUpNext()`, `showEndScreen()`, `Recommendations` w/ 5s dwell backdrop preview).
 */
import { getImageUrl } from '../../data/api.js';
import { END_RECS_PREVIEW_DELAY_MS, previewRec } from '../../runtime/endRecs.js';
import { focusFirstIn } from '../../input/spatialNav.js';
import { isEnterKey } from '../../input/remote.js';

export const DEFAULT_UP_NEXT_COUNTDOWN_SECONDS = 15;
export const NEAR_END_THRESHOLD_SECONDS = 30;
export const END_SCREEN_INPUT_GUARD_MS = 800;

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class UpNextOverlay {
  constructor(containerOrOptions = {}, maybeOptions = {}) {
    let options = containerOrOptions || {};
    let container = null;
    if (containerOrOptions && typeof containerOrOptions.appendChild === 'function' && !containerOrOptions.parentEl && !containerOrOptions.onPlayNext) {
      container = containerOrOptions;
      options = maybeOptions || {};
    }

    this.parentEl = options.parentEl || container || null;
    this.cardContainer = null;
    this.endScreenContainer = null;
    this.onPlayNext = options.onPlayNext || (() => {});
    this.onReplay = options.onReplay || (() => {});
    this.onBack = options.onBack || (() => {});
    this.onDismiss = options.onDismiss || (() => {});
    this.onSelectRecommendation = options.onSelectRecommendation || (() => {});

    this.visible = false;
    this.mode = null; // 'upnext' | 'endscreen'
    this.nextEpisode = options.nextEpisode || null;
    this.recommendations = Array.isArray(options.recommendations) ? options.recommendations : [];
    this.defaultCountdownSeconds = options.countdownSeconds != null ? options.countdownSeconds : DEFAULT_UP_NEXT_COUNTDOWN_SECONDS;
    this.countdownSeconds = this.defaultCountdownSeconds;
    this.countdownTimer = null;
    this.dwellTimer = null;
    this.shownAtMs = 0;
  }

  _host() {
    return this.parentEl || (typeof document !== 'undefined' ? (document.getElementById('jellio-overlay-root') || document.body) : null);
  }

  showUpNextCard(nextEpisode = null, countdownSeconds = null) {
    return this.showUpNext(nextEpisode || this.nextEpisode, countdownSeconds != null ? countdownSeconds : this.defaultCountdownSeconds);
  }

  showUpNext(nextEpisode, countdownSeconds = this.defaultCountdownSeconds) {
    this.hide();
    const ep = nextEpisode || this.nextEpisode;
    if (!ep) return null;
    this.visible = true;
    this.mode = 'upnext';
    this.nextEpisode = ep;
    this.countdownSeconds = Math.max(1, Number(countdownSeconds) || DEFAULT_UP_NEXT_COUNTDOWN_SECONDS);
    this.shownAtMs = Date.now();

    const thumbUrl = getImageUrl(ep.Id, ep.ImageTags && ep.ImageTags.Primary, 'Primary', 480);
    const epTag = ep.IndexNumber != null
      ? `S${ep.ParentIndexNumber || 1} E${ep.IndexNumber}`
      : '';

    const card = document.createElement('div');
    card.className = 'jellio-upnext-card';
    card.id = 'jellio-upnext-card';
    card.style.cssText = 'position:absolute;right:48px;bottom:48px;width:440px;background:rgba(16,18,22,0.94);border:1px solid rgba(255,255,255,0.16);border-radius:16px;padding:18px;box-shadow:0 16px 40px rgba(0,0,0,0.75);z-index:30;';
    card.innerHTML = `
      <div style="display:flex;gap:14px;align-items:center;">
        <div style="width:140px;height:78px;border-radius:10px;background:#111 url('${thumbUrl}') center/cover no-repeat;flex-shrink:0;"></div>
        <div style="min-width:0;flex:1;">
          <div style="font-size:12px;font-weight:700;color:var(--jellio-accent);text-transform:uppercase;letter-spacing:0.06em;">
            Up Next in <span id="upnext-countdown-val">${this.countdownSeconds}</span>s
          </div>
          <div style="font-size:16px;font-weight:700;color:#fff;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
            ${escapeHtml(ep.Name || 'Next Episode')}
          </div>
          ${epTag ? `<div style="font-size:13px;color:var(--jellio-text-secondary);margin-top:2px;">${escapeHtml(epTag)}</div>` : ''}
        </div>
      </div>
      <div style="display:flex;gap:10px;margin-top:14px;">
        <button type="button" class="jellio-btn jellio-btn-primary" data-focusable="true" id="upnext-play-btn" style="flex:1;">Play Now</button>
        <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" id="upnext-dismiss-btn">Cancel</button>
      </div>
    `;

    this.cardContainer = card;
    const host = this._host();
    if (host) host.appendChild(card);

    const playBtn = card.querySelector('#upnext-play-btn');
    const dismissBtn = card.querySelector('#upnext-dismiss-btn');

    if (playBtn) {
      playBtn.addEventListener('click', () => {
        const targetEp = this.nextEpisode;
        this.hide();
        this.onPlayNext(targetEp);
      });
    }
    if (dismissBtn) {
      dismissBtn.addEventListener('click', () => {
        this.hide();
        this.onDismiss();
      });
    }

    this.countdownTimer = setInterval(() => {
      this.countdownSeconds -= 1;
      const numEl = card.querySelector('#upnext-countdown-val');
      if (numEl) numEl.textContent = String(Math.max(0, this.countdownSeconds));
      if (this.countdownSeconds <= 0) {
        const targetEp = this.nextEpisode;
        this.hide();
        this.onPlayNext(targetEp);
      }
    }, 1000);

    focusFirstIn(card);
    return card;
  }

  showEndScreen(itemOrTitle, nextEpOrSubtitle = null, recommendations = []) {
    this.hide();
    this.visible = true;
    this.mode = 'endscreen';
    this.shownAtMs = Date.now();

    const isObjItem = itemOrTitle && typeof itemOrTitle === 'object';
    const currentItem = isObjItem ? itemOrTitle : { Name: String(itemOrTitle || 'Playback Complete') };
    const nextEpisode = (nextEpOrSubtitle && typeof nextEpOrSubtitle === 'object') ? nextEpOrSubtitle : null;
    const subtitleStr = typeof nextEpOrSubtitle === 'string' ? nextEpOrSubtitle : '';
    this.nextEpisode = nextEpisode;
    this.recommendations = Array.isArray(recommendations) ? recommendations : [];

    const recs = this.recommendations;
    const defaultBackdropItem = recs[0] || currentItem;
    const bgId = defaultBackdropItem && (defaultBackdropItem.SeriesId || defaultBackdropItem.Id);
    const initialBg = bgId ? getImageUrl(bgId, null, 'Backdrop', 1920) : '';

    const recsHtml = recs.length > 0 ? `
      <div style="margin-top:26px;">
        <div style="display:flex;align-items:baseline;justify-content:space-between;margin-bottom:12px;">
          <h3 style="font-size:20px;font-weight:700;color:#fff;">More Like This</h3>
          <span id="endscreen-preview-hint" style="font-size:13px;color:var(--jellio-text-secondary);"></span>
        </div>
        <div id="endscreen-preview-box" style="min-height:54px;margin-bottom:12px;"></div>
        <div class="jellio-row-list" id="endscreen-recs-list" style="display:flex;gap:16px;overflow-x:auto;padding:8px 0;">
          ${recs.map((rec, idx) => {
            const posterUrl = getImageUrl(rec.Id, rec.ImageTags && rec.ImageTags.Primary, 'Primary', 360);
            return `
              <button type="button" class="jellio-poster-card" data-focusable="true" data-rec-idx="${idx}" style="width:170px;flex-shrink:0;text-align:left;background:transparent;border:2px solid transparent;border-radius:10px;overflow:hidden;padding:0;">
                <div style="width:100%;aspect-ratio:2/3;background:#161b22 url('${posterUrl}') center/cover no-repeat;border-radius:8px;"></div>
                <div style="padding:8px 4px;font-size:13px;font-weight:600;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(rec.Name || '')}</div>
              </button>
            `;
          }).join('')}
        </div>
      </div>
    ` : '';

    const el = document.createElement('div');
    el.className = 'jellio-endscreen-full';
    el.id = 'jellio-endscreen-full';
    el.innerHTML = `
      <div class="jellio-endscreen-backdrop" id="endscreen-backdrop" style="background-image:url('${initialBg}');"></div>
      <div class="jellio-endscreen-scrim"></div>
      <div class="jellio-endscreen-body">
        <div style="font-size:13px;font-weight:700;color:var(--jellio-accent);text-transform:uppercase;letter-spacing:0.08em;margin-bottom:6px;">Finished Watching</div>
        <h2 style="font-size:34px;font-weight:800;color:#fff;margin-bottom:8px;">
          ${escapeHtml((currentItem && (currentItem.SeriesName || currentItem.Name)) || 'Playback Complete')}
        </h2>
        ${subtitleStr ? `<div style="font-size:15px;color:var(--jellio-text-secondary);margin-bottom:14px;">${escapeHtml(subtitleStr)}</div>` : ''}

        <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:center;margin-top:10px;">
          ${nextEpisode ? `
            <button type="button" class="jellio-btn jellio-btn-primary" data-focusable="true" id="endscreen-playnext-btn">
              &#9654; Play Next: ${escapeHtml(nextEpisode.Name || 'Episode')}
            </button>
          ` : ''}
          <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" id="endscreen-replay-btn">&#8634; Watch Again</button>
          <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" id="endscreen-back-btn">Back to Details</button>
        </div>

        ${recsHtml}
      </div>
    `;

    this.endScreenContainer = el;
    const host = this._host();
    if (host) host.appendChild(el);

    const playNextBtn = el.querySelector('#endscreen-playnext-btn');
    const replayBtn = el.querySelector('#endscreen-replay-btn');
    const backBtn = el.querySelector('#endscreen-back-btn');

    const guardKeydown = (e) => {
      if (isEnterKey(e) && Date.now() - this.shownAtMs < END_SCREEN_INPUT_GUARD_MS) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    el.querySelectorAll('button').forEach((b) => {
      b.addEventListener('keydown', guardKeydown);
    });

    if (playNextBtn) {
      playNextBtn.addEventListener('click', () => {
        const ep = this.nextEpisode;
        this.hide();
        this.onPlayNext(ep);
      });
    }
    if (replayBtn) {
      replayBtn.addEventListener('click', () => {
        this.hide();
        this.onReplay();
      });
    }
    if (backBtn) {
      backBtn.addEventListener('click', () => {
        this.hide();
        this.onBack();
      });
    }

    el.querySelectorAll('[data-rec-idx]').forEach((card) => {
      const idx = parseInt(card.getAttribute('data-rec-idx'), 10);
      const rec = recs[idx];
      if (!rec) return;

      card.addEventListener('focus', () => {
        if (this.dwellTimer) clearTimeout(this.dwellTimer);
        const bgEl = el.querySelector('#endscreen-backdrop');
        const recBgId = rec.SeriesId || rec.Id;
        if (bgEl && recBgId && bgEl.style) {
          bgEl.style.backgroundImage = `url('${getImageUrl(recBgId, null, 'Backdrop', 1920)}')`;
        }
        const hintEl = el.querySelector('#endscreen-preview-hint');
        if (hintEl) hintEl.textContent = rec.Name || '';

        this.dwellTimer = setTimeout(() => {
          const box = el.querySelector('#endscreen-preview-box');
          const p = previewRec(rec);
          if (!box || !p) return;
          box.innerHTML = `
            <div style="font-size:17px;font-weight:700;color:#fff;">
              ${escapeHtml(p.title)}
              ${p.year ? `<span style="color:var(--jellio-text-secondary);font-weight:500;margin-left:8px;">(${escapeHtml(p.year)})</span>` : ''}
              ${p.rating ? `<span style="color:#ffd166;margin-left:10px;">&#9733; ${escapeHtml(p.rating)}</span>` : ''}
            </div>
            ${p.overview ? `<div style="font-size:13px;color:rgba(255,255,255,0.78);margin-top:4px;max-width:720px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">${escapeHtml(p.overview)}</div>` : ''}
          `;
        }, END_RECS_PREVIEW_DELAY_MS);
      });

      card.addEventListener('click', () => {
        this.hide();
        this.onSelectRecommendation(rec);
      });
    });

    focusFirstIn(el);
    return el;
  }

  hide() {
    this.visible = false;
    this.mode = null;
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
    if (this.dwellTimer) {
      clearTimeout(this.dwellTimer);
      this.dwellTimer = null;
    }
    if (this.cardContainer) {
      this.cardContainer.remove();
      this.cardContainer = null;
    }
    if (this.endScreenContainer) {
      this.endScreenContainer.remove();
      this.endScreenContainer = null;
    }
  }

  destroy() {
    this.hide();
  }
}
