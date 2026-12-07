/**
 * Fullscreen Video Player Screen
 * Port of Jellio-TV PlayerScreen.kt / PlayerViewModel.kt / PlayerSurface.kt:
 * - AVPlay & HTML5 hardware plane transparency (`jellio-playback-mode`)
 * - Client-side SRT/VTT/ASS & AVPlay subtitle renderer with live sync offset & styling
 * - SeekWatch recovery (missed initial seek + spontaneous backward jump restoration)
 * - Accelerated hold-to-seek on LEFT/RIGHT keys
 * - 1-hour PausedTooLong auto-exit + LocalPaused Now Playing handoff
 * - `/Jellio/segments/{id}` + chapter fallback skip prompts + Auto-Skip Intro
 * - BufferWatch auto-switch / failover via `failoverSources.js` & `streamLanguage.js`
 * - Preloaded TMDB + Similar End Screen ("More Like This") + Watchlist Auto-Remove
 * - SideDrawers (Episodes, Streams, Subtitles, Audio + Dialogue Boost, Sleep, Group Watch Reactions)
 * - Single RemoteInputEngine key router via handleRemoteKey(normalizedKey)
 */
import {
  getItem, getPlaybackInfo, getSeasons, getEpisodes, getImageUrl, buildStreamUrl,
  getSimilarItems, getSearchSuggestions, getJellioSegments,
  reportPlaybackStart, reportPlaybackProgress, reportPlaybackStopped,
  toggleFavorite, sendGroupWatchReaction, TICKS_PER_SECOND, TICKS_PER_MS,
} from '../../data/api.js';
import { AvplayAdapter, EngineType, PlayState } from '../../player/avplayAdapter.js';
import { SubtitleRenderer, parseSubtitles } from '../../player/subtitleRenderer.js';
import { PlayerControls } from './playerControls.js';
import { SkipOverlay } from './skipOverlay.js';
import { UpNextOverlay, NEAR_END_THRESHOLD_SECONDS } from './upNextOverlay.js';
import {
  EpisodesPanel, StreamsPanel, SubtitleDrawer, AudioDrawer, SleepDrawer, ReactionDrawer,
} from './sideDrawers.js';
import { PlayerPrefs } from '../../data/prefs.js';
import { nowPlayingManager } from '../../data/nowplaying.js';
import { syncPlayManager } from '../../data/syncplay.js';
import { getSession } from '../../data/session.js';
import { showToast } from '../overlays/toasts.js';
import { Route } from '../router.js';
import {
  mergeSkipSegments, activeSkipSegment, shouldShowUpNextNow, chapterFallbackSegments,
} from '../../runtime/skipSegments.js';
import { computeEpisodeNavState, earlierSeasonIndexes, isSpecialsSeason } from '../../runtime/episodeNav.js';
import {
  loadFailoverSources, planFailover, failoverOutcome, describeFailover,
} from '../../runtime/failoverSources.js';
import { badSourceKind, markBadSource, unmarkBadSource, stoppedTooEarly } from '../../runtime/streamHealth.js';
import { preferredStreamLanguage, selectStreamLanguage } from '../../runtime/streamLanguage.js';
import { isFinished } from '../../runtime/resumeRules.js';
import {
  endRecsQualify, recommendationSourceId, recommendationMediaType, tmdbIdOf,
  chooseRecommendations, shouldExitAfterPause, SeekWatch,
} from '../../runtime/endRecs.js';
import { focusElement, focusFirstIn } from '../../input/spatialNav.js';
import { RemoteKey } from '../../input/remote.js';

const HOLD_SEEK_STEPS_SEC = [10, 20, 30, 60, 120];
const BUFFER_STALL_THRESHOLD_MS = 15000;

export class PlayerScreen {
  constructor(containerOrOptions = {}, maybeOptions = {}) {
    let options = containerOrOptions || {};
    let container = null;
    if (containerOrOptions && typeof containerOrOptions.querySelector === 'function') {
      container = containerOrOptions;
      options = maybeOptions || {};
    }

    this.options = options;
    this.container = container;
    this.itemId = options.itemId || null;
    this.item = options.item || null;
    this.seriesItem = null;
    this.resume = options.resume !== false;
    this.mediaSourceId = options.mediaSourceId || null;
    this.startPositionTicks = options.startPositionTicks != null ? options.startPositionTicks : null;
    this.selectedEdition = options.selectedEdition || null;
    this.router = options.router || null;
    this.onNavigateToDetail = options.onNavigateToDetail || ((id, rec) => {
      if (this.router && id) this.router.push(Route.Detail(id, rec));
    });
    this.onPlayNextItem = options.onPlayNextItem || null;
    this.onExit = options.onExit || (() => {
      if (this.router) this.router.pop();
    });

    this.playbackInfo = null;
    this.mediaSources = [];
    this.activeSource = null;
    this.playSessionId = '';
    this.seasons = [];
    this.episodes = [];
    this.currentEpisodeIndex = -1;
    this.nextEpisode = null;
    this.previousEpisode = null;
    this.recommendations = [];
    this.segments = { Introduction: { Start: 0, End: 0 }, Credits: { Start: 0, End: 0 } };

    this.triedSourceIds = [];
    this.subtitleTracks = [];
    this.audioTracks = [];
    this.activeSubKey = 'off';
    this.activeAudioIdx = 0;

    this.adapter = null;
    this.subtitleRenderer = new SubtitleRenderer();
    this.controls = null;
    this.skipOverlay = null;
    this.upNextOverlay = null;
    this.episodesPanel = null;
    this.streamsPanel = null;
    this.subtitleDrawer = null;
    this.audioDrawer = null;
    this.sleepDrawer = null;
    this.reactionDrawer = null;

    this.seekWatch = new SeekWatch();
    this.pausedSinceMs = 0;
    this.bufferingSinceMs = 0;
    this.bufferSwitchShown = false;
    this.autoSkippedIntro = false;
    this.autoRemovedFromWatchlist = false;
    this.upNextShown = false;
    this.endScreenShown = false;
    this.upNextDismissed = false;

    this.holdSeekCount = 0;
    this.holdSeekLastAt = 0;
    this.sleepTimerHandle = null;
    this.sleepEndOfVideo = false;
    this.sleepMode = 'off';
    this.progressTimer = null;
    this.syncSubs = [];
    this.destroyed = false;

    this._audioCtx = null;
    this._audioGainNode = null;
  }

