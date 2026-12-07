/**
 * Detail Screen (Movies, Series, and Episodes)
 * Port of Jellio-TV DetailScreen.kt (v1.7.0) with DetailHero, Episode->Series link pill,
 * 1200px ClearLogo, Edition selector pills, MoreVert expandable circular secondary actions,
 * Seasons/Episodes strip on both Series & Episode details with EpisodeOptionsMenu & release dates,
 * Cast & Crew, YouTube Trailers, More Like This, and ErrorState retry handling.
 */
import {
  getItem, getSeasons, getEpisodes, getImageUrl, getSimilarItems,
  setPlayed, toggleFavorite, setItemRating, buildStreamUrl,
  warmFirstBytes, hideSeriesFromNextUp, unhideSeriesFromNextUp,
  TICKS_PER_SECOND,
} from '../../data/api.js';
import { renderPosterCard } from '../components/posterCard.js';
import { renderErrorState } from '../components/errorState.js';
import { StreamPickerOverlay } from '../overlays/streamPicker.js';
import { openFriendWatchlistModal } from '../components/cardDialog.js';
import { showToast } from '../overlays/toasts.js';
import { getAvailableEditions } from '../../runtime/editions.js';
import { isUnreleasedItem, seasonEpisodeReleaseLabels } from '../../runtime/releaseDate.js';
import { Route } from '../router.js';
import { focusElement, focusFirstIn, pushFocusTrap, popFocusTrap, saveFocusState, restoreFocusState } from '../../input/spatialNav.js';
import { isBackKey } from '../../input/remote.js';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatTicksToTime(ticks) {
  const totalSec = Math.floor((Number(ticks) || 0) / TICKS_PER_SECOND);
  if (totalSec <= 0) return '';
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

function isItemResumable(item) {
  const ud = item && item.UserData;
  return !!(ud && !ud.Played && ud.PlaybackPositionTicks > 0);
}

function formatYear(item) {
  if (!item) return '';
  if (item.ProductionYear) return String(item.ProductionYear);
  if (item.PremiereDate) return String(item.PremiereDate).slice(0, 4);
  return '';
}

export function extractMediaTechBadges(item) {
  const badges = [];
  const streams = (item && item.MediaStreams) ||
    (item && item.MediaSources && item.MediaSources[0] && item.MediaSources[0].MediaStreams) ||
    [];

  const video = streams.find((s) => s.Type === 'Video');
  const audio = streams.find((s) => s.Type === 'Audio');

  if (video) {
    if (video.Height >= 2000 || video.Width >= 3800) badges.push('4K UHD');
    else if (video.Height >= 1000 || video.Width >= 1900) badges.push('1080p');
    else if (video.Height >= 700) badges.push('720p');

    const vr = String(video.VideoRangeType || video.VideoRange || '').toUpperCase();
    if (vr.includes('DOVI')) badges.push('Dolby Vision');
    else if (vr.includes('HDR10PLUS')) badges.push('HDR10+');
    else if (vr.includes('HDR')) badges.push('HDR');

    if (video.Codec) badges.push(video.Codec.toUpperCase());
  }

  if (audio) {
    const audioDesc = `${audio.Title || ''} ${audio.DisplayTitle || ''} ${audio.Profile || ''}`.toLowerCase();
    if (audioDesc.includes('atmos')) {
      badges.push('Dolby Atmos');
    } else if (/dts.?x/i.test(audioDesc)) {
      badges.push('DTS:X');
    }
    if (audio.Codec) badges.push(audio.Codec.toUpperCase());
    if (audio.Channels >= 8 && !audioDesc.includes('atmos')) badges.push('7.1');
    else if (audio.Channels >= 6 && !audioDesc.includes('atmos')) badges.push('5.1');
    else if (audio.Channels === 2) badges.push('Stereo');
  }

  return badges;
}

function normalizeRuntimeItem(item) {
  if (!item || item.RunTimeTicks || !item.RuntimeTicks) return item;
  return Object.assign({}, item, { RunTimeTicks: item.RuntimeTicks });
}

export class DetailScreen {
  constructor(containerOrOptions = {}, maybeOptions = {}) {
    let options = containerOrOptions;
    let container = null;
    if (containerOrOptions && typeof containerOrOptions.querySelector === 'function') {
      container = containerOrOptions;
      options = maybeOptions;
    }

    this.options = options || {};
    this.container = container;
    this.itemId = this.options.itemId || null;
    this.initialItem = this.options.item || null;
    this.router = this.options.router || null;
    this.onPlay = this.options.onPlay || (() => {});
    this.onChooseStream = this.options.onChooseStream || null;
    this.onPlayTrailer = this.options.onPlayTrailer || this.options.onOpenTrailer || ((trailer) => {
      showToast(`Trailer: ${trailer.Name || 'Video'}`, 'info');
    });
    this.onNavigateToPerson = this.options.onNavigateToPerson || ((personId, person) => {
      if (this.router) this.router.push(Route.Person(personId, person));
    });
    this.onNavigateToDetail = this.options.onNavigateToDetail || ((id, clicked) => {
      if (this.router) this.router.push(Route.Detail(id, clicked));
    });
    this.onBack = this.options.onBack || (() => {
      if (this.router) this.router.pop();
    });

    this.item = null;
    this.seasons = [];
    this.episodes = [];
    this.similarItems = [];
    this.selectedSeasonId = null;
    this.selectedEdition = null;
    this.showSecondaryActions = false;
    this.loadError = null;
    this.destroyed = false;

    this._keyHandler = this._handleKeyDown.bind(this);
    this._focusStateKey = `detail_${this.itemId || 'item'}`;
  }

  async render(container, itemId = null) {
    if (container) this.container = container;
    if (itemId) {
      this.itemId = itemId;
      this._focusStateKey = `detail_${itemId}`;
    }
    this.destroyed = false;
    await this.load();
  }

  async mount() {
    return this.render(this.container, this.itemId);
  }

  unmount() {
    this.destroyed = true;
    saveFocusState(this._focusStateKey, this.container);
  }

  destroy() {
    this.unmount();
  }

  async load() {
    this.loadError = null;
    this.renderLoading();
    try {
      const rawItem = await getItem(this.itemId);
      if (this.destroyed) return;
      this.item = normalizeRuntimeItem(rawItem);

      const editions = getAvailableEditions(this.item.MediaSources || []);
      if (editions.length > 0 && !this.selectedEdition) {
        this.selectedEdition = editions[0];
      }

      const seriesId = this.item.Type === 'Series'
        ? this.item.Id
        : (this.item.Type === 'Episode' && this.item.SeriesId ? this.item.SeriesId : null);

      const similarPromise = getSimilarItems(seriesId || this.item.Id, 12).catch(() => []);

      if (seriesId) {
        this.seasons = await getSeasons(seriesId).catch(() => []);
        if (this.destroyed) return;
        if (this.seasons.length > 0) {
          if (this.item.Type === 'Episode' && this.item.SeasonId) {
            const matchSeason = this.seasons.find((s) => s.Id === this.item.SeasonId);
            this.selectedSeasonId = matchSeason ? matchSeason.Id : this.seasons[0].Id;
          } else {
            const nonSpecials = this.seasons.find((s) => s.IndexNumber !== 0);
            this.selectedSeasonId = (nonSpecials || this.seasons[0]).Id;
          }
          await this.loadEpisodes(this.selectedSeasonId);
          if (this.destroyed) return;
        }
      }

      this.similarItems = await similarPromise;
      if (this.destroyed) return;

      this._paintDetail();
      if (!restoreFocusState(this._focusStateKey, this.container)) {
        focusFirstIn(this.container);
      }
    } catch (err) {
      if (this.destroyed) return;
      this.loadError = (err && err.message) || 'Failed to load title details';
      this.renderError();
    }
  }

  async loadEpisodes(seasonId) {
    const seriesId = this.item.Type === 'Series' ? this.item.Id : this.item.SeriesId;
    if (!seriesId) return;
    try {
      const eps = await getEpisodes(seriesId, seasonId);
      this.episodes = Array.isArray(eps) ? eps : [];
    } catch (err) {
      this.episodes = [];
    }
  }

  renderLoading() {
    if (!this.container) return;
    this.container.innerHTML = `
      <div class="jellio-screen" style="display:flex;align-items:center;justify-content:center;">
        <div class="jellio-spinner"></div>
      </div>
    `;
  }

  renderError() {
    if (!this.container) return;
    this.container.innerHTML = `<div class="jellio-screen" id="jellio-detail-error-host"></div>`;
    const host = this.container.querySelector('#jellio-detail-error-host');
    host.appendChild(renderErrorState({
      title: 'Could not load details',
      detail: this.loadError || 'Check your server connection and try again.',
      retryLabel: 'Try Again',
      onRetry: () => this.load(),
    }));
    focusFirstIn(this.container);
  }

  _firstPlayableEpisode() {
    if (!Array.isArray(this.episodes) || this.episodes.length === 0) return null;
    const resumable = this.episodes.find((ep) => isItemResumable(ep));
    if (resumable) return resumable;
    const nextUnplayed = this.episodes.find((ep) => !(ep.UserData && ep.UserData.Played) && !isUnreleasedItem(ep));
    return nextUnplayed || this.episodes.find((ep) => !isUnreleasedItem(ep)) || this.episodes[0];
  }

  _handlePrimaryPlay(restart = false) {
    if (!this.item) return;
    let targetItem = this.item;
    if (this.item.Type === 'Series') {
      const ep = this._firstPlayableEpisode();
      if (ep) {
        targetItem = ep;
      } else {
        showToast('No playable episodes available yet', 'info');
        return;
      }
    }
    this.onPlay(targetItem, {
      resume: !restart,
      selectedEdition: this.selectedEdition,
    });
  }

  _openStreamPickerFor(targetItem) {
    if (this.onChooseStream && targetItem === this.item) {
      this.onChooseStream(targetItem);
      return;
    }
    const picker = new StreamPickerOverlay({
      onSelect: (source) => {
        this.onPlay(targetItem, {
          mediaSourceId: source.Id,
          resume: !!isItemResumable(targetItem),
          selectedEdition: this.selectedEdition,
        });
      },
    });
    picker.show(targetItem, {
      sources: targetItem.MediaSources || [],
      selectedEdition: this.selectedEdition,
    });
  }

  _paintDetail() {
    const item = this.item;
    if (!item || !this.container) return;

    const ud = item.UserData || {};
    const isEpisode = item.Type === 'Episode';
    const isSeries = item.Type === 'Series';

    const backdropId = isEpisode && item.SeriesId ? item.SeriesId : item.Id;
    const backdropUrl = getImageUrl(backdropId, null, 'Backdrop', 1920);
    const logoItemId = isEpisode && item.SeriesId ? item.SeriesId : item.Id;
    const logoTag = (item.ImageTags && item.ImageTags.Logo) || item.ParentLogoImageTag || null;
    const logoUrl = getImageUrl(logoItemId, logoTag, 'Logo', 1200, { quality: 100 });
    const hasLogo = !!logoTag;

    const titleText = isEpisode ? (item.Name || 'Episode') : (item.Name || 'Untitled');
    const episodeSub = isEpisode && item.IndexNumber != null
      ? `S${item.ParentIndexNumber || 1} E${item.IndexNumber}`
      : '';

    const badges = extractMediaTechBadges(item);
    const runtimeStr = item.RunTimeTicks ? formatTicksToTime(item.RunTimeTicks) : '';
    const yearStr = formatYear(item);

    const sources = item.MediaSources || [];
    const editions = getAvailableEditions(sources);

    const resumable = isItemResumable(item);
    const isWatched = !!ud.Played;
    const isFavorite = !!ud.IsFavorite;
    const isLiked = ud.Likes === true;
    const isHiddenNextUp = !!item._hiddenFromNextUp;

    const people = (item.People || []).slice(0, 18);
    const trailers = (item.RemoteTrailers || []).filter((t) => t && t.Url);

    const heroHtml = `
      <div class="jellio-detail-hero">
        <div class="jellio-detail-backdrop" style="background-image:url('${backdropUrl}');"></div>
        <div class="jellio-detail-scrim"></div>
        <div class="jellio-detail-content">
          ${isEpisode && item.SeriesId ? `
            <button type="button" class="jellio-series-link-pill" data-focusable="true" id="detail-series-link">
              ${escapeHtml(item.SeriesName || 'Series')} ${episodeSub ? `- ${escapeHtml(episodeSub)}` : ''}
            </button>
          ` : ''}

          ${hasLogo && !isEpisode
            ? `<img class="jellio-detail-logo" src="${logoUrl}" alt="${escapeHtml(titleText)}" onerror="this.style.display='none';document.getElementById('detail-title-fallback').style.display='block';">
               <h1 id="detail-title-fallback" class="jellio-hero-title" style="display:none;">${escapeHtml(titleText)}</h1>`
            : `<h1 class="jellio-hero-title">${escapeHtml(titleText)}</h1>`}

          <div class="jellio-hero-meta" style="margin-bottom:14px;">
            ${yearStr ? `<span>${escapeHtml(yearStr)}</span>` : ''}
            ${item.OfficialRating ? `<span class="jellio-badge">${escapeHtml(item.OfficialRating)}</span>` : ''}
            ${runtimeStr ? `<span>${escapeHtml(runtimeStr)}</span>` : ''}
            ${item.CommunityRating ? `<span style="color:#ffd166;">&#9733; ${Number(item.CommunityRating).toFixed(1)}</span>` : ''}
            ${badges.map((b) => `<span class="jellio-badge">${escapeHtml(b)}</span>`).join('')}
          </div>

          ${editions.length > 0 ? `
            <div class="jellio-editions-row" id="detail-editions-row">
              ${editions.map((ed) => `
                <button type="button" class="jellio-edition-pill ${this.selectedEdition === ed ? 'active' : ''}" data-focusable="true" data-edition="${escapeHtml(ed)}">${escapeHtml(ed)}</button>
              `).join('')}
            </div>
          ` : ''}

          <p class="jellio-hero-overview" style="max-width:740px;">${escapeHtml(item.Overview || '')}</p>

          <div class="jellio-detail-actions">
            <button type="button" class="jellio-btn jellio-btn-primary jellio-btn-pill" data-focusable="true" id="detail-play-btn">
              ${isSeries
                ? '&#9654; Play Series'
                : (resumable ? `&#9654; Resume (${formatTicksToTime(ud.PlaybackPositionTicks)})` : '&#9654; Play')}
            </button>

            <button type="button" class="jellio-icon-action-btn ${isFavorite ? 'active' : ''}" data-focusable="true" id="detail-fav-btn" title="${isFavorite ? 'Remove from Watchlist' : 'Add to Watchlist'}" aria-label="Watchlist">
              ${isFavorite ? '&#10003;' : '+'}
            </button>

            <button type="button" class="jellio-icon-action-btn ${isLiked ? 'active' : ''}" data-focusable="true" id="detail-like-btn" title="Like" aria-label="Like">
              &#9829;
            </button>

            <button type="button" class="jellio-icon-action-btn ${this.showSecondaryActions ? 'active' : ''}" data-focusable="true" id="detail-more-btn" title="More Actions" aria-label="More Actions">
              &#8942;
            </button>

            ${this.showSecondaryActions ? `
              <div class="jellio-secondary-actions-group">
                ${resumable ? `
                  <button type="button" class="jellio-icon-action-btn" data-focusable="true" id="detail-restart-btn" title="Start Over">&#8634;</button>
                ` : ''}
                ${!isSeries ? `
                  <button type="button" class="jellio-icon-action-btn" data-focusable="true" id="detail-streams-btn" title="Choose Stream">&#9776;</button>
                ` : ''}
                <button type="button" class="jellio-icon-action-btn" data-focusable="true" id="detail-friend-watchlist-btn" title="Send to Friends Watchlist">&#128101;</button>
                <button type="button" class="jellio-icon-action-btn ${isWatched ? 'active' : ''}" data-focusable="true" id="detail-watched-btn" title="${isWatched ? 'Mark Unwatched' : 'Mark Watched'}">&#10004;</button>
                ${isSeries || isEpisode ? `
                  <button type="button" class="jellio-icon-action-btn" data-focusable="true" id="detail-hide-nextup-btn" title="${isHiddenNextUp ? 'Show in Next Up' : 'Hide from Next Up'}">&#128065;</button>
                ` : ''}
              </div>
            ` : ''}
          </div>
        </div>
      </div>
    `;

    const seasonsHtml = (this.seasons.length > 0) ? `
      <section class="jellio-section">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">
          <h2 class="jellio-section-title" style="margin-bottom:0;">Seasons &amp; Episodes</h2>
          <div style="display:flex;gap:8px;overflow-x:auto;">
            ${this.seasons.map((s) => `
              <button
                type="button"
                class="jellio-btn ${s.Id === this.selectedSeasonId ? 'jellio-btn-primary' : 'jellio-btn-secondary'}"
                data-focusable="true"
                data-season-id="${escapeHtml(s.Id)}"
              >${escapeHtml(s.Name || `Season ${s.IndexNumber}`)}</button>
            `).join('')}
          </div>
        </div>
        <div class="jellio-row-list" id="detail-episodes-list" style="display:flex;gap:18px;overflow-x:auto;padding:8px 0;"></div>
      </section>
    ` : '';

    const castHtml = people.length > 0 ? `
      <section class="jellio-section">
        <h2 class="jellio-section-title">Cast &amp; Crew</h2>
        <div class="jellio-row-list" id="detail-cast-list" style="display:flex;gap:20px;overflow-x:auto;padding:8px 0;">
          ${people.map((p, idx) => {
            const img = getImageUrl(p.Id, p.PrimaryImageTag, 'Primary', 280);
            return `
              <button type="button" class="jellio-cast-card" data-focusable="true" data-person-idx="${idx}">
                <div class="jellio-cast-avatar-wrap">
                  ${p.Id ? `<img class="jellio-cast-avatar-img" src="${img}" alt="${escapeHtml(p.Name || '')}" loading="lazy" onerror="this.style.display='none'">` : ''}
                </div>
                <div style="font-size:14px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(p.Name || '')}</div>
                <div style="font-size:12px;color:var(--jellio-text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(p.Role || p.Type || '')}</div>
              </button>
            `;
          }).join('')}
        </div>
      </section>
    ` : '';

    const trailersHtml = trailers.length > 0 ? `
      <section class="jellio-section">
        <h2 class="jellio-section-title">Trailers</h2>
        <div class="jellio-row-list" style="display:flex;gap:18px;overflow-x:auto;padding:8px 0;">
          ${trailers.map((tr, idx) => {
            const ytMatch = String(tr.Url || '').match(/(?:v=|youtu\.be\/)([A-Za-z0-9_-]{11})/);
            const thumb = ytMatch ? `https://img.youtube.com/vi/${ytMatch[1]}/hqdefault.jpg` : backdropUrl;
            return `
              <button type="button" class="jellio-trailer-card" data-focusable="true" data-trailer-idx="${idx}">
                <div class="jellio-trailer-thumb-wrap" style="background-image:url('${thumb}');background-size:cover;background-position:center;">
                  <div class="jellio-trailer-play-icon">&#9654;</div>
                </div>
                <div class="jellio-trailer-title">${escapeHtml(tr.Name || `Trailer ${idx + 1}`)}</div>
              </button>
            `;
          }).join('')}
        </div>
      </section>
    ` : '';

    const similarHtml = this.similarItems.length > 0 ? `
      <section class="jellio-section">
        <h2 class="jellio-section-title">More Like This</h2>
        <div class="jellio-row-list" id="detail-similar-list" style="display:flex;gap:18px;overflow-x:auto;padding:8px 0;"></div>
      </section>
    ` : '';

    this.container.innerHTML = `
      <div class="jellio-screen jellio-detail-scroll">
        ${heroHtml}
        <div class="jellio-detail-body" style="padding:18px 48px 64px 48px;">
          ${seasonsHtml}
          ${castHtml}
          ${trailersHtml}
          ${similarHtml}
        </div>
      </div>
    `;

    this._renderEpisodesStrip();
    this._renderSimilarStrip();
    this._wireDetailEvents(trailers, people);
  }

  _renderEpisodesStrip() {
    const epHost = this.container.querySelector('#detail-episodes-list');
    if (!epHost) return;
    epHost.innerHTML = '';

    const releaseLabels = seasonEpisodeReleaseLabels(this.episodes);

    this.episodes.forEach((ep, idx) => {
      const card = document.createElement('button');
      card.type = 'button';
      const isCurrent = this.item && this.item.Id === ep.Id;
      card.className = `jellio-episode-card ${isCurrent ? 'current-episode' : ''}`;
      card.setAttribute('data-focusable', 'true');
      card.setAttribute('data-episode-id', ep.Id);

      const thumbUrl = getImageUrl(ep.Id, ep.ImageTags && ep.ImageTags.Primary, 'Primary', 500);
      const epUd = ep.UserData || {};
      const releaseTag = releaseLabels[ep.Id] || releaseLabels[idx] || '';
      const pct = ep.RunTimeTicks && epUd.PlaybackPositionTicks
        ? Math.min(100, Math.round((epUd.PlaybackPositionTicks / ep.RunTimeTicks) * 100))
        : 0;

      card.innerHTML = `
        <div class="jellio-episode-thumb" style="position:relative;aspect-ratio:16/9;background:#111 url('${thumbUrl}') center/cover no-repeat;border-radius:10px;overflow:hidden;">
          ${epUd.Played ? `<span class="jellio-badge" style="position:absolute;top:8px;right:8px;background:rgba(46,204,113,0.9);color:#000;border:none;">&#10003; Watched</span>` : ''}
          ${releaseTag ? `<span class="jellio-badge" style="position:absolute;top:8px;left:8px;background:rgba(0,0,0,0.8);color:#ffd166;">${escapeHtml(releaseTag)}</span>` : ''}
          ${pct > 0 && !epUd.Played ? `<div style="position:absolute;bottom:0;left:0;right:0;height:4px;background:rgba(255,255,255,0.2);"><div style="height:100%;width:${pct}%;background:var(--jellio-accent);"></div></div>` : ''}
        </div>
        <div class="jellio-episode-meta" style="padding:10px 6px;">
          <div style="font-size:14px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
            E${ep.IndexNumber != null ? ep.IndexNumber : idx + 1}: ${escapeHtml(ep.Name || 'Episode')}
          </div>
          <div style="font-size:12px;color:var(--jellio-text-secondary);margin-top:4px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">
            ${escapeHtml(ep.Overview || '')}
          </div>
        </div>
      `;

      card.addEventListener('click', () => {
        if (isUnreleasedItem(ep)) {
          showToast(releaseTag ? `Available ${releaseTag}` : 'Not yet released', 'info');
          return;
        }
        this.onPlay(ep, { resume: true, selectedEdition: this.selectedEdition });
      });

      card.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this._openEpisodeOptions(ep, idx);
      });

      epHost.appendChild(card);
    });
  }

  _renderSimilarStrip() {
    const host = this.container.querySelector('#detail-similar-list');
    if (!host) return;
    host.innerHTML = '';
    this.similarItems.forEach((sim) => {
      const card = renderPosterCard(sim, {
        aspectRatio: 'portrait',
        onSelect: (clicked) => {
          this.onNavigateToDetail(clicked.Id, clicked);
        },
      });
      host.appendChild(card);
    });
  }

  _wireDetailEvents(trailers, people) {
    const item = this.item;
    const ud = item.UserData || {};

    const seriesLink = this.container.querySelector('#detail-series-link');
    if (seriesLink && item.SeriesId) {
      seriesLink.addEventListener('click', () => {
        this.onNavigateToDetail(item.SeriesId, null);
      });
    }

    this.container.querySelectorAll('[data-edition]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedEdition = btn.getAttribute('data-edition');
        this._paintDetail();
        const el = this.container.querySelector(`[data-edition="${this.selectedEdition}"]`);
        if (el) focusElement(el);
      });
    });

    const playBtn = this.container.querySelector('#detail-play-btn');
    if (playBtn) {
      playBtn.addEventListener('focus', () => {
        const target = item.Type === 'Series' ? this._firstPlayableEpisode() : item;
        const src = target && target.MediaSources && target.MediaSources[0];
        if (target && target.Id && src) {
          warmFirstBytes(buildStreamUrl(target.Id, src));
        }
      });
      playBtn.addEventListener('click', () => this._handlePrimaryPlay(false));
    }

    const favBtn = this.container.querySelector('#detail-fav-btn');
    if (favBtn) {
      favBtn.addEventListener('click', async () => {
        const nextFav = !ud.IsFavorite;
        try {
          await toggleFavorite(item.Id, nextFav);
          ud.IsFavorite = nextFav;
          item.UserData = ud;
          showToast(nextFav ? 'Added to Watchlist' : 'Removed from Watchlist', 'success');
          this._paintDetail();
          const btn = this.container.querySelector('#detail-fav-btn');
          if (btn) focusElement(btn);
        } catch (err) {
          showToast('Failed to update Watchlist', 'error');
        }
      });
    }

    const likeBtn = this.container.querySelector('#detail-like-btn');
    if (likeBtn) {
      likeBtn.addEventListener('click', async () => {
        const nextLike = ud.Likes !== true;
        try {
          await setItemRating(item.Id, nextLike);
          ud.Likes = nextLike ? true : null;
          item.UserData = ud;
          this._paintDetail();
          const btn = this.container.querySelector('#detail-like-btn');
          if (btn) focusElement(btn);
        } catch (err) {
          showToast('Failed to update rating', 'error');
        }
      });
    }

    const moreBtn = this.container.querySelector('#detail-more-btn');
    if (moreBtn) {
      moreBtn.addEventListener('click', () => {
        this.showSecondaryActions = !this.showSecondaryActions;
        this._paintDetail();
        const nextTarget = this.showSecondaryActions
          ? (this.container.querySelector('.jellio-secondary-actions-group [data-focusable="true"]') || this.container.querySelector('#detail-more-btn'))
          : this.container.querySelector('#detail-more-btn');
        if (nextTarget) focusElement(nextTarget);
      });
    }

    const restartBtn = this.container.querySelector('#detail-restart-btn');
    if (restartBtn) restartBtn.addEventListener('click', () => this._handlePrimaryPlay(true));

    const streamsBtn = this.container.querySelector('#detail-streams-btn');
    if (streamsBtn) streamsBtn.addEventListener('click', () => this._openStreamPickerFor(item));

    const friendWatchBtn = this.container.querySelector('#detail-friend-watchlist-btn');
    if (friendWatchBtn) {
      friendWatchBtn.addEventListener('click', () => openFriendWatchlistModal(item));
    }

    const watchedBtn = this.container.querySelector('#detail-watched-btn');
    if (watchedBtn) {
      watchedBtn.addEventListener('click', async () => {
        const nextPlayed = !ud.Played;
        try {
          await setPlayed(item.Id, nextPlayed);
          ud.Played = nextPlayed;
          ud.PlaybackPositionTicks = 0;
          item.UserData = ud;
          showToast(nextPlayed ? 'Marked as watched' : 'Marked as unwatched', 'success');
          this._paintDetail();
          const btn = this.container.querySelector('#detail-watched-btn');
          if (btn) focusElement(btn);
        } catch (err) {
          showToast('Failed to update watched state', 'error');
        }
      });
    }

    const hideNextUpBtn = this.container.querySelector('#detail-hide-nextup-btn');
    if (hideNextUpBtn) {
      hideNextUpBtn.addEventListener('click', async () => {
        const seriesId = item.Type === 'Series' ? item.Id : item.SeriesId;
        if (!seriesId) return;
        const hide = !item._hiddenFromNextUp;
        try {
          if (hide) await hideSeriesFromNextUp(seriesId);
          else await unhideSeriesFromNextUp(seriesId);
          item._hiddenFromNextUp = hide;
          showToast(hide ? 'Hidden from Next Up' : 'Restored to Next Up', 'success');
          this._paintDetail();
          const btn = this.container.querySelector('#detail-hide-nextup-btn');
          if (btn) focusElement(btn);
        } catch (err) {
          showToast('Failed to update Next Up visibility', 'error');
        }
      });
    }

    this.container.querySelectorAll('[data-season-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const sid = btn.getAttribute('data-season-id');
        if (!sid || sid === this.selectedSeasonId) return;
        this.selectedSeasonId = sid;
        await this.loadEpisodes(sid);
        if (this.destroyed) return;
        this._paintDetail();
        const activeBtn = this.container.querySelector(`[data-season-id="${sid}"]`);
        if (activeBtn) focusElement(activeBtn);
      });
    });

    this.container.querySelectorAll('[data-person-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.getAttribute('data-person-idx'), 10);
        const person = people[idx];
        if (person && person.Id) {
          this.onNavigateToPerson(person.Id, person);
        }
      });
    });

    this.container.querySelectorAll('[data-trailer-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.getAttribute('data-trailer-idx'), 10);
        const tr = trailers[idx];
        if (tr) this.onPlayTrailer(tr);
      });
    });
  }

  _openEpisodeOptions(episode, episodeIndex) {
    const root = document.getElementById('jellio-overlay-root') || document.body;
    const modal = document.createElement('div');
    modal.className = 'jellio-modal-backdrop';
    const isPlayed = !!(episode.UserData && episode.UserData.Played);

    const closeModal = () => {
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('keydown', keyFn, true);
      }
      popFocusTrap();
      modal.remove();
    };

    const keyFn = (e) => {
      if (isBackKey(e)) {
        e.preventDefault();
        e.stopPropagation();
        closeModal();
      }
    };

    modal.innerHTML = `
      <div class="jellio-modal" style="max-width:460px;">
        <div class="jellio-modal-title">Episode ${episode.IndexNumber != null ? episode.IndexNumber : episodeIndex + 1}: ${escapeHtml(episode.Name || '')}</div>
        <div style="display:flex;flex-direction:column;gap:10px;margin-top:16px;">
          <button type="button" class="jellio-btn jellio-btn-primary" data-focusable="true" id="ep-opt-play">Play Episode</button>
          <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" id="ep-opt-streams">Choose Stream</button>
          <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" id="ep-opt-watched">${isPlayed ? 'Mark as Unwatched' : 'Mark as Watched'}</button>
          ${episodeIndex > 0 ? `<button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" id="ep-opt-mark-prev">Mark All Previous Watched</button>` : ''}
          <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" id="ep-opt-cancel">Cancel</button>
        </div>
      </div>
    `;

    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });
    root.appendChild(modal);
    pushFocusTrap(modal);
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('keydown', keyFn, true);
    }
    focusFirstIn(modal);

    modal.querySelector('#ep-opt-play').addEventListener('click', () => {
      closeModal();
      this.onPlay(episode, { resume: true, selectedEdition: this.selectedEdition });
    });

    modal.querySelector('#ep-opt-streams').addEventListener('click', () => {
      closeModal();
      this._openStreamPickerFor(episode);
    });

    modal.querySelector('#ep-opt-watched').addEventListener('click', async () => {
      try {
        await setPlayed(episode.Id, !isPlayed);
        episode.UserData = Object.assign({}, episode.UserData, { Played: !isPlayed, PlaybackPositionTicks: 0 });
        closeModal();
        this._renderEpisodesStrip();
        showToast(!isPlayed ? 'Marked as watched' : 'Marked as unwatched', 'success');
      } catch (err) {
        showToast('Failed to update status', 'error');
      }
    });

    const markPrevBtn = modal.querySelector('#ep-opt-mark-prev');
    if (markPrevBtn) {
      markPrevBtn.addEventListener('click', async () => {
        try {
          const prevEps = this.episodes.slice(0, episodeIndex);
          await Promise.all(prevEps.map((pe) => {
            pe.UserData = Object.assign({}, pe.UserData, { Played: true, PlaybackPositionTicks: 0 });
            return setPlayed(pe.Id, true);
          }));
          closeModal();
          this._renderEpisodesStrip();
          showToast(`Marked ${prevEps.length} previous episodes watched`, 'success');
        } catch (err) {
          showToast('Failed to update previous episodes', 'error');
        }
      });
    }

    modal.querySelector('#ep-opt-cancel').addEventListener('click', closeModal);
  }

  _handleKeyDown(e) {
    if (isBackKey(e)) {
      if (typeof document !== 'undefined' && document.getElementById('jellio-stream-picker-backdrop')) return;
      e.preventDefault();
      e.stopPropagation();
      this.onBack();
    }
  }
}
