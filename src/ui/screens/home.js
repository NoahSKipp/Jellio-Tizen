// Home screen matching Jellio-TV HomeScreen.kt & HomeViewModel.kt (up to v1.7.0).
// Streams Continue Watching & Next Up immediately onto screen with skeleton shimmer while catalog/genre rows finish,
// auto-refreshes watch rows every 60s and on return, enriches Watchlist with AddedBy friend avatars,
// includes Custom & Selected Genres from profile recommendations, and preserves scroll/focus state across Detail/Player visits.
import {
  getResumeItems,
  getNextUp,
  getSeriesNextUp,
  getWatchlistItems,
  getRecentlyCompleted,
  getTopPicksRecommendations,
  getSeasonalItems,
  getCalendarEntries,
  getCommunityWatching,
  getLibraryItems,
  discoverGenres,
  getGenreItems,
  getProfileSettings,
  saveProfileRecommendations,
  prefetchStreams,
  toggleFavorite,
  setPlayed,
  clearResumePosition,
  hideSeriesFromNextUp,
  hideFromComingSoon,
  getImageUrl,
  getUserImageUrl,
  getServiceLogoUrl,
} from '../../data/api.js';
import { friendsRepository } from '../../data/friends.js';
import { buildRecommendationRows } from '../../runtime/recommendations.js';
import { getSession } from '../../data/session.js';
import { HomeRowPreferences, CommunityPrefs, RecommendationPrefs } from '../../data/prefs.js';
import { ShowcaseHost } from '../components/showcase.js';
import {
  CardAspectRatio,
  renderPosterCard,
  renderPosterRow,
  renderStudioHubRow,
  renderComingSoonRow,
} from '../components/posterCard.js';
import { openCardDialog, openFriendWatchlistModal } from '../components/cardDialog.js';
import { renderErrorState, renderHomeSkeleton } from '../components/errorState.js';
import { StreamPickerOverlay } from '../overlays/streamPicker.js';
import { focusFirstIn, focusElement } from '../../input/spatialNav.js';
import { showAnnouncementToast, showToast } from '../overlays/toasts.js';

export const STREAMING_SERVICES = [
  'Netflix',
  'Disney+',
  'Prime Video',
  'Apple TV+',
  'Max',
  'Hulu',
  'Paramount+',
  'Peacock',
  'Crunchyroll',
  'Discovery+',
];

export const DEFAULT_HOME_ROW_SPECS = [
  { id: 'continue_watching', title: 'Continue Watching', aspectRatio: CardAspectRatio.PORTRAIT, progress: true },
  { id: 'next_up', title: 'Next Up', aspectRatio: CardAspectRatio.PORTRAIT, progress: true },
  { id: 'top_picks', title: 'Top Picks for You', aspectRatio: CardAspectRatio.PORTRAIT },
  { id: 'watchlist', title: 'Watchlist', aspectRatio: CardAspectRatio.PORTRAIT },
  { id: 'studio_hubs', title: 'Streaming Services', isStudioHub: true },
  { id: 'coming_soon', title: 'Coming Soon', isComingSoon: true },
  { id: 'community', title: 'What Others Are Watching', aspectRatio: CardAspectRatio.PORTRAIT },
  { id: 'trending_movies', title: 'Trending Movies', aspectRatio: CardAspectRatio.PORTRAIT },
  { id: 'trending_series', title: 'Trending Shows', aspectRatio: CardAspectRatio.PORTRAIT },
  { id: 'top_rated', title: 'Top Rated', aspectRatio: CardAspectRatio.PORTRAIT },
  { id: 'seasonal', title: 'Seasonal Picks', aspectRatio: CardAspectRatio.PORTRAIT },
];

export const DEFAULT_ROW_KEYS = DEFAULT_HOME_ROW_SPECS.map((r) => r.id);

// Persists Home scroll & focused item across Detail / Player pushes within the same session (v1.0.0)
let savedHomeViewState = null;

export function clearSavedHomeViewState() {
  savedHomeViewState = null;
}