  async render(container, itemId = null, mediaSourceIdOrOpts = null, startPositionTicks = null) {
    if (container) this.container = container;
    if (itemId) this.itemId = itemId;
    if (mediaSourceIdOrOpts && typeof mediaSourceIdOrOpts === 'object') {
      const playOptions = mediaSourceIdOrOpts;
      if (playOptions.item) this.item = playOptions.item;
      if (playOptions.resume !== undefined) this.resume = playOptions.resume !== false;
      if (playOptions.mediaSourceId) this.mediaSourceId = playOptions.mediaSourceId;
      if (playOptions.startPositionTicks != null) this.startPositionTicks = playOptions.startPositionTicks;
      if (playOptions.selectedEdition) this.selectedEdition = playOptions.selectedEdition;
    } else {
      if (typeof mediaSourceIdOrOpts === 'string') {
        this.mediaSourceId = mediaSourceIdOrOpts;
      }
      if (typeof startPositionTicks === 'number') {
        this.startPositionTicks = startPositionTicks;
      }
    }
    return this.mount();
  }

  async mount() {
    this.destroyed = false;
    this._enablePlaybackMode(true);
    this._buildDom();

    this.adapter = new AvplayAdapter({
      avplayEl: typeof document !== 'undefined' ? document.getElementById('av-player') : null,
      html5El: typeof document !== 'undefined' ? document.getElementById('html5-player') : null,
      mountEl: this.container,
    });

    this.adapter.on('statechange', (state) => this._onAdapterStateChange(state));
    this.adapter.on('timeupdate', (posMs, durMs) => this._onAdapterTimeUpdate(posMs, durMs));
    this.adapter.on('ready', () => {
      if (!this.destroyed && this.adapter) this.adapter.play();
    });
    this.adapter.on('subtitlechange', (text) => {
      if (this.activeSubKey === 'avplay' && this.subtitleRenderer) {
        this.subtitleRenderer.setCues([{ startMs: 0, endMs: 999999999, text: String(text || '') }]);
        this.subtitleRenderer.renderAt(1000);
      }
    });
    this.adapter.on('error', (err) => this._onPlaybackError(err));
    this.adapter.on('ended', () => this._onPlaybackEnded());

    await this._loadItemAndPlay();
  }

  unmount() {
    this.destroyed = true;

    if (this.progressTimer) clearInterval(this.progressTimer);
    if (this.sleepTimerHandle) clearTimeout(this.sleepTimerHandle);
    this.syncSubs.forEach((unsub) => { try { unsub(); } catch (e) {} });
    this.syncSubs = [];

    this._reportStop();
    nowPlayingManager.setLocalPaused(null);

    if (this.controls) this.controls.destroy();
    if (this.skipOverlay) this.skipOverlay.destroy();
    if (this.upNextOverlay) this.upNextOverlay.destroy();
    if (this.subtitleRenderer) this.subtitleRenderer.destroy();
    if (this.adapter) this.adapter.destroy();
    if (this._audioCtx && typeof this._audioCtx.close === 'function') {
      try { this._audioCtx.close(); } catch (e) {}
    }

    this._closeAllDrawers();
    this._enablePlaybackMode(false);
  }

  destroy() {
    this.unmount();
  }

  _enablePlaybackMode(enable) {
    if (typeof document === 'undefined') return;
    if (document.documentElement && document.documentElement.classList) {
      if (enable) document.documentElement.classList.add('jellio-playback-mode');
      else document.documentElement.classList.remove('jellio-playback-mode');
    }
    if (document.body && document.body.classList) {
      if (enable) document.body.classList.add('jellio-playback-mode');
      else document.body.classList.remove('jellio-playback-mode');
    }
  }

