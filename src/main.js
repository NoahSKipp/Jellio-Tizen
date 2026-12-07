import { RemoteInputEngine, RemoteKey } from './input/remote.js';
import {
  initSpatialNav,
  moveFocus,
  getCurrentFocused,
  popFocusTrap,
  Direction,
} from './input/spatialNav.js';
import { router, Route, RouteName, isImmersive } from './ui/router.js';
import { SidebarNav } from './ui/nav/sidebar.js';
import { TopBar } from './ui/nav/topBar.js';
import { QuickHubDrawer } from './ui/quickhub/quickHubDrawer.js';
import { AccountSwitcherOverlay } from './ui/overlays/accountSwitcher.js';
import { ChangelogPopup } from './ui/overlays/changelogPopup.js';
import { OnboardingOverlay } from './ui/overlays/onboardingOverlay.js';
import { StreamPickerOverlay } from './ui/overlays/streamPicker.js';
import { showToast, showAnnouncementToast, showServerOverlay } from './ui/overlays/toasts.js';
import { seasonalCanvas } from './ui/seasonal/seasonalCanvas.js';
import { DisplayPreferences, QuickHubPrefs, ChangelogPrefs, OnboardingPrefs } from './data/prefs.js';
import { getSession, clearSession, defaultSessionGuard, LoginHandoff } from './data/session.js';
import {
  checkSavedSession,
  getLibraryNavEntries,
  getUserImageUrl,
  getPlaybackInfo,
  getWarmSources,
  getJellioConfig,
  getJellioNotifications,
  getPendingOverlays,
  getPendingSounds,
  ackPendingOverlay,
  ackPendingSound,
  searchItems,
  updateLanguagePreferences,
} from './data/api.js';
import { nowPlayingManager, remoteControlManager } from './data/nowplaying.js';
import { friendsRepository } from './data/friends.js';
import { syncPlayManager } from './data/syncplay.js';
import { CURRENT_CHANGELOG } from './ui/changelog/changelog.js';

import { LoginScreen } from './ui/screens/login.js';
import { HomeScreen, clearSavedHomeViewState } from './ui/screens/home.js';
import { DetailScreen } from './ui/screens/detail.js';
import { PersonScreen } from './ui/screens/person.js';
import { LibraryScreen } from './ui/screens/library.js';
import { ServiceScreen } from './ui/screens/service.js';
import { ProfileScreen } from './ui/screens/profile.js';
import { SearchScreen } from './ui/screens/search.js';
import { FeedScreen } from './ui/screens/feed.js';
import { LiveTvScreen } from './ui/screens/liveTv.js';
import { SettingsScreen } from './ui/screens/settings.js';
import { PlayerScreen } from './ui/player/playerScreen.js';
import { LivePlayerScreen } from './ui/player/livePlayerScreen.js';

function delayMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class JellioTizenApp {
  constructor() {
    this.router = router;
    this.activeScreen = null;
    this.activePlayerScreen = null;
    this.isAuthenticated = false;
    this.cachedLiveChannels = [];
    this.serverPollTimer = null;
    this.libraryRetryTimer = null;
    this.lastOverlayId = 0;
    this.lastSoundId = 0;

    this.sidebar = new SidebarNav({
      router: this.router,
      onOpenAccountSwitcher: () => this.openAccountSwitcher(),
    });

    this.topBar = new TopBar({
      router: this.router,
      onOpenQuickHub: () => this.toggleQuickHub(),
      onOpenNotifications: () => this.toggleQuickHub('notifications'),
    });

    this.quickHub = new QuickHubDrawer({
      router: this.router,
      onClose: () => {
        this.inputEngine.isQuickHubOpen = false;
      },
      onHandoff: (sess) => {
        const item = sess && (sess.NowPlayingItem || sess.Item);
        if (item && item.Id) {
          const posTicks =
            (sess.PlayState && sess.PlayState.PositionTicks) ||
            sess.PositionTicks ||
            null;
          this.router.push(Route.Player(item.Id, null, posTicks));
        }
      },
      onResumeLocal: () => {
        const paused = nowPlayingManager.localPaused;
        if (paused && paused.itemId) {
          this.router.push(Route.Player(paused.itemId, null, paused.positionTicks || 0));
        }
      },
      onDismissLocal: () => {
        nowPlayingManager.setLocalPaused(null);
      },
      onNotificationsChanged: () => {
        this.pollNotificationsAndServerEvents();
      },
    });

    this.inputEngine = new RemoteInputEngine({
      onNavigate: (dirKey) => this.handleNavigation(dirKey),
      onSelect: () => this.handleSelect(),
      onLongSelect: () => this.handleLongSelect(),
      onBack: () => this.handleBack(),
      onPlayPause: (k) => this.handleMediaKey(k),
      onStop: () => this.handleMediaKey(RemoteKey.STOP),
      onFastForward: () => this.handleMediaKey(RemoteKey.FAST_FORWARD),
      onRewind: () => this.handleMediaKey(RemoteKey.REWIND),
      onChannelUp: () => this.handleMediaKey(RemoteKey.CHANNEL_UP),
      onChannelDown: () => this.handleMediaKey(RemoteKey.CHANNEL_DOWN),
      onInfo: () => this.handleMediaKey(RemoteKey.INFO),
      onCaption: () => this.handleMediaKey(RemoteKey.CAPTION),
      onGuide: () => this.handleMediaKey(RemoteKey.GUIDE),
      onTrackPrev: () => this.handleMediaKey(RemoteKey.TRACK_PREV),
      onTrackNext: () => this.handleMediaKey(RemoteKey.TRACK_NEXT),
      onColorKey: (k) => this.handleColorKey(k),
      onQuickHub: () => this.toggleQuickHub(),
    });
  }

  async init() {
    this.applyDisplayPreferences();
    this.syncQuickHubGate();
    seasonalCanvas.attach();
    this.mountAppShell();

    initSpatialNav();
    this.inputEngine.attach(window);
    this.bindBackgroundManagers();

    const minSplashPromise = delayMs(350);
    const session = getSession();
    let shouldLogin = true;

    if (session && session.accessToken && session.serverAddress && session.userId) {
      const checkOutcome = await Promise.race([
        checkSavedSession(session).catch(() => ({ status: 'unreachable' })),
        delayMs(1200).then(() => ({ status: 'timeout' })),
      ]);
      if (checkOutcome && checkOutcome.status === 'expired') {
        clearSession();
        shouldLogin = true;
      } else {
        shouldLogin = false;
      }
    }

    await minSplashPromise;

    if (shouldLogin) {
      this.renderLoginGate();
    } else {
      await this.onAuthenticated(session);
    }

    this.dismissBootSplash();
  }

  dismissBootSplash() {
    if (typeof document === 'undefined') return;
    const splash = document.getElementById('jellio-boot-splash');
    if (!splash) return;
    if (splash.classList) splash.classList.add('jellio-boot-splash-hidden');
    setTimeout(() => {
      if (splash.parentNode) splash.remove();
    }, 350);
  }

  applyDisplayPreferences() {
    if (typeof document === 'undefined' || !document.documentElement) return;
    const root = document.documentElement;
    const overscan = DisplayPreferences.getOverscanPercent();
    const scalePct = DisplayPreferences.getInterfaceScalePercent();
    const scale = (scalePct / 100).toFixed(2);
    const overscanPx = Math.round(overscan * 10);

    root.style.setProperty('--jellio-overscan-x', `${overscanPx}px`);
    root.style.setProperty('--jellio-overscan-y', `${overscanPx}px`);
    root.style.setProperty('--jellio-ui-scale', `${scale}`);

    const reduceMotion =
      DisplayPreferences.getReduceMotion() ||
      DisplayPreferences.getMotionPreference() === 'reduced';
    if (root.classList) {
      if (reduceMotion) root.classList.add('jellio-reduce-motion');
      else root.classList.remove('jellio-reduce-motion');
    }

    if (this.topBar) {
      this.topBar.updateClock();
      this.topBar.refreshPillDom();
    }
    if (typeof seasonalCanvas.refreshLoop === 'function') {
      seasonalCanvas.refreshLoop();
    }
  }

  syncQuickHubGate() {
    if (this.inputEngine && this.inputEngine.quickHubGate && typeof this.inputEngine.quickHubGate.setConfig === 'function') {
      this.inputEngine.quickHubGate.setConfig(QuickHubPrefs.getAll());
    }
  }

  mountAppShell() {
    const appRoot = document.getElementById('jellio-app-root');
    if (!appRoot) return;

    appRoot.innerHTML = '';

    // Mount collapsible SidebarNav overlay
    const sidebarEl = this.sidebar.render();
    appRoot.appendChild(sidebarEl);

    // Mount global TopBar inside overscan frame
    const frameHost = document.getElementById('jellio-overscan-frame') || appRoot;
    this.topBar.mount(frameHost);
    if (this.topBar.container) {
      this.topBar.container.style.display = 'none';
    }

    // Mount main screen container
    const mainScreen = document.createElement('main');
    mainScreen.className = 'jellio-screen';
    mainScreen.setAttribute('data-focus-group', 'screen');
    mainScreen.id = 'jellio-main-screen';

    // Content container where active screen renders
    const content = document.createElement('div');
    content.className = 'jellio-screen-scroll';
    content.setAttribute('data-scroll-orientation', 'vertical');
    content.id = 'jellio-screen-content';

    mainScreen.appendChild(content);
    appRoot.appendChild(mainScreen);

    // Subscribe to router navigation changes
    this.router.subscribe((route) => {
      if (!getSession()) {
        this.renderLoginGate();
        return;
      }
      this.sidebar.render();
      this.renderScreen(route);
    });
  }

  bindBackgroundManagers() {
    nowPlayingManager.subscribeSessions((sessions) => {
      this.quickHub.updateData({
        sessions,
        localPaused: nowPlayingManager.localPaused,
      });
      if (this.topBar) {
        this.topBar.setSessions(sessions);
      }
    });

    nowPlayingManager.subscribeLocalPaused((localPaused) => {
      this.quickHub.updateData({
        sessions: nowPlayingManager.sessions,
        localPaused,
      });
      if (this.topBar) {
        this.topBar.setSessions(nowPlayingManager.sessions);
      }
    });

    friendsRepository.subscribe((snapshot, available) => {
      this.quickHub.setFriendsAvailable(available);
      const incoming = snapshot && Array.isArray(snapshot.Incoming)
        ? snapshot.Incoming
        : [];
      const friends = snapshot && Array.isArray(snapshot.Friends)
        ? snapshot.Friends
        : [];
      this.sidebar.setIncomingFriendRequests(incoming.length);
      this.quickHub.updateData({
        friends,
        incomingRequests: incoming,
      });
    });

    remoteControlManager.onPlay((cmd) => {
      if (cmd && cmd.itemId) {
        this.router.push(Route.Player(cmd.itemId, cmd.mediaSourceId, cmd.startPositionTicks || 0));
      }
    });

    const prevOnExpired = defaultSessionGuard.onExpired;
    defaultSessionGuard.onExpired = (expired) => {
      if (typeof prevOnExpired === 'function') {
        prevOnExpired.call(defaultSessionGuard, expired);
      }
      if (expired && expired.userName) {
        LoginHandoff.set(expired.userName, 'Session expired. Please sign in again.');
      }
      this.handleLogout('Session expired. Please sign in again.');
    };
  }

  async onAuthenticated(session = getSession()) {
    if (!session) {
      this.renderLoginGate();
      return;
    }

    this.isAuthenticated = true;

    if (this.sidebar.container) {
      this.sidebar.container.style.display = 'flex';
    }
    const avatarUrl = getUserImageUrl(session.userId, session.avatarTag || null);
    this.sidebar.setUserAvatar(avatarUrl);
    this.sidebar.render();

    this.loadSidebarLibraries(session, 0);

    nowPlayingManager.startPolling(session);
    syncPlayManager.start(session);
    remoteControlManager.reportCapabilities().catch(() => {});
    friendsRepository.list(true).catch(() => {});
    getJellioConfig().then((cfg) => seasonalCanvas.applyConfig(cfg)).catch(() => {});

    this.startServerPolling();

    this.renderScreen(this.router.getCurrentRoute());
    this.checkFirstRunOverlays(session);
  }

  startServerPolling() {
    this.stopServerPolling();
    this.pollNotificationsAndServerEvents();
    this.serverPollTimer = setInterval(() => {
      this.pollNotificationsAndServerEvents();
    }, 30000);
  }

  stopServerPolling() {
    if (this.serverPollTimer) {
      clearInterval(this.serverPollTimer);
      this.serverPollTimer = null;
    }
    if (this.libraryRetryTimer) {
      clearTimeout(this.libraryRetryTimer);
      this.libraryRetryTimer = null;
    }
  }

  async pollNotificationsAndServerEvents() {
    if (!this.isAuthenticated || !getSession()) return;

    try {
      const [notifs, overlays, sounds] = await Promise.all([
        getJellioNotifications().catch(() => null),
        getPendingOverlays(this.lastOverlayId).catch(() => []),
        getPendingSounds(this.lastSoundId).catch(() => []),
      ]);

      if (Array.isArray(notifs)) {
        this.quickHub.updateData({ notifications: notifs });
        const unread = notifs.filter((n) => !n.Read).length;
        if (unread > 0) {
          this.topBar.showNotificationPill(unread, 4500);
        } else {
          this.topBar.notificationCount = 0;
          this.topBar.refreshPillDom();
        }
      }

      if (Array.isArray(overlays)) {
        overlays.forEach((ov) => {
          if (!ov) return;
          const id = Number(ov.Id) || 0;
          if (id > this.lastOverlayId) this.lastOverlayId = id;
          showServerOverlay(ov);
          if (ov.Id != null) ackPendingOverlay(ov.Id).catch(() => {});
        });
      }

      if (Array.isArray(sounds)) {
        sounds.forEach((snd) => {
          if (!snd) return;
          const id = Number(snd.Id) || 0;
          if (id > this.lastSoundId) this.lastSoundId = id;
          const url = snd.Url || snd.SoundUrl;
          if (url && typeof Audio !== 'undefined') {
            try {
              const audio = new Audio(url);
              const p = audio.play();
              if (p && typeof p.catch === 'function') p.catch(() => {});
            } catch (_) {}
          }
          if (snd.Id != null) ackPendingSound(snd.Id).catch(() => {});
        });
      }
    } catch (_) {}
  }

  async loadSidebarLibraries(session, attempt = 0) {
    const delays = [1000, 2000, 4000];
    try {
      const libs = await getLibraryNavEntries(session.userId);
      if (Array.isArray(libs) && libs.length > 0) {
        this.sidebar.setLibraries(libs);
      }
    } catch (err) {
      if (attempt < delays.length && this.isAuthenticated) {
        this.libraryRetryTimer = setTimeout(() => {
          this.loadSidebarLibraries(session, attempt + 1);
        }, delays[attempt]);
      } else {
        console.warn('Failed to load library navigation entries:', err);
      }
    }
  }

  destroyActiveScreens() {
    if (this.activePlayerScreen) {
      if (typeof this.activePlayerScreen.destroy === 'function') {
        this.activePlayerScreen.destroy();
      }
      this.activePlayerScreen = null;
    }
    if (this.activeScreen) {
      if (typeof this.activeScreen.destroy === 'function') {
        this.activeScreen.destroy();
      }
      this.activeScreen = null;
    }
  }

  renderLoginGate() {
    this.isAuthenticated = false;
    this.destroyActiveScreens();
    this.stopServerPolling();
    nowPlayingManager.stopPolling();
    syncPlayManager.stop();
    seasonalCanvas.setPaused(true);

    const mainScreen = document.getElementById('jellio-main-screen');
    const content = document.getElementById('jellio-screen-content');
    if (!content) return;

    if (this.sidebar.container) {
      this.sidebar.container.style.display = 'none';
    }
    if (this.topBar.container) {
      this.topBar.container.style.display = 'none';
    }
    if (mainScreen) {
      mainScreen.classList.add('jellio-screen-full');
    }

    content.innerHTML = '';
    const loginScreen = new LoginScreen({
      onLoginSuccess: (sess) => {
        if (mainScreen) {
          mainScreen.classList.remove('jellio-screen-full');
        }
        this.router.switchTab(Route.Home());
        this.onAuthenticated(sess || getSession());
      },
    });
    this.activeScreen = loginScreen;
    loginScreen.render(content);
  }

  renderScreen(route) {
    const mainScreen = document.getElementById('jellio-main-screen');
    const content = document.getElementById('jellio-screen-content');
    if (!content) return;

    if (!getSession()) {
      this.renderLoginGate();
      return;
    }

    const immersive = isImmersive(route);
    seasonalCanvas.setPaused(immersive);

    if (this.sidebar.container) {
      this.sidebar.container.style.display = immersive ? 'none' : 'flex';
    }
    if (this.topBar.container) {
      this.topBar.container.style.display = immersive ? 'none' : 'flex';
    }
    if (mainScreen) {
      if (immersive) {
        mainScreen.classList.add('jellio-screen-full');
      } else {
        mainScreen.classList.remove('jellio-screen-full');
      }
    }

    this.destroyActiveScreens();
    content.innerHTML = '';

    // 1. Live TV Player
    if (route.name === RouteName.LIVE_PLAYER) {
      this.activePlayerScreen = new LivePlayerScreen({
        channels: this.cachedLiveChannels,
        onExit: () => this.router.pop(),
      });
      this.activePlayerScreen.render(content, route.channelId, this.cachedLiveChannels);
      return;
    }

    // 2. VOD Player
    if (route.name === RouteName.PLAYER) {
      this.activePlayerScreen = new PlayerScreen({
        router: this.router,
        itemId: route.itemId,
        mediaSourceId: route.mediaSourceId || null,
        startPositionTicks: route.startPositionTicks,
        resume: route.startPositionTicks == null,
        onExit: () => this.router.pop(),
        onNavigateToDetail: (id) => this.router.push(Route.Detail(id)),
        onPlayNextItem: (ep) => this.router.replace(Route.Player(ep.Id)),
      });
      this.activePlayerScreen.render(
        content,
        route.itemId,
        route.mediaSourceId || null,
        route.startPositionTicks
      );
      return;
    }

    // 3. Home Screen
    if (route.name === RouteName.HOME) {
      const homeScreen = new HomeScreen({
        editMode: Boolean(route.editMode),
        router: this.router,
        onOpenQuickHub: () => this.toggleQuickHub(),
        onServiceSelect: (serviceName) => this.router.push(Route.Service(serviceName)),
        onItemSelect: (item) => this.navigateToItem(item),
        onPlayItem: (item) => this.playItem(item),
      });
      this.activeScreen = homeScreen;
      homeScreen.render(content);
      return;
    }

    // 4. Item Detail Screen
    if (route.name === RouteName.DETAIL) {
      const detailScreen = new DetailScreen({
        router: this.router,
        itemId: route.itemId,
        onPlay: (target, opts) => this.playItem(target, opts),
        onChooseStream: (target) => this.openStreamPicker(target),
        onPlayTrailer: (trailer) => this.playTrailer(trailer),
        onNavigateToPerson: (personId) => this.router.push(Route.Person(personId)),
        onNavigateToDetail: (itemId) => this.router.push(Route.Detail(itemId)),
        onBack: () => this.router.pop(),
      });
      this.activeScreen = detailScreen;
      detailScreen.render(content, route.itemId);
      return;
    }

    // 5. Person Screen
    if (route.name === RouteName.PERSON) {
      const personScreen = new PersonScreen({
        personId: route.personId,
        onNavigateToItem: (idOrTitle) => this.navigateToCredit(idOrTitle),
      });
      this.activeScreen = personScreen;
      personScreen.render(content, route.personId);
      return;
    }

    // 6. Library Tab Screen
    if (route.name === RouteName.LIBRARY_TAB) {
      const libraryScreen = new LibraryScreen({
        libraryId: route.libraryId,
        libraryName: route.libraryName || 'Library',
        collectionType: route.collectionType,
        onItemSelect: (item) => this.navigateToItem(item),
      });
      this.activeScreen = libraryScreen;
      libraryScreen.render(content, route.libraryId);
      return;
    }

    // 7. Streaming Service Hub Screen
    if (route.name === RouteName.SERVICE) {
      const svcName = route.serviceName || 'Netflix';
      const serviceScreen = new ServiceScreen({
        serviceName: svcName,
        onItemSelect: (item) => this.navigateToItem(item),
      });
      this.activeScreen = serviceScreen;
      serviceScreen.render(content, svcName);
      return;
    }

    // 8. User Profile Screen
    if (route.name === RouteName.PROFILE) {
      const profileScreen = new ProfileScreen({
        userId: route.userId,
        onFriendSelect: (uid) => this.router.push(Route.Profile(uid)),
        onItemSelect: (item) => this.navigateToItem(item),
      });
      this.activeScreen = profileScreen;
      profileScreen.render(content, route.userId);
      return;
    }

    // 9. Search Screen
    if (route.name === RouteName.SEARCH) {
      const searchScreen = new SearchScreen({
        onItemSelect: (item) => this.navigateToItem(item),
        onPersonSelect: (personId) => this.router.push(Route.Person(personId)),
      });
      this.activeScreen = searchScreen;
      searchScreen.render(content);
      return;
    }

    // 10. Activity Feed Screen
    if (route.name === RouteName.FEED) {
      const feedScreen = new FeedScreen({
        onItemSelect: (item) => this.navigateToItem(item),
        onUserSelect: (userId) => this.router.push(Route.Profile(userId)),
      });
      this.activeScreen = feedScreen;
      feedScreen.render(content);
      return;
    }

    // 11. Live TV & EPG Guide Screen
    if (route.name === RouteName.LIVE_TV) {
      const liveTvScreen = new LiveTvScreen({
        onChannelsLoaded: (list) => {
          if (Array.isArray(list)) this.cachedLiveChannels = list;
        },
        onChannelSelect: (channel) => {
          if (channel && channel.Id) {
            this.router.push(Route.LivePlayer(channel.Id));
          }
        },
      });
      this.activeScreen = liveTvScreen;
      liveTvScreen.render(content);
      return;
    }

    // 12. Settings Screen
    if (route.name === RouteName.SETTINGS) {
      const settingsScreen = new SettingsScreen({
        onCustomizeHome: () => {
          this.router.switchTab(Route.Home(true));
        },
        onDisplayChanged: () => {
          this.applyDisplayPreferences();
        },
        onQuickHubChanged: () => {
          this.syncQuickHubGate();
        },
        onSwitchAccount: () => {
          this.openAccountSwitcher();
        },
        onToast: (msg) => {
          this.applyDisplayPreferences();
          showAnnouncementToast(msg);
        },
        onLogout: () => this.handleLogout(),
      });
      this.activeScreen = settingsScreen;
      settingsScreen.render(content);
      return;
    }

    // Fallback to Home
    this.router.switchTab(Route.Home());
  }

  navigateToItem(item) {
    if (!item) return;
    const itemId = item.Id || item.ItemId;
    if (itemId) {
      this.router.push(Route.Detail(itemId));
    }
  }

  async navigateToCredit(idOrTitle) {
    if (!idOrTitle) return;
    const raw = String(idOrTitle).trim();
    if (/^[0-9a-fA-F-]{32,36}$/.test(raw)) {
      this.router.push(Route.Detail(raw));
      return;
    }
    try {
      const matches = await searchItems(raw, 5);
      if (Array.isArray(matches) && matches.length > 0 && matches[0].Id) {
        this.router.push(Route.Detail(matches[0].Id));
        return;
      }
    } catch (_) {}
    this.router.switchTab(Route.Search());
  }

  playItem(item, opts = {}) {
    if (!item) return;
    const itemId = item.Id || item.ItemId;
    if (!itemId) return;
    const startPositionTicks =
      opts.startPositionTicks !== undefined
        ? opts.startPositionTicks
        : (opts.resume === false ? 0 : ((item.UserData && item.UserData.PlaybackPositionTicks) || 0));
    const mediaSourceId = opts.mediaSourceId || null;
    this.router.push(Route.Player(itemId, mediaSourceId, startPositionTicks));
  }

  async openStreamPicker(item) {
    if (!item || !item.Id) return;
    try {
      const [playbackInfo, warmSources] = await Promise.all([
        getPlaybackInfo(item.Id).catch(() => null),
        getWarmSources(item.Id).catch(() => null),
      ]);
      const sources = (playbackInfo && playbackInfo.MediaSources) || item.MediaSources || [];
      const picker = new StreamPickerOverlay({
        item,
        sources,
        readyInfo: warmSources,
        onSelect: (selectedSource) => {
          this.playItem(item, {
            mediaSourceId: selectedSource ? selectedSource.Id : null,
          });
        },
      });
      picker.show();
    } catch (err) {
      console.warn('Stream picker fallback to direct playback:', err);
      this.playItem(item);
    }
  }

  playTrailer(trailer) {
    if (!trailer) return;
    const url = trailer.Url || trailer.url;
    if (!url) return;

    if (typeof window !== 'undefined' && window.tizen && window.tizen.application && window.tizen.ApplicationControl) {
      try {
        const appControl = new window.tizen.ApplicationControl(
          'http://tizen.org/appcontrol/operation/view',
          url
        );
        window.tizen.application.launchAppControl(
          appControl,
          null,
          () => showAnnouncementToast('Launching trailer...'),
          () => {
            if (typeof window.open === 'function') window.open(url, '_blank');
          }
        );
        return;
      } catch (_) {}
    }

    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      showAnnouncementToast('Opening trailer...');
      window.open(url, '_blank');
    } else {
      showToast(`Trailer: ${url}`, 'info');
    }
  }

  handleLogout(reason = 'Signed out') {
    this.stopServerPolling();
    syncPlayManager.stop();
    nowPlayingManager.stopPolling();
    clearSession();
    if (reason) showToast(reason);
    this.renderLoginGate();
  }

  checkFirstRunOverlays(session = getSession()) {
    const userId = session ? session.userId : null;
    if (!userId) return;

    if (OnboardingPrefs.shouldShowOnboarding(userId)) {
      const onboarding = new OnboardingOverlay({
        userId,
        onSavePreferences: (audioLang, subLang) => {
          updateLanguagePreferences(userId, audioLang, subLang).catch(() => {});
        },
        onDisplayChanged: () => {
          this.applyDisplayPreferences();
        },
        onQuickHubChanged: () => {
          this.syncQuickHubGate();
        },
        onComplete: () => {
          this.checkChangelog();
        },
      });
      onboarding.show();
    } else {
      this.checkChangelog();
    }
  }

  checkChangelog() {
    if (ChangelogPrefs.shouldShowChangelog(CURRENT_CHANGELOG.version)) {
      const popup = new ChangelogPopup({
        release: CURRENT_CHANGELOG,
      });
      popup.show();
    }
  }

  openAccountSwitcher() {
    const switcher = new AccountSwitcherOverlay({
      router: this.router,
      onSwitchAccount: (nextSess) => {
        clearSavedHomeViewState();
        this.router.switchTab(Route.Home());
        this.onAuthenticated(nextSess || getSession());
      },
      onSignOut: () => {
        this.handleLogout();
      },
    });
    switcher.show();
  }

  handleNavigation(dirKey) {
    if (this.activePlayerScreen && typeof this.activePlayerScreen.handleRemoteKey === 'function') {
      if (this.activePlayerScreen.handleRemoteKey(dirKey)) return;
    }

    let direction = Direction.RIGHT;
    if (dirKey === RemoteKey.UP) direction = Direction.UP;
    else if (dirKey === RemoteKey.DOWN) direction = Direction.DOWN;
    else if (dirKey === RemoteKey.LEFT) direction = Direction.LEFT;
    else if (dirKey === RemoteKey.RIGHT) direction = Direction.RIGHT;

    moveFocus(direction);
  }

  handleSelect() {
    if (this.activePlayerScreen && typeof this.activePlayerScreen.handleRemoteKey === 'function') {
      if (this.activePlayerScreen.handleRemoteKey(RemoteKey.ENTER)) return;
    }

    const focused = getCurrentFocused();
    if (focused) {
      focused.click();
    }
  }

  handleLongSelect() {
    const focused = getCurrentFocused();
    if (focused && typeof focused._triggerCardOptions === 'function') {
      focused._triggerCardOptions();
    }
  }

  handleBack() {
    const overlayRoot = document.getElementById('jellio-overlay-root');
    if (overlayRoot && overlayRoot.children.length > 0) {
      popFocusTrap();
      const last = overlayRoot.lastElementChild;
      if (last) last.remove();
      return;
    }

    if (this.quickHub.isOpen) {
      this.quickHub.close();
      return;
    }

    if (this.activePlayerScreen && typeof this.activePlayerScreen.handleRemoteKey === 'function') {
      const handled = this.activePlayerScreen.handleRemoteKey(RemoteKey.BACK);
      if (handled) return;
    }

    if (this.activeScreen && typeof this.activeScreen.handleBack === 'function') {
      if (this.activeScreen.handleBack()) return;
    }

    const currentRoute = this.router.getCurrentRoute();
    if (currentRoute && currentRoute.name === RouteName.HOME && currentRoute.editMode) {
      this.router.replace(Route.Home(false));
      return;
    }

    if (this.isAuthenticated && this.router.getRouteStack().length === 1 && !isImmersive(currentRoute)) {
      const focused = getCurrentFocused();
      if (focused && this.sidebar.container && !this.sidebar.container.contains(focused)) {
        this.sidebar.focusSelected();
        return;
      }
    }

    this.router.handleBack();
  }

  handleMediaKey(key) {
    if (this.activePlayerScreen && typeof this.activePlayerScreen.handleRemoteKey === 'function') {
      this.activePlayerScreen.handleRemoteKey(key);
    }
  }

  handleColorKey(key) {
    if (this.activePlayerScreen && typeof this.activePlayerScreen.handleRemoteKey === 'function') {
      this.activePlayerScreen.handleRemoteKey(key);
    }
  }

  toggleQuickHub(tab = null) {
    if (!this.isAuthenticated) return;
    if (this.quickHub.isOpen) {
      this.quickHub.close();
    } else {
      this.inputEngine.isQuickHubOpen = true;
      this.quickHub.open(tab);
    }
  }
}

export { JellioTizenApp };

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const app = new JellioTizenApp();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => app.init());
  } else {
    app.init();
  }
}