export class HomeScreen {
  constructor(options = {}) {
    this.options = options;
    this.container = null;
    this.showcase = null;
    this.rowsData = new Map();
    this.dynamicGenreSpecs = [];
    this.dynamicRecSpecs = [];
    this.seriesNextUpCache = new Map();
    this.isEditMode = Boolean(options.editMode);
    this.isLoadingCatalog = false;
    this.watchlistPollTimer = null;
    this.watchRowsTimer = null;
    this.isDestroyed = false;
    this.lastFocusedItemId = null;
    this.lastFocusedRowKey = null;
  }

  saveViewState() {
    if (!this.container) return;
    const viewport = this.container.querySelector('#home-rows-viewport');
    const session = getSession();
    savedHomeViewState = {
      userId: session ? session.userId : null,
      scrollTop: viewport ? viewport.scrollTop : 0,
      focusedItemId: this.lastFocusedItemId,
      focusedRowKey: this.lastFocusedRowKey,
      rowsData: new Map(this.rowsData),
      dynamicGenreSpecs: this.dynamicGenreSpecs.slice(),
      dynamicRecSpecs: this.dynamicRecSpecs.slice(),
      savedAtMs: Date.now(),
    };
  }

  async render(container) {
    this.isDestroyed = false;
    this.container = container;
    this.container.innerHTML = `
      <div class="jellio-screen jellio-home-screen" data-focus-group="home-screen">
        <div id="home-showcase-mount" class="jellio-home-showcase-mount"></div>
        <div class="jellio-home-rows-viewport" id="home-rows-viewport">
          <div id="home-edit-banner" style="display: none; align-items: center; justify-content: space-between; margin: 0 52px 18px; padding: 14px 22px; background: rgba(26, 26, 26, 0.92); border: 1px solid rgba(255, 255, 255, 0.16); border-radius: 14px;">
            <div>
              <div style="font-size: 18px; font-weight: 700; color: #FFFFFF;">Customize Home Rows</div>
              <div style="font-size: 13px; color: #B3B3B3;">Move rows up or down, toggle visibility, or reset to default order.</div>
            </div>
            <div style="display: flex; gap: 10px;">
              <button class="jellio-btn" data-focusable="true" id="home-edit-reset-btn">Reset Default</button>
              <button class="jellio-btn jellio-btn-primary" data-focusable="true" id="home-edit-done-btn">Done</button>
            </div>
          </div>
          <div id="home-rows-container" class="jellio-home-rows-list"></div>
        </div>
      </div>
    `;

    const showcaseMount = this.container.querySelector('#home-showcase-mount');
    this.showcase = new ShowcaseHost();
    this.showcase.mount(showcaseMount);

    this.bindEditBannerEvents();

    const session = getSession();
    const canRestore =
      !this.isEditMode &&
      savedHomeViewState &&
      savedHomeViewState.userId === (session ? session.userId : null) &&
      savedHomeViewState.rowsData &&
      savedHomeViewState.rowsData.size > 0 &&
      Date.now() - savedHomeViewState.savedAtMs < 10 * 60 * 1000;

    if (canRestore) {
      this.rowsData = new Map(savedHomeViewState.rowsData);
      this.dynamicGenreSpecs = savedHomeViewState.dynamicGenreSpecs.slice();
      this.dynamicRecSpecs = savedHomeViewState.dynamicRecSpecs.slice();
      this.lastFocusedItemId = savedHomeViewState.focusedItemId;
      this.lastFocusedRowKey = savedHomeViewState.focusedRowKey;

      const heroItem = this.pickHeroFallback();
      if (heroItem && this.showcase) {
        this.showcase.setFallbackItem(heroItem);
        this.showcase.setHighlightedItem(heroItem);
      }

      this.renderRows(false);

      const viewport = this.container.querySelector('#home-rows-viewport');
      if (viewport) viewport.scrollTop = savedHomeViewState.scrollTop || 0;

      const restoredEl = this.findRestorableFocusElement();
      if (restoredEl) {
        focusElement(restoredEl, { smoothScroll: false });
      } else {
        const rowsContainer = this.container.querySelector('#home-rows-container');
        if (rowsContainer) focusFirstIn(rowsContainer);
      }

      // Refresh Continue Watching & Next Up immediately in background on return (v1.2.7)
      this.refreshWatchRows();
    } else {
      const rowsContainer = this.container.querySelector('#home-rows-container');
      if (rowsContainer) rowsContainer.appendChild(renderHomeSkeleton());
      await this.loadAllData();
    }

    this.startWatchPolling();
  }