  _buildDom() {
    const item = this.item || {};
    const bgId = (item.Type === 'Episode' && item.SeriesId) ? item.SeriesId : this.itemId;
    const bgUrl = bgId ? getImageUrl(bgId, null, 'Backdrop', 1920) : '';

    this.container.innerHTML = `
      <div class="jellio-screen" id="jellio-player-screen-root" style="background:transparent;">
        <div class="jellio-player-loading-backdrop" id="jellio-player-loading" style="background-image:url('${bgUrl}');">
          <div style="position:absolute;inset:0;background:radial-gradient(circle, rgba(0,0,0,0.45), rgba(0,0,0,0.88));display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;">
            <div class="jellio-spinner"></div>
            <div id="jellio-player-loading-text" style="font-size:15px;color:#fff;font-weight:600;">Preparing stream...</div>
          </div>
        </div>
        <div id="player-buffer-switch-banner" style="display:none;position:absolute;top:28px;left:50%;transform:translateX(-50%);background:rgba(16,18,22,0.94);border:1px solid rgba(255,255,255,0.2);padding:12px 20px;border-radius:14px;z-index:45;align-items:center;gap:14px;">
          <span style="font-size:14px;color:#fff;">Stream appears to be stalling.</span>
          <button type="button" class="jellio-btn jellio-btn-primary" data-focusable="true" id="player-buffer-switch-btn" style="padding:8px 16px;">Switch Stream</button>
          <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" id="player-buffer-dismiss-btn" style="padding:8px 14px;">Keep Waiting</button>
        </div>
        <div id="player-controls-host"></div>
        <div id="player-skip-host"></div>
        <div id="player-upnext-host"></div>
        <div id="player-drawer-host"></div>
      </div>
    `;

    this.controls = new PlayerControls(this.container.querySelector('#player-controls-host'), {
      onPlayPause: () => this.togglePlayPause(),
      onSeekDelta: (sec) => this.seekDelta(sec),
      onSeekTo: (ms) => this.seekToMs(ms),
      onPreviousEpisode: () => this._playAdjacentEpisode(this.previousEpisode),
      onNextEpisode: () => this._playAdjacentEpisode(this.nextEpisode),
      onOpenEpisodes: () => this._openEpisodesDrawer(),
      onOpenStreams: () => this._openStreamsDrawer(),
      onOpenSubtitles: () => this._openSubtitlesDrawer(),
      onOpenAudio: () => this._openAudioDrawer(),
      onOpenSleep: () => this._openSleepDrawer(),
      onOpenReactions: () => this._openReactionDrawer(),
      onBack: () => this._exitPlayer(),
    });

    this.skipOverlay = new SkipOverlay({
      parentEl: this.container.querySelector('#player-skip-host'),
      onSkip: (targetSec) => {
        this.seekToMs(Math.round(targetSec * 1000));
        this.skipOverlay.dismiss();
      },
    });

    this.upNextOverlay = new UpNextOverlay({
      parentEl: this.container.querySelector('#player-upnext-host'),
      onPlayNext: (ep) => this._playAdjacentEpisode(ep),
      onReplay: () => {
        this.endScreenShown = false;
        this.upNextShown = false;
        this.seekToMs(0);
        if (this.adapter) this.adapter.play();
      },
      onBack: () => this._exitPlayer(),
      onDismiss: () => {
        this.upNextDismissed = true;
      },
      onSelectRecommendation: (rec) => {
        if (rec && rec.Id) {
          this.onNavigateToDetail(rec.Id, rec);
        }
      },
    });

    const drawerHost = this.container.querySelector('#player-drawer-host');
    this.episodesPanel = new EpisodesPanel({
      parentEl: drawerHost,
      onSelectEpisode: (id, ep) => {
        const target = ep || this.episodes.find((x) => x.Id === id);
        if (target) this._playAdjacentEpisode(target);
      },
      onSwitchSeason: (sid) => this._switchDrawerSeason(sid),
      onClose: () => this._restoreFocusAfterDrawer(),
    });
    this.streamsPanel = new StreamsPanel({
      parentEl: drawerHost,
      onSelectSource: (src) => this._switchStreamSource(src),
      onClose: () => this._restoreFocusAfterDrawer(),
    });
    this.subtitleDrawer = new SubtitleDrawer({
      parentEl: drawerHost,
      onSelectTrack: (key) => this._selectSubtitleTrack(key),
      onStyleChange: (style) => {
        if (this.subtitleRenderer) {
          this.subtitleRenderer.setStyle(style);
          this.subtitleRenderer.renderAt(this.adapter ? this.adapter.currentTimeMs : 0);
        }
      },
      onOffsetChange: (offsetMs) => {
        if (this.subtitleRenderer) {
          this.subtitleRenderer.setOffsetMs(offsetMs);
          this.subtitleRenderer.renderAt(this.adapter ? this.adapter.currentTimeMs : 0);
        }
      },
      onClose: () => this._restoreFocusAfterDrawer(),
    });
    this.audioDrawer = new AudioDrawer({
      parentEl: drawerHost,
      onSelectTrack: (idx) => this._selectAudioTrack(idx),
      onBoostChange: (enabled) => this._applyDialogueBoost(enabled),
      onDelayChange: () => {},
      onClose: () => this._restoreFocusAfterDrawer(),
    });
    this.sleepDrawer = new SleepDrawer({
      parentEl: drawerHost,
      onSelectOption: (opt) => this._setSleepTimer(opt),
      onClose: () => this._restoreFocusAfterDrawer(),
    });
    this.reactionDrawer = new ReactionDrawer({
      parentEl: drawerHost,
      onSendReaction: async (emoji) => {
        try {
          if (syncPlayManager.group && syncPlayManager.group.GroupId) {
            await sendGroupWatchReaction(syncPlayManager.group.GroupId, emoji);
          }
          showToast(`Sent ${emoji}`, 'info', 1800);
        } catch (err) {
          showToast('Failed to send reaction', 'error');
        }
      },
      onClose: () => this._restoreFocusAfterDrawer(),
    });

    const swBtn = this.container.querySelector('#player-buffer-switch-btn');
    const swDismiss = this.container.querySelector('#player-buffer-dismiss-btn');
    if (swBtn) {
      swBtn.addEventListener('click', () => {
        this._hideBufferBanner();
        this._attemptFailover('stalled buffering');
      });
    }
    if (swDismiss) {
      swDismiss.addEventListener('click', () => {
        this._hideBufferBanner();
        this.bufferingSinceMs = 0;
      });
    }
  }

  async _loadItemAndPlay() {
    try {
      if (!this.item || !this.item.MediaSources) {
        this.item = await getItem(this.itemId);
      }
      if (this.destroyed) return;

      const loadingEl = this.container.querySelector('#jellio-player-loading');
      if (loadingEl && this.item) {
        const bgId = this.item.SeriesId || this.item.Id;
        loadingEl.style.backgroundImage = `url('${getImageUrl(bgId, null, 'Backdrop', 1920)}')`;
      }

      if (this.item && this.item.Type === 'Episode' && this.item.SeriesId) {
        this._loadEpisodeNeighborsAndSeries();
      } else {
        this._preloadEndRecommendations();
      }

      this._loadSkipSegments();

      this.playbackInfo = await getPlaybackInfo(this.itemId);
      if (this.destroyed) return;

      this.playSessionId = (this.playbackInfo && this.playbackInfo.PlaySessionId) || '';
      this.mediaSources = (this.playbackInfo && this.playbackInfo.MediaSources) || (this.item && this.item.MediaSources) || [];

      if (this.mediaSources.length === 0) {
        this._showLoadingText('No playable media streams found.');
        showToast('No playable streams found', 'error');
        return;
      }

      let chosen = null;
      if (this.mediaSourceId) {
        chosen = this.mediaSources.find((s) => s.Id === this.mediaSourceId);
      }
      if (!chosen) {
        const lang = preferredStreamLanguage(
          PlayerPrefs.getAudioLanguage(),
          null
        );
        const ordered = lang ? selectStreamLanguage(this.mediaSources, lang) : this.mediaSources;
        chosen = ordered.find((s) => !badSourceKind(this.itemId, s)) || ordered[0] || this.mediaSources[0];
      }

      this._bindSyncPlayEvents();
      const initialTicks = this.startPositionTicks != null
        ? this.startPositionTicks
        : (this.resume ? ((this.item.UserData && this.item.UserData.PlaybackPositionTicks) || 0) : 0);
      await this._startSource(chosen, initialTicks);
    } catch (err) {
      if (this.destroyed) return;
      this._showLoadingText('Failed to start playback');
      showToast((err && err.message) || 'Failed to load stream', 'error');
    }
  }

  async _startSource(source, startTicks = 0) {
    if (!source || this.destroyed) return;
    this.activeSource = source;
    if (source.Id && !this.triedSourceIds.includes(source.Id)) {
      this.triedSourceIds.push(source.Id);
    }

    const streamUrl = buildStreamUrl(this.itemId, source, {
      directPlay: true,
      startPositionTicks: startTicks,
      playSessionId: this.playSessionId,
    });

    const startMs = Math.max(0, Math.round((Number(startTicks) || 0) / TICKS_PER_MS));
    if (startMs > 0) {
      this.seekWatch.recordSeek(startTicks);
    }

    this._prepareTrackLists(source);
    this._updateControlsMeta();

    const loadingText = this.container.querySelector('#jellio-player-loading-text');
    if (loadingText) loadingText.textContent = source.Name || 'Starting playback...';

    this.adapter.loadStream(streamUrl, startMs, {
      mimeType: source.Container === 'm3u8' || streamUrl.includes('.m3u8') ? 'application/x-mpegURL' : 'video/mp4',
      prebufferEnabled: PlayerPrefs.getPrebuffer(),
    });

    this.subtitleRenderer.setStyle(PlayerPrefs.getSubtitleStyle());
    this.subtitleRenderer.setOffsetMs(PlayerPrefs.getSubtitleOffsetMs(this.itemId));
    if (this.activeSubKey !== 'off') {
      await this._selectSubtitleTrack(this.activeSubKey);
    }
    this._applyDialogueBoost(PlayerPrefs.getDialogueBoost());

    reportPlaybackStart(this.itemId, source.Id, startTicks).catch(() => {});

    if (this.progressTimer) clearInterval(this.progressTimer);
    this.progressTimer = setInterval(() => this._tickProgressReport(), 10000);
  }

  _prepareTrackLists(source) {
    const streams = (source && source.MediaStreams) || [];
    this.audioTracks = streams
      .filter((s) => s.Type === 'Audio')
      .map((s, idx) => ({
        index: s.Index != null ? s.Index : idx,
        label: [s.DisplayTitle || s.Title || `Audio ${idx + 1}`, s.Language, s.Codec].filter(Boolean).join(' - '),
        language: s.Language || '',
      }));

    this.subtitleTracks = streams
      .filter((s) => s.Type === 'Subtitle')
      .map((s, idx) => ({
        key: s.IsExternal || s.DeliveryUrl ? `ext:${s.Index}` : `emb:${s.Index != null ? s.Index : idx}`,
        index: s.Index != null ? s.Index : idx,
        label: [s.DisplayTitle || s.Title || `Subtitle ${idx + 1}`, s.Language].filter(Boolean).join(' - '),
        language: s.Language || '',
        codec: s.Codec || '',
        deliveryUrl: s.DeliveryUrl || '',
      }));

    const prefSub = PlayerPrefs.getSubtitleLanguage();
    if (prefSub && prefSub !== 'off' && this.subtitleTracks.length > 0) {
      const match = this.subtitleTracks.find((t) => String(t.language).toLowerCase().startsWith(prefSub.toLowerCase()));
      this.activeSubKey = match ? match.key : 'off';
    } else {
      this.activeSubKey = 'off';
    }
  }

  async _selectSubtitleTrack(key) {
    this.activeSubKey = key;
    if (key === 'off') {
      this.subtitleRenderer.setEnabled(false);
      this.subtitleRenderer.setCues([]);
      if (this.adapter && this.adapter.engineType === EngineType.AVPLAY) {
        try { this.adapter.selectSubtitleTrack(-1); } catch (e) {}
      }
      return;
    }

    const tr = this.subtitleTracks.find((t) => t.key === key);
    if (!tr) return;

    this.subtitleRenderer.setEnabled(true);
    if (tr.deliveryUrl) {
      const session = getSession();
      const base = session ? session.serverAddress : '';
      const url = tr.deliveryUrl.startsWith('http') ? tr.deliveryUrl : `${base}${tr.deliveryUrl}`;
      try {
        const res = await fetch(url);
        if (res.ok) {
          const text = await res.text();
          const cues = parseSubtitles(text, tr.codec);
          this.subtitleRenderer.setCues(cues);
          this.subtitleRenderer.renderAt(this.adapter ? this.adapter.currentTimeMs : 0);
          return;
        }
      } catch (err) {
        showToast('Failed to load subtitle track', 'warning');
      }
    }

    if (this.adapter && typeof this.adapter.selectSubtitleTrack === 'function') {
      this.adapter.selectSubtitleTrack(tr.index);
    }
  }