  findRestorableFocusElement() {
    if (!this.container) return null;
    if (this.lastFocusedRowKey && this.lastFocusedItemId) {
      const scoped = this.container.querySelector(
        `[data-row-key="${this.lastFocusedRowKey}"] [data-item-id="${this.lastFocusedItemId}"]`
      );
      if (scoped) return scoped;
    }
    if (this.lastFocusedItemId) {
      const anyMatch = this.container.querySelector(`[data-item-id="${this.lastFocusedItemId}"]`);
      if (anyMatch) return anyMatch;
    }
    return null;
  }

  bindEditBannerEvents() {
    if (!this.container) return;
    const resetBtn = this.container.querySelector('#home-edit-reset-btn');
    const doneBtn = this.container.querySelector('#home-edit-done-btn');

    if (resetBtn) {
      resetBtn.onclick = () => {
        HomeRowPreferences.setRowOrder([]);
        HomeRowPreferences.setHiddenRows([]);
        this.renderRows();
        showAnnouncementToast('Home rows reset to default');
      };
    }

    if (doneBtn) {
      doneBtn.onclick = () => {
        this.isEditMode = false;
        this.renderRows();
      };
    }
  }

  toggleEditMode() {
    this.isEditMode = !this.isEditMode;
    this.renderRows();
  }

  getAllSpecs() {
    const base = CommunityPrefs.getEnabled()
      ? DEFAULT_HOME_ROW_SPECS
      : DEFAULT_HOME_ROW_SPECS.filter((r) => r.id !== 'community');
    return [...base, ...this.dynamicRecSpecs, ...this.dynamicGenreSpecs];
  }

  getOrderedRowSpecs() {
    const allSpecs = this.getAllSpecs();
    const savedOrder = HomeRowPreferences.getRowOrder() || [];
    const hiddenSet = new Set(HomeRowPreferences.getHiddenRows() || []);

    const specMap = new Map(allSpecs.map((r) => [r.id, r]));
    const ordered = [];

    for (const id of savedOrder) {
      if (specMap.has(id)) {
        ordered.push(specMap.get(id));
        specMap.delete(id);
      }
    }
    for (const remaining of specMap.values()) {
      ordered.push(remaining);
    }

    if (this.isEditMode) {
      return ordered.map((r) => ({ ...r, hidden: hiddenSet.has(r.id) }));
    }
    return ordered.filter((r) => !hiddenSet.has(r.id));
  }

  pickHeroFallback() {
    const order = ['continue_watching', 'next_up', 'top_picks', 'watchlist', 'trending_movies', 'trending_series', 'top_rated'];
    for (const key of order) {
      const arr = this.rowsData.get(key);
      if (Array.isArray(arr) && arr.length > 0) return arr[0];
    }
    return null;
  }