  _selectAudioTrack(idx) {
    this.activeAudioIdx = idx;
    if (this.adapter && typeof this.adapter.selectAudioTrack === 'function') {
      this.adapter.selectAudioTrack(idx);
    }
  }

  _applyDialogueBoost(enabled) {
    try {
      const html5 = typeof document !== 'undefined' ? document.getElementById('html5-player') : null;
      if (!html5 || typeof window === 'undefined') return;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!this._audioCtx) {
        this._audioCtx = new AudioCtx();
        const src = this._audioCtx.createMediaElementSource(html5);
        this._audioGainNode = this._audioCtx.createGain();
        src.connect(this._audioGainNode);
        this._audioGainNode.connect(this._audioCtx.destination);
      }
      this._audioGainNode.gain.value = enabled ? 1.8 : 1.0;
    } catch (e) {}
  }

  async _loadEpisodeNeighborsAndSeries() {
    try {
      const seriesId = this.item.SeriesId;
      this.seriesItem = await getItem(seriesId).catch(() => null);
      this.seasons = await getSeasons(seriesId).catch(() => []);
      if (this.destroyed) return;

      const seasonIdx = this.seasons.findIndex((s) => s.Id === this.item.SeasonId);
      const activeSeason = this.seasons[seasonIdx] || this.seasons[0];
      if (activeSeason) {
        this.episodes = await getEpisodes(seriesId, activeSeason.Id).catch(() => []);
        this.currentEpisodeIndex = this.episodes.findIndex((ep) => ep.Id === this.item.Id);

        if (this.currentEpisodeIndex !== -1) {
          if (this.currentEpisodeIndex + 1 < this.episodes.length) {
            this.nextEpisode = this.episodes[this.currentEpisodeIndex + 1];
          } else if (seasonIdx !== -1 && seasonIdx + 1 < this.seasons.length) {
            const nextSeasonEps = await getEpisodes(seriesId, this.seasons[seasonIdx + 1].Id).catch(() => []);
            if (nextSeasonEps.length > 0 && !isSpecialsSeason(this.seasons[seasonIdx + 1])) {
              this.nextEpisode = nextSeasonEps[0];
            }
          }

          if (this.currentEpisodeIndex > 0) {
            this.previousEpisode = this.episodes[this.currentEpisodeIndex - 1];
          } else if (seasonIdx > 0) {
            const earlier = earlierSeasonIndexes(this.seasons.map(isSpecialsSeason), seasonIdx);
            for (const ei of earlier) {
              const prevEps = await getEpisodes(seriesId, this.seasons[ei].Id).catch(() => []);
              if (prevEps.length > 0) {
                this.previousEpisode = prevEps[prevEps.length - 1];
                break;
              }
            }
          }
        }
      }

      this._updateControlsMeta();
      await this._preloadEndRecommendations();
    } catch (e) {}
  }

  async _preloadEndRecommendations() {
    const hasNext = !!this.nextEpisode;
    if (!endRecsQualify(this.item, hasNext)) return;
    try {
      const recSourceId = recommendationSourceId(this.item);
      const tmdbId = tmdbIdOf(this.item, this.seriesItem);
      const mediaType = recommendationMediaType(this.item);

      const [tmdbRes, similarRes] = await Promise.all([
        tmdbId ? getSearchSuggestions(this.item.SeriesName || this.item.Name || '', {
          tmdbId,
          mediaType,
          enableVirtual: false,
        }).catch(() => null) : Promise.resolve(null),
        recSourceId ? getSimilarItems(recSourceId, 16).catch(() => []) : Promise.resolve([]),
      ]);

      if (this.destroyed) return;
      const tmdbItems = (tmdbRes && (tmdbRes.Suggestions || tmdbRes.Items)) || [];
      this.recommendations = chooseRecommendations({
        tmdbItems,
        jellyfinSimilar: similarRes || [],
        currentItem: this.item,
      });
    } catch (e) {}
  }

  async _loadSkipSegments() {
    try {
      const runtimeTicks = (this.item && (this.item.RunTimeTicks || this.item.RuntimeTicks)) || 0;
      const runtimeSec = runtimeTicks / TICKS_PER_SECOND;
      const chapterFallback = chapterFallbackSegments((this.item && this.item.Chapters) || [], runtimeTicks, TICKS_PER_SECOND);
      if (chapterFallback) {
        this.segments = mergeSkipSegments(this.segments, chapterFallback, runtimeSec);
      }
      const serverSeg = await getJellioSegments(this.itemId);
      if (serverSeg && !this.destroyed) {
        this.segments = mergeSkipSegments(serverSeg, this.segments, runtimeSec);
      }
    } catch (e) {}
  }

  _updateControlsMeta() {
    if (!this.controls || !this.item) return;
    const isEp = this.item.Type === 'Episode';
    const epTag = isEp && this.item.IndexNumber != null
      ? `S${this.item.ParentIndexNumber || 1}:E${this.item.IndexNumber}`
      : '';
    const navState = computeEpisodeNavState({
      isEpisode: isEp,
      blockedInGroup: !!syncPlayManager.group,
      hasPrevious: !!this.previousEpisode,
      hasNext: !!this.nextEpisode,
    });

    this.controls.update({
      title: isEp ? (this.item.SeriesName || this.item.Name) : (this.item.Name || ''),
      subtitle: isEp ? [epTag, this.item.Name].filter(Boolean).join(' - ') : (this.item.ProductionYear ? String(this.item.ProductionYear) : ''),
      overview: this.item.Overview || '',
      isEpisode: isEp,
      hasPrev: navState.showPrevious,
      hasNext: navState.showNext,
      groupWatchActive: !!syncPlayManager.group,
    });
  }

  _onAdapterStateChange(state) {
    const loadingEl = this.container.querySelector('#jellio-player-loading');
    if (state === PlayState.PLAYING) {
      if (loadingEl) loadingEl.classList.add('hidden');
      this.pausedSinceMs = 0;
      this.bufferingSinceMs = 0;
      this._hideBufferBanner();
      if (this.activeSource) unmarkBadSource(this.itemId, this.activeSource);
      nowPlayingManager.setLocalPaused(null);
      if (this.controls) {
        this.controls.update({ paused: false });
        if (this.controls.visible) this.controls.resetAutoHide();
      }
    } else if (state === PlayState.PAUSED) {
      this.pausedSinceMs = this.pausedSinceMs || Date.now();
      this.bufferingSinceMs = 0;
      nowPlayingManager.setLocalPaused(this.item);
      if (this.controls) {
        this.controls.update({ paused: true });
        this.controls.show(false);
      }
    } else if (state === PlayState.BUFFERING) {
      this.bufferingSinceMs = this.bufferingSinceMs || Date.now();
      if (loadingEl) loadingEl.classList.remove('hidden');
    }
  }

  _onAdapterTimeUpdate(posMs, durMs) {
    if (this.destroyed) return;
    const durToUse = durMs > 0
      ? durMs
      : Math.round(((this.item && (this.item.RunTimeTicks || this.item.RuntimeTicks)) || 0) / TICKS_PER_MS);
    const posTicks = Math.round(posMs * TICKS_PER_MS);
    const durTicks = Math.round(durToUse * TICKS_PER_MS);

    if (this.pausedSinceMs > 0 && shouldExitAfterPause(this.pausedSinceMs)) {
      showToast('Playback exited after 1 hour paused', 'info');
      this._exitPlayer();
      return;
    }

    if (this.bufferingSinceMs > 0 && !this.bufferSwitchShown && PlayerPrefs.getBufferSwitch()) {
      if (Date.now() - this.bufferingSinceMs >= BUFFER_STALL_THRESHOLD_MS && this.mediaSources.length > 1) {
        this.bufferSwitchShown = true;
        this._showBufferBanner();
      }
    }

    const swRes = this.seekWatch.observePosition(posTicks, false);
    if (swRes.action === 'retry-seek' || swRes.action === 'recover-jump') {
      const targetMs = Math.round(swRes.targetTicks / TICKS_PER_MS);
      if (this.adapter) this.adapter.seek(targetMs);
    }

    if (this.subtitleRenderer && this.activeSubKey !== 'avplay') {
      this.subtitleRenderer.renderAt(posMs);
    }

    if (this.controls) {
      this.controls.updateProgress(posMs, durToUse, 0);
    }

    if (!this.autoRemovedFromWatchlist && PlayerPrefs.getRemoveFromWatchlistAfterWatching() && isFinished({ RunTimeTicks: durTicks, UserData: { PlaybackPositionTicks: posTicks } })) {
      this.autoRemovedFromWatchlist = true;
      toggleFavorite(this.itemId, false).catch(() => {});
    }

    const posSec = posMs / 1000;
    const durSec = durToUse / 1000;
    const seg = activeSkipSegment(this.segments, posSec);
    if (seg) {
      if (seg.kind === 'intro' && !this.autoSkippedIntro && PlayerPrefs.getAutoSkipIntro()) {
        this.autoSkippedIntro = true;
        showToast('Skipped Intro', 'info', 2000);
        this.seekToMs(Math.round(seg.target * 1000));
        this.skipOverlay.dismiss();
      } else {
        this.skipOverlay.show(seg);
      }
    } else if (this.skipOverlay && this.skipOverlay.activeSegment) {
      this.skipOverlay.dismiss();
    }

    if (!this.upNextShown && !this.upNextDismissed && this.nextEpisode) {
      const inCredits = shouldShowUpNextNow(this.segments, posSec, durSec);
      const nearEnd = durSec > 60 && durSec - posSec <= NEAR_END_THRESHOLD_SECONDS;
      if (inCredits || nearEnd) {
        this.upNextShown = true;
        this.upNextOverlay.showUpNext(this.nextEpisode);
      }
    }
  }

  _onPlaybackError(err) {
    if (this.destroyed) return;
    if (this.activeSource) {
      markBadSource(this.itemId, this.activeSource, { soft: false });
    }
    this._attemptFailover((err && err.message) || 'playback error');
  }

  _onPlaybackEnded() {
    if (this.destroyed) return;
    const curMs = this.adapter ? this.adapter.currentTimeMs : 0;
    const expectedSec = ((this.item && (this.item.RunTimeTicks || this.item.RuntimeTicks)) || 0) / TICKS_PER_SECOND;
    if (this.activeSource && stoppedTooEarly(curMs / 1000, expectedSec)) {
      markBadSource(this.itemId, this.activeSource, { soft: true });
      this._attemptFailover('ended prematurely (placeholder clip)');
      return;
    }

    if (this.sleepEndOfVideo) {
      this._exitPlayer();
      return;
    }

    if (PlayerPrefs.getRemoveFromWatchlistAfterWatching() && !this.autoRemovedFromWatchlist) {
      this.autoRemovedFromWatchlist = true;
      toggleFavorite(this.itemId, false).catch(() => {});
    }

    if (!this.endScreenShown) {
      this.endScreenShown = true;
      if (this.nextEpisode || endRecsQualify(this.item, !!this.nextEpisode)) {
        this.upNextOverlay.showEndScreen(this.item, this.nextEpisode, this.recommendations);
      } else {
        this._exitPlayer();
      }
    }
  }

  async _attemptFailover(reason) {
    const lang = preferredStreamLanguage(PlayerPrefs.getAudioLanguage(), null);
    const loaded = await loadFailoverSources({
      lastList: () => (this.mediaSources.length ? { sources: this.mediaSources, at: Date.now() } : null),
      fetchSources: async () => {
        const info = await getPlaybackInfo(this.itemId);
        return (info && info.MediaSources) || [];
      },
      skipRecent: true,
    });
    if (this.destroyed) return;

    const sources = loaded.sources || this.mediaSources;
    const plan = planFailover(sources, this.triedSourceIds, {
      isBad: (src) => badSourceKind(this.itemId, src),
      byLanguage: (list) => (lang ? selectStreamLanguage(list, lang) : list),
    });
    void describeFailover(plan);
    const outcome = failoverOutcome(loaded, plan);

    if (outcome.action === 'navigate') {
      const nextSrc = sources.find((s) => s.Id === outcome.sourceId);
      if (nextSrc) {
        showToast('Switching to backup stream...', 'info', 2500);
        const curTicks = Math.round(((this.adapter && this.adapter.currentTimeMs) || 0) * TICKS_PER_MS);
        await this._startSource(nextSrc, curTicks);
        return;
      }
    }

    this._showLoadingText(`Playback failed (${reason}). No backup streams remaining.`);
    showToast('Stream failed and no backups left', 'error');
  }

  togglePlayPause() {
    if (!this.adapter) return;
    if (this.adapter.state === PlayState.PAUSED) {
      this.adapter.play();
      if (syncPlayManager.group) syncPlayManager.requestUnpause().catch(() => {});
    } else {
      this.adapter.pause();
      if (syncPlayManager.group) syncPlayManager.requestPause().catch(() => {});
    }
  }

  seekDelta(deltaSeconds) {
    if (!this.adapter) return;
    const targetMs = Math.max(0, (this.adapter.currentTimeMs || 0) + Math.round(deltaSeconds * 1000));
    this.controls && this.controls.flashSeek(deltaSeconds);
    this.seekToMs(targetMs);
  }

  seekToMs(targetMs) {
    if (!this.adapter) return;
    const clamped = Math.max(0, Math.round(targetMs));
    this.seekWatch.recordSeek(Math.round(clamped * TICKS_PER_MS));
    this.adapter.seek(clamped);
    if (syncPlayManager.group) syncPlayManager.requestSeek(Math.round(clamped * TICKS_PER_MS)).catch(() => {});
  }

  _handleHoldSeek(dirSign) {
    const now = Date.now();
    if (now - this.holdSeekLastAt < 450) {
      this.holdSeekCount = Math.min(HOLD_SEEK_STEPS_SEC.length - 1, this.holdSeekCount + 1);
    } else {
      this.holdSeekCount = 0;
    }
    this.holdSeekLastAt = now;
    const step = HOLD_SEEK_STEPS_SEC[this.holdSeekCount] || 10;
    this.seekDelta(dirSign * step);
  }

  _playAdjacentEpisode(ep) {
    if (!ep || !ep.Id) return;
    if (this.onPlayNextItem) {
      this.onPlayNextItem(ep);
    } else if (this.router) {
      this.router.replace(Route.Player(ep.Id, null, null));
    }
  }

  _openEpisodesDrawer() {
    this._closeAllDrawers();
    this.episodesPanel.show({
      episodes: this.episodes,
      seasons: this.seasons,
      currentSeasonId: this.item && this.item.SeasonId,
      currentEpisodeId: this.itemId,
    });
  }

  async _switchDrawerSeason(seasonId) {
    const seriesId = this.item && this.item.SeriesId;
    if (!seriesId || !seasonId) return;
    const eps = await getEpisodes(seriesId, seasonId).catch(() => []);
    this.episodesPanel.show({
      episodes: eps,
      seasons: this.seasons,
      currentSeasonId: seasonId,
      currentEpisodeId: this.itemId,
    });
  }

  _openStreamsDrawer() {
    this._closeAllDrawers();
    this.streamsPanel.show({
      sources: this.mediaSources,
      currentSourceId: this.activeSource && this.activeSource.Id,
    });
  }

  async _switchStreamSource(src) {
    if (!src) return;
    const posTicks = Math.round(((this.adapter && this.adapter.currentTimeMs) || 0) * TICKS_PER_MS);
    await this._startSource(src, posTicks);
  }

  _openSubtitlesDrawer() {
    this._closeAllDrawers();
    this.subtitleDrawer.show({
      itemId: this.itemId,
      tracks: this.subtitleTracks,
      activeTrackKey: this.activeSubKey,
    });
  }

  _openAudioDrawer() {
    this._closeAllDrawers();
    this.audioDrawer.show({
      tracks: this.audioTracks,
      activeIndex: this.activeAudioIdx,
    });
  }

  _openSleepDrawer() {
    this._closeAllDrawers();
    this.sleepDrawer.show(this.sleepMode);
  }

  _openReactionDrawer() {
    this._closeAllDrawers();
    this.reactionDrawer.show();
  }

  _setSleepTimer(opt) {
    if (this.sleepTimerHandle) {
      clearTimeout(this.sleepTimerHandle);
      this.sleepTimerHandle = null;
    }
    this.sleepEndOfVideo = false;
    this.sleepMode = opt.id;
    if (opt.id === 'off') {
      this.controls && this.controls.update({ sleepLabel: '' });
      showToast('Sleep timer turned off', 'info');
      return;
    }
    if (opt.id === 'end') {
      this.sleepEndOfVideo = true;
      this.controls && this.controls.update({ sleepLabel: 'Sleep: End' });
      showToast('Sleep timer set to end of video', 'info');
      return;
    }
    const mins = opt.minutes;
    this.controls && this.controls.update({ sleepLabel: `Sleep: ${mins}m` });
    showToast(`Sleep timer: ${mins} minutes`, 'info');
    this.sleepTimerHandle = setTimeout(() => {
      this._exitPlayer();
    }, mins * 60 * 1000);
  }

  _anyDrawerOpen() {
    return (
      (this.episodesPanel && this.episodesPanel.visible) ||
      (this.streamsPanel && this.streamsPanel.visible) ||
      (this.subtitleDrawer && this.subtitleDrawer.visible) ||
      (this.audioDrawer && this.audioDrawer.visible) ||
      (this.sleepDrawer && this.sleepDrawer.visible) ||
      (this.reactionDrawer && this.reactionDrawer.visible)
    );
  }

  _closeAllDrawers() {
    if (this.episodesPanel) this.episodesPanel.close(false);
    if (this.streamsPanel) this.streamsPanel.close(false);
    if (this.subtitleDrawer) this.subtitleDrawer.close(false);
    if (this.audioDrawer) this.audioDrawer.close(false);
    if (this.sleepDrawer) this.sleepDrawer.close(false);
    if (this.reactionDrawer) this.reactionDrawer.close(false);
  }

  _restoreFocusAfterDrawer() {
    if (this.controls && this.controls.visible) {
      focusFirstIn(this.container.querySelector('#jellio-hud-root'));
    }
  }

  _showBufferBanner() {
    const el = this.container.querySelector('#player-buffer-switch-banner');
    if (el) {
      el.style.display = 'flex';
      focusFirstIn(el);
    }
  }

  _hideBufferBanner() {
    const el = this.container.querySelector('#player-buffer-switch-banner');
    if (el) el.style.display = 'none';
  }

  _showLoadingText(txt) {
    const loadingEl = this.container.querySelector('#jellio-player-loading');
    const txtEl = this.container.querySelector('#jellio-player-loading-text');
    if (loadingEl) loadingEl.classList.remove('hidden');
    if (txtEl) txtEl.textContent = txt;
  }

  _bindSyncPlayEvents() {
    const unsubEvt = syncPlayManager.subscribeEvents((evt) => {
      if (evt && evt.type === 'reaction' && evt.emoji) {
        showToast(`${evt.username || 'Friend'} reacted ${evt.emoji}`, 'info', 2500);
      }
    });
    this.syncSubs.push(unsubEvt);
  }

  _tickProgressReport() {
    if (!this.adapter || !this.activeSource) return;
    const posTicks = Math.round((this.adapter.currentTimeMs || 0) * TICKS_PER_MS);
    reportPlaybackProgress(
      this.itemId,
      this.activeSource.Id,
      posTicks,
      this.adapter.state === PlayState.PAUSED
    ).catch(() => {});
  }

  _reportStop() {
    if (!this.activeSource) return;
    const posTicks = Math.round(((this.adapter && this.adapter.currentTimeMs) || 0) * TICKS_PER_MS);
    reportPlaybackStopped(this.itemId, this.activeSource.Id, posTicks).catch(() => {});
  }

  _exitPlayer() {
    this.onExit();
  }

  handleRemoteKey(normalizedKey) {
    if (this.destroyed) return false;
    if (this._anyDrawerOpen()) return false;
    if (this.skipOverlay && this.skipOverlay.handleKey(normalizedKey)) return true;
    if (this.upNextOverlay && this.upNextOverlay.visible) return false;

    if (normalizedKey === RemoteKey.BACK) {
      if (this.controls && this.controls.visible) {
        this.controls.hide();
      } else {
        this._exitPlayer();
      }
      return true;
    }

    if (normalizedKey === RemoteKey.PLAY_PAUSE) {
      this.togglePlayPause();
      return true;
    }
    if (normalizedKey === RemoteKey.PLAY) {
      this.adapter && this.adapter.play();
      return true;
    }
    if (normalizedKey === RemoteKey.PAUSE) {
      this.adapter && this.adapter.pause();
      return true;
    }
    if (normalizedKey === RemoteKey.STOP) {
      this._exitPlayer();
      return true;
    }
    if (normalizedKey === RemoteKey.REWIND) {
      this.controls && this.controls.show();
      this._handleHoldSeek(-1);
      return true;
    }
    if (normalizedKey === RemoteKey.FAST_FORWARD) {
      this.controls && this.controls.show();
      this._handleHoldSeek(1);
      return true;
    }
    if (normalizedKey === RemoteKey.TRACK_PREV && this.previousEpisode) {
      this._playAdjacentEpisode(this.previousEpisode);
      return true;
    }
    if (normalizedKey === RemoteKey.TRACK_NEXT && this.nextEpisode) {
      this._playAdjacentEpisode(this.nextEpisode);
      return true;
    }
    if (normalizedKey === RemoteKey.CAPTION) {
      this._openSubtitlesDrawer();
      return true;
    }
    if (normalizedKey === RemoteKey.GUIDE && this.episodes.length > 0) {
      this._openEpisodesDrawer();
      return true;
    }
    if (normalizedKey === RemoteKey.INFO) {
      if (this.controls.visible) {
        this.controls.hide();
      } else {
        this.controls.show();
        const pp = this.container.querySelector('#hud-btn-playpause');
        if (pp) focusElement(pp);
      }
      return true;
    }

    if (this.controls && !this.controls.visible) {
      if (normalizedKey === RemoteKey.LEFT) {
        this._handleHoldSeek(-1);
        return true;
      }
      if (normalizedKey === RemoteKey.RIGHT) {
        this._handleHoldSeek(1);
        return true;
      }
      if (
        normalizedKey === RemoteKey.ENTER ||
        normalizedKey === RemoteKey.UP ||
        normalizedKey === RemoteKey.DOWN
      ) {
        this.controls.show();
        const pp = this.container.querySelector('#hud-btn-playpause');
        if (pp) focusElement(pp);
        return true;
      }
    } else if (this.controls) {
      this.controls.resetAutoHide();
    }

    return false;
  }
}