  async loadAllData() {
    const session = getSession();
    const userId = session ? session.userId : '';
    this.isLoadingCatalog = true;

    try {
      // Phase 1 (v1.2.5): Stream Continue Watching & Next Up onto screen immediately!
      const [resume, nextUp] = await Promise.all([
        getResumeItems(20),
        getNextUp(20),
      ]);

      if (this.isDestroyed) return;

      this.rowsData.set('continue_watching', resume || []);
      this.rowsData.set('next_up', nextUp || []);
      this.warmPrimaryRows(resume || [], nextUp || []);

      const earlyHero = (resume && resume[0]) || (nextUp && nextUp[0]) || null;
      if (earlyHero && this.showcase) {
        this.showcase.setFallbackItem(earlyHero);
        this.showcase.setHighlightedItem(earlyHero);
      }

      if ((resume && resume.length > 0) || (nextUp && nextUp.length > 0)) {
        this.renderRows(false);
        const rowsContainer = this.container?.querySelector('#home-rows-container');
        if (rowsContainer) {
          rowsContainer.appendChild(renderHomeSkeleton());
          focusFirstIn(rowsContainer);
        }
      }

      // Phase 2: Load remaining catalog, recommendations, watchlist, and genres in parallel
      const excludedUsers = CommunityPrefs.getExcludedUserIds();
      const [
        watchlistRaw,
        addedByMap,
        calendar,
        community,
        trendingMoviesRes,
        trendingSeriesRes,
        topRatedRes,
        seasonal,
        discoveredGenres,
        profileSettings,
        recentlyCompleted,
        backendTopPicks,
      ] = await Promise.all([
        getWatchlistItems(40).catch(() => []),
        friendsRepository.refreshAddedBy().catch(() => ({})),
        getCalendarEntries().catch(() => []),
        CommunityPrefs.getEnabled() ? getCommunityWatching(excludedUsers).catch(() => []) : Promise.resolve([]),
        getLibraryItems(userId, {
          includeItemTypes: 'Movie',
          sortBy: 'DateCreated,CommunityRating',
          sortOrder: 'Descending',
          limit: 20,
        }).catch(() => ({ Items: [] })),
        getLibraryItems(userId, {
          includeItemTypes: 'Series',
          sortBy: 'DateCreated,CommunityRating',
          sortOrder: 'Descending',
          limit: 20,
        }).catch(() => ({ Items: [] })),
        getLibraryItems(userId, {
          includeItemTypes: 'Movie,Series',
          sortBy: 'CommunityRating',
          sortOrder: 'Descending',
          limit: 20,
        }).catch(() => ({ Items: [] })),
        getSeasonalItems(20).catch(() => []),
        discoverGenres(userId, null, 'Movie,Series', 4).catch(() => []),
        getProfileSettings().catch(() => null),
        getRecentlyCompleted(30).catch(() => []),
        getTopPicksRecommendations(20).catch(() => []),
      ]);

      if (this.isDestroyed) return;

      // Sync custom & selected genres from server profile if present
      if (profileSettings) {
        if (Array.isArray(profileSettings.SelectedGenres)) {
          RecommendationPrefs.setSelectedGenres(profileSettings.SelectedGenres);
        }
        if (Array.isArray(profileSettings.CustomGenres)) {
          RecommendationPrefs.setCustomGenres(profileSettings.CustomGenres);
        }
      }

      const watchlist = friendsRepository.withAddedBy(watchlistRaw || []);

      this.rowsData.set('watchlist', watchlist);
      this.rowsData.set('studio_hubs', STREAMING_SERVICES);
      this.rowsData.set('coming_soon', calendar || []);
      this.rowsData.set('community', community || []);
      this.rowsData.set('trending_movies', (trendingMoviesRes && trendingMoviesRes.Items) || []);
      this.rowsData.set('trending_series', (trendingSeriesRes && trendingSeriesRes.Items) || []);
      this.rowsData.set('top_rated', (topRatedRes && topRatedRes.Items) || []);
      this.rowsData.set('seasonal', seasonal || []);

      const candidatePool = [
        ...(trendingMoviesRes?.Items || []),
        ...(trendingSeriesRes?.Items || []),
        ...(topRatedRes?.Items || []),
        ...(seasonal || []),
      ];

      const excludeIds = new Set();
      (resume || []).forEach((i) => i?.Id && excludeIds.add(i.Id));
      (nextUp || []).forEach((i) => i?.Id && excludeIds.add(i.Id));

      const { topPicks, becauseYouWatchedRows } = buildRecommendationRows({
        seeds: recentlyCompleted || [],
        candidatePool,
        backendTopPicks: backendTopPicks || [],
        excludeIds,
        maxTopPicks: 20,
        maxPerRow: 15,
        maxSeedRows: 4,
      });

      this.rowsData.set('top_picks', topPicks || []);

      this.dynamicRecSpecs = [];
      for (const recRow of becauseYouWatchedRows || []) {
        this.dynamicRecSpecs.push({
          id: recRow.id,
          title: recRow.title,
          aspectRatio: CardAspectRatio.PORTRAIT,
        });
        this.rowsData.set(recRow.id, recRow.items || []);
      }

      // Combine user-selected genres, custom genres, and discovered genres
      const customGenres = RecommendationPrefs.getCustomGenres();
      const selectedGenres = RecommendationPrefs.getSelectedGenres();
      const combinedGenres = [];
      const seenGenre = new Set();
      for (const g of [...customGenres, ...selectedGenres, ...(discoveredGenres || [])]) {
        const clean = String(g || '').trim();
        if (clean && !seenGenre.has(clean.toLowerCase())) {
          seenGenre.add(clean.toLowerCase());
          combinedGenres.push({ name: clean, isCustom: customGenres.includes(clean) });
        }
      }

      this.dynamicGenreSpecs = [];
      if (combinedGenres.length > 0) {
        const genreResults = await Promise.all(
          combinedGenres.slice(0, 8).map(async ({ name, isCustom }) => {
            const items = await getGenreItems(userId, null, null, name, 20).catch(() => []);
            return { genre: name, isCustom, items: items || [] };
          })
        );
        for (const { genre, isCustom, items } of genreResults) {
          if (items.length > 0) {
            const id = `genre_${genre.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
            this.dynamicGenreSpecs.push({
              id,
              title: genre,
              isCustomGenre: isCustom,
              genreName: genre,
              aspectRatio: CardAspectRatio.PORTRAIT,
            });
            this.rowsData.set(id, items);
          }
        }
      }

      this.isLoadingCatalog = false;

      const heroItem = this.pickHeroFallback();
      if (heroItem && this.showcase && !this.showcase.highlightedItem) {
        this.showcase.setFallbackItem(heroItem);
        this.showcase.setHighlightedItem(heroItem);
      }

      const hadFocus = Boolean(document.activeElement && this.container?.contains(document.activeElement));
      this.renderRows(hadFocus);

      if (!hadFocus) {
        const rowsContainer = this.container?.querySelector('#home-rows-container');
        if (rowsContainer) focusFirstIn(rowsContainer);
      }
    } catch (err) {
      this.isLoadingCatalog = false;
      if (this.isDestroyed || !this.container) return;
      const rowsContainer = this.container.querySelector('#home-rows-container');
      if (rowsContainer) {
        rowsContainer.innerHTML = '';
        const errEl = renderErrorState({
          title: 'Could not load your Home screen',
          detail: (err && err.message) || 'Check your connection to the server and try again.',
          onRetry: () => {
            rowsContainer.innerHTML = '';
            rowsContainer.appendChild(renderHomeSkeleton());
            this.loadAllData();
          },
        });
        rowsContainer.appendChild(errEl);
        focusFirstIn(errEl);
      }
    }
  }

  async refreshWatchRows() {
    if (this.isDestroyed || !this.container) return;
    try {
      const [resume, nextUp, watchlistRaw] = await Promise.all([
        getResumeItems(20).catch(() => null),
        getNextUp(20).catch(() => null),
        getWatchlistItems(40).catch(() => null),
      ]);
      if (this.isDestroyed) return;

      let changed = false;
      const idsOf = (arr) => (arr || []).map((i) => `${i.Id}:${i.UserData?.PlaybackPositionTicks || 0}`).join(',');

      if (resume && idsOf(resume) !== idsOf(this.rowsData.get('continue_watching'))) {
        this.rowsData.set('continue_watching', resume);
        changed = true;
      }
      if (nextUp && idsOf(nextUp) !== idsOf(this.rowsData.get('next_up'))) {
        this.rowsData.set('next_up', nextUp);
        changed = true;
      }
      if (watchlistRaw) {
        const enriched = friendsRepository.withAddedBy(watchlistRaw);
        if (idsOf(enriched) !== idsOf(this.rowsData.get('watchlist'))) {
          this.rowsData.set('watchlist', enriched);
          changed = true;
        }
      }

      if (changed && !this.isEditMode) {
        this.renderRows(true);
      }
    } catch (_) {}
  }

  startWatchPolling() {
    this.stopWatchPolling();
    // Auto-refresh Watchlist every 20s and Continue Watching + Next Up every 60s (v1.2.7)
    this.watchlistPollTimer = setInterval(async () => {
      if (this.isDestroyed || !this.container) return;
      try {
        await friendsRepository.refreshAddedBy().catch(() => {});
        const freshWatchlist = await getWatchlistItems(40);
        if (this.isDestroyed) return;
        const enriched = friendsRepository.withAddedBy(freshWatchlist || []);
        const prev = this.rowsData.get('watchlist') || [];
        const prevIds = prev.map((i) => i.Id).join(',');
        const nextIds = enriched.map((i) => i.Id).join(',');
        if (prevIds !== nextIds) {
          this.rowsData.set('watchlist', enriched);
          this.renderRows(true);
        }
      } catch (_) {}
    }, 20000);

    this.watchRowsTimer = setInterval(() => {
      this.refreshWatchRows();
    }, 60000);
  }

  stopWatchPolling() {
    if (this.watchlistPollTimer) {
      clearInterval(this.watchlistPollTimer);
      this.watchlistPollTimer = null;
    }
    if (this.watchRowsTimer) {
      clearInterval(this.watchRowsTimer);
      this.watchRowsTimer = null;
    }
  }

  warmPrimaryRows(continueWatching = [], upNext = []) {
    for (const item of continueWatching) {
      if (item && item.Id) prefetchStreams(item.Id);
    }
    for (const item of upNext.slice(0, 4)) {
      if (item && item.Id) prefetchStreams(item.Id);
    }
  }

  async handleCardFocus(item, cardEl) {
    if (item && item.Id) {
      this.lastFocusedItemId = item.Id;
      const rowEl = cardEl?.closest('[data-row-key]');
      this.lastFocusedRowKey = rowEl ? rowEl.getAttribute('data-row-key') : null;
    }

    if (this.showcase && item) {
      this.showcase.setHighlightedItem(item);
    }

    const viewport = this.container?.querySelector('#home-rows-viewport');
    const rowEl = cardEl?.closest('.jellio-row-container');
    if (viewport && rowEl) {
      const targetTop = Math.max(0, rowEl.offsetTop - 12);
      if (typeof viewport.scrollTo === 'function') {
        viewport.scrollTo({ top: targetTop, behavior: 'smooth' });
      } else {
        viewport.scrollTop = targetTop;
      }
    }

    if (item && item.Id) {
      if (item.Type === 'Series') {
        let epId = this.seriesNextUpCache.get(item.Id);
        if (!epId) {
          try {
            const nextEp = await getSeriesNextUp(item.Id);
            if (nextEp && nextEp.Id) {
              epId = nextEp.Id;
              this.seriesNextUpCache.set(item.Id, epId);
            }
          } catch (_) {}
        }
        if (epId) prefetchStreams(epId);
      } else {
        prefetchStreams(item.Id);
      }
    }
  }

  openStreamPickerForItem(item) {
    if (!item || !item.Id) return;
    const picker = new StreamPickerOverlay({
      item,
      onSelectSource: (source) => {
        if (this.options.onPlayItem) {
          this.saveViewState();
          this.options.onPlayItem(item, source ? source.Id : null);
        }
      },
    });
    picker.show();
  }

  renderRows(preserveFocus = false) {
    if (!this.container) return;
    const rowsContainer = this.container.querySelector('#home-rows-container');
    const editBanner = this.container.querySelector('#home-edit-banner');
    if (!rowsContainer) return;

    const prevFocusedId = preserveFocus
      ? (document.activeElement?.getAttribute('data-item-id') || this.lastFocusedItemId)
      : null;

    if (editBanner) {
      editBanner.style.display = this.isEditMode ? 'flex' : 'none';
    }

    rowsContainer.innerHTML = '';
    const specs = this.getOrderedRowSpecs();

    specs.forEach((spec, idx) => {
      const data = this.rowsData.get(spec.id) || [];
      if (!this.isEditMode && data.length === 0) return;

      if (this.isEditMode) {
        const editRowWrap = document.createElement('div');
        editRowWrap.className = 'jellio-row-container';
        editRowWrap.style.padding = '8px 52px';
        editRowWrap.innerHTML = `
          <div style="display: flex; align-items: center; justify-content: space-between; background: #1A1A1A; border: 1px solid rgba(255,255,255,0.1); border-radius: 12px; padding: 14px 20px;">
            <span style="font-size: 18px; font-weight: 600; color: ${spec.hidden ? '#808080' : '#FFFFFF'};">
              ${spec.title} ${spec.hidden ? '(Hidden)' : ''}
            </span>
            <div style="display: flex; gap: 10px;">
              <button class="jellio-btn" data-focusable="true" data-edit-move="up" data-row-idx="${idx}">Move Up</button>
              <button class="jellio-btn" data-focusable="true" data-edit-move="down" data-row-idx="${idx}">Move Down</button>
              <button class="jellio-btn ${spec.hidden ? '' : 'jellio-btn-primary'}" data-focusable="true" data-edit-toggle="${spec.id}">
                ${spec.hidden ? 'Show Row' : 'Hide Row'}
              </button>
              ${spec.isCustomGenre ? `<button class="jellio-btn jellio-btn-danger" data-focusable="true" data-edit-remove-genre="${spec.genreName}">Delete Genre</button>` : ''}
            </div>
          </div>
        `;

        editRowWrap.querySelector('[data-edit-move="up"]').onclick = () => this.moveRow(idx, -1);
        editRowWrap.querySelector('[data-edit-move="down"]').onclick = () => this.moveRow(idx, 1);
        editRowWrap.querySelector(`[data-edit-toggle="${spec.id}"]`).onclick = () => this.toggleRowVisibility(spec.id);
        const delGenreBtn = editRowWrap.querySelector('[data-edit-remove-genre]');
        if (delGenreBtn) {
          delGenreBtn.onclick = () => this.confirmDeleteCustomGenre(spec.genreName, spec.id);
        }
        rowsContainer.appendChild(editRowWrap);
        return;
      }

      if (spec.isStudioHub) {
        if (typeof renderStudioHubRow === 'function') {
          const hubRow = renderStudioHubRow(data, {
            title: spec.title,
            logoUrl: (serviceName) => getServiceLogoUrl(serviceName),
            onServiceClick: (serviceName) => {
              if (this.options.onServiceSelect) {
                this.saveViewState();
                this.options.onServiceSelect(serviceName);
              }
            },
          });
          rowsContainer.appendChild(hubRow);
        }
        return;
      }

      if (spec.isComingSoon && typeof renderComingSoonRow === 'function') {
        const comingSoonRow = renderComingSoonRow(data, {
          title: spec.title,
          onSelect: (item) => {
            if (this.options.onItemSelect) {
              this.saveViewState();
              this.options.onItemSelect(item);
            }
          },
          onFocus: (item, cardEl) => this.handleCardFocus(item, cardEl),
          onRemoveFromComingSoon: async (item) => {
            await hideFromComingSoon(item.Id || item.ItemId);
            const filtered = data.filter((i) => (i.Id || i.ItemId) !== (item.Id || item.ItemId));
            this.rowsData.set('coming_soon', filtered);
            this.renderRows(true);
          },
        });
        if (comingSoonRow) rowsContainer.appendChild(comingSoonRow);
        return;
      }

      const isWatchRow = spec.id === 'continue_watching' || spec.id === 'next_up';
      const rowEl = renderPosterRow(
        { key: spec.id, title: spec.title, items: data },
        {
          progress: Boolean(spec.progress),
          aspectRatio: spec.aspectRatio || CardAspectRatio.PORTRAIT,
          imageUrl: (item, type, maxWidth) => {
            const tag = item?.ImageTags?.[type] || item?.PrimaryImageTag || item?.BackdropImageTags?.[0] || null;
            return getImageUrl(item?.Id, tag, type, maxWidth);
          },
          userImageUrl: (uid, tag) => getUserImageUrl(uid, tag, 100),
          onSelect: (item) => {
            this.saveViewState();
            if (isWatchRow && this.options.onPlayItem) {
              this.options.onPlayItem(item);
            } else if (this.options.onItemSelect) {
              this.options.onItemSelect(item);
            }
          },
          onStartOver: isWatchRow
            ? (item) => {
                if (this.options.onPlayItem) {
                  this.saveViewState();
                  this.options.onPlayItem(item, null, 0);
                }
              }
            : null,
          onChooseStream: (item) => {
            if (item && item.Type !== 'Series' && item.Type !== 'BoxSet') {
              this.openStreamPickerForItem(item);
            } else if (this.options.onItemSelect) {
              this.saveViewState();
              this.options.onItemSelect(item);
            }
          },
          onGoToDetails: (item) => {
            if (this.options.onItemSelect) {
              this.saveViewState();
              this.options.onItemSelect(item);
            }
          },
          onFocus: (item, cardEl) => this.handleCardFocus(item, cardEl),
          onToggleWatchlist: async (item) => {
            const isFav = Boolean(item?.UserData?.IsFavorite);
            await toggleFavorite(item.Id, !isFav);
            if (!item.UserData) item.UserData = {};
            item.UserData.IsFavorite = !isFav;
            const fresh = await getWatchlistItems(40).catch(() => []);
            this.rowsData.set('watchlist', friendsRepository.withAddedBy(fresh));
            this.renderRows(true);
            showToast(!isFav ? 'Added to Watchlist' : 'Removed from Watchlist', 'info');
          },
          onToggleWatched: async (item) => {
            const isPlayed = Boolean(item?.UserData?.Played);
            await setPlayed(item.Id, !isPlayed);
            if (!item.UserData) item.UserData = {};
            item.UserData.Played = !isPlayed;
            await this.refreshWatchRows();
            this.renderRows(true);
          },
          onAddToFriendWatchlist: (item) => openFriendWatchlistModal(item),
          removeLabel:
            spec.id === 'continue_watching'
              ? 'Remove from Continue Watching'
              : spec.id === 'next_up'
                ? 'Remove Show from Next Up'
                : spec.isCustomGenre
                  ? `Remove "${spec.genreName}" Row`
                  : null,
          onRemoveFromRow:
            spec.id === 'continue_watching'
              ? async (item) => {
                  await clearResumePosition(item.Id);
                  this.rowsData.set(
                    'continue_watching',
                    data.filter((i) => i.Id !== item.Id)
                  );
                  this.renderRows(true);
                }
              : spec.id === 'next_up'
                ? async (item) => {
                    if (item.SeriesId) {
                      await hideSeriesFromNextUp(item.SeriesId);
                    } else {
                      await setPlayed(item.Id, true);
                    }
                    this.rowsData.set(
                      'next_up',
                      data.filter((i) => (item.SeriesId ? i.SeriesId !== item.SeriesId : i.Id !== item.Id))
                    );
                    this.renderRows(true);
                  }
                : spec.isCustomGenre
                  ? () => this.confirmDeleteCustomGenre(spec.genreName, spec.id)
                  : null,
        }
      );
      if (rowEl) rowsContainer.appendChild(rowEl);
    });

    if (prevFocusedId) {
      const target = rowsContainer.querySelector(`[data-item-id="${prevFocusedId}"]`);
      if (target) focusElement(target, { smoothScroll: false });
    }
  }

  confirmDeleteCustomGenre(genreName, rowId) {
    openCardDialog({
      title: `Remove "${genreName}" Row?`,
      actions: [
        {
          label: `Remove "${genreName}"`,
          danger: true,
          onClick: async () => {
            const nextCustom = RecommendationPrefs.getCustomGenres().filter((g) => g !== genreName);
            RecommendationPrefs.setCustomGenres(nextCustom);
            this.dynamicGenreSpecs = this.dynamicGenreSpecs.filter((s) => s.id !== rowId);
            this.rowsData.delete(rowId);
            saveProfileRecommendations(RecommendationPrefs.getSelectedGenres(), nextCustom).catch(() => {});
            this.renderRows(true);
            showToast(`Removed "${genreName}" row`, 'info');
          },
        },
      ],
    });
  }

  moveRow(index, delta) {
    const specs = this.getOrderedRowSpecs();
    const targetIndex = index + delta;
    if (targetIndex < 0 || targetIndex >= specs.length) return;

    const ids = specs.map((s) => s.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(targetIndex, 0, moved);

    HomeRowPreferences.setRowOrder(ids);
    this.renderRows();
  }

  toggleRowVisibility(rowId) {
    const hidden = new Set(HomeRowPreferences.getHiddenRows() || []);
    if (hidden.has(rowId)) {
      hidden.delete(rowId);
    } else {
      hidden.add(rowId);
    }
    HomeRowPreferences.setHiddenRows(Array.from(hidden));
    this.renderRows();
  }

  destroy() {
    this.saveViewState();
    this.isDestroyed = true;
    this.stopWatchPolling();
    if (this.showcase && typeof this.showcase.destroy === 'function') {
      this.showcase.destroy();
      this.showcase = null;
    }
  }
}
