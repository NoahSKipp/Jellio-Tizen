/**
 * Settings Screen (Two-Pane 10-Foot Layout)
 * Port of Jellio-TV SettingsScreen.kt (v1.7.0) covering all 7 categories:
 * Account, Playback, Recommendations, Ani-Sync, Remote & Shortcuts, Display, and About.
 */
import {
  DisplayPreferences, PlayerPrefs, QuickHubPrefs, CommunityPrefs,
  RecommendationPrefs, OnboardingPrefs, HomeRowPreferences,
} from '../../data/prefs.js';
import { getSession, clearSession } from '../../data/session.js';
import {
  APP_VERSION, getProfileSettings, setProfilePrivacy, updateLanguagePreferences,
  getAvatarPresets, getAvatarPresetUrl, setUserAvatarFromPreset, getUserImageUrl,
  saveSubtitleStyle, setWatchlistAutoRemove, getGenreCounts, saveProfileRecommendations,
  getAniSyncSettings, updateAniSyncPreferences, connectAniSync, disconnectAniSync,
  testAniSync, syncAniSyncNow, startSimklPin, pollSimklPin,
} from '../../data/api.js';
import { LANGUAGE_OPTIONS } from '../../runtime/languages.js';
import { DISPLAY_LANGUAGES, getDisplayLanguage, setDisplayLanguage, t } from '../../runtime/i18n.js';
import { renderQrSvg } from '../../runtime/qrcode.js';
import { CURRENT_CHANGELOG } from '../changelog/changelog.js';
import { ChangelogPopup } from '../overlays/changelogPopup.js';
import { openOnScreenKeyboard } from '../components/onScreenKeyboard.js';
import { showToast } from '../overlays/toasts.js';
import { focusFirstIn, focusElement, pushFocusTrap, popFocusTrap, getCurrentFocused } from '../../input/spatialNav.js';
import {
  RemoteKey, QuickHubButton, QuickHubTrigger, normalizeKey,
  isBindableCustomKey, describeRemoteKey, isBackKey,
} from '../../input/remote.js';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const SETTINGS_CATEGORIES = [
  { id: 'account', label: 'Account' },
  { id: 'playback', label: 'Playback' },
  { id: 'recommendations', label: 'Recommendations' },
  { id: 'anisync', label: 'Ani-Sync' },
  { id: 'remote', label: 'Remote & Shortcuts' },
  { id: 'display', label: 'Display' },
  { id: 'about', label: 'About' },
];

export class SettingsScreen {
  constructor(options = {}) {
    this.options = options;
    this.container = null;
    this.activeCategory = options.initialCategory || 'display';
    this.profileSettings = null;
    this.aniSyncSettings = null;
    this.genreCounts = [];
    this.selectedAniSyncProvider = 'anilist';
    this.overscanBracketsEl = null;
    this.simklPollTimer = null;
    this.activeModalEl = null;
    this.destroyed = false;
  }

  render(container) {
    this.container = container;
    this.destroyed = false;
    this.container.innerHTML = `
      <div class="jellio-screen" data-focus-group="settings-screen">
        <div class="jellio-settings-layout">
          <div class="jellio-settings-sidebar" id="settings-sidebar" data-focus-group="settings-sidebar"></div>
          <div class="jellio-settings-pane" id="settings-pane" data-focus-group="settings-pane"></div>
        </div>
      </div>
    `;

    this.renderSidebar();
    this.renderCategoryPane(this.activeCategory);
    focusFirstIn(this.container.querySelector('#settings-sidebar'));
  }

  handleBack() {
    if (this.activeModalEl) {
      this._closeModal();
      return true;
    }
    const pane = this.container && this.container.querySelector('#settings-pane');
    const focused = getCurrentFocused();
    if (pane && focused && pane.contains(focused)) {
      this._hideOverscanBrackets();
      const activeNav = this.container.querySelector('#settings-sidebar .jellio-active');
      if (activeNav) {
        focusElement(activeNav);
        return true;
      }
    }
    return false;
  }

  renderSidebar() {
    const sidebar = this.container && this.container.querySelector('#settings-sidebar');
    if (!sidebar) return;
    sidebar.innerHTML = `
      <h2 style="font-size: 22px; font-weight: 800; margin-bottom: 16px; padding-left: 12px; color: var(--jellio-text);">${escapeHtml(t('settings', 'Settings'))}</h2>
    `;

    SETTINGS_CATEGORIES.forEach((cat) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const active = cat.id === this.activeCategory;
      btn.className = `jellio-settings-nav-item ${active ? 'jellio-active jellio-focused' : ''}`;
      btn.setAttribute('data-focusable', 'true');
      btn.setAttribute('data-cat-id', cat.id);
      btn.setAttribute('data-focus-right', '#settings-pane [data-focusable="true"]');
      btn.textContent = cat.label;

      btn.addEventListener('click', () => {
        this.activeCategory = cat.id;
        this._hideOverscanBrackets();
        sidebar.querySelectorAll('.jellio-settings-nav-item').forEach((c) => {
          c.classList.remove('jellio-active');
          c.classList.remove('jellio-focused');
        });
        btn.classList.add('jellio-active');
        btn.classList.add('jellio-focused');
        this.renderCategoryPane(cat.id);
        const firstControl = this.container.querySelector('#settings-pane [data-focusable="true"]');
        if (firstControl) focusElement(firstControl);
      });

      sidebar.appendChild(btn);
    });
  }

  renderCategoryPane(catId) {
    const pane = this.container && this.container.querySelector('#settings-pane');
    if (!pane) return;
    pane.innerHTML = '';

    switch (catId) {
      case 'account':
        this.renderAccountPane(pane);
        break;
      case 'playback':
        this.renderPlaybackPane(pane);
        break;
      case 'recommendations':
        this.renderRecommendationsPane(pane);
        break;
      case 'anisync':
        this.renderAniSyncPane(pane);
        break;
      case 'remote':
        this.renderRemotePane(pane);
        break;
      case 'display':
        this.renderDisplayPane(pane);
        break;
      case 'about':
        this.renderAboutPane(pane);
        break;
    }

    // Bind left return shortcut to active category item for pane controls lacking explicit override
    pane.querySelectorAll('[data-focusable="true"]').forEach((el) => {
      if (!el.getAttribute('data-focus-left')) {
        el.setAttribute('data-focus-left', '#settings-sidebar .jellio-active');
      }
    });
  }

  _addSection(pane, title) {
    const sec = document.createElement('div');
    sec.className = 'jellio-settings-section';
    if (title) {
      const h = document.createElement('div');
      h.className = 'jellio-settings-section-title';
      h.textContent = title;
      sec.appendChild(h);
    }
    pane.appendChild(sec);
    return sec;
  }

  _addToggleRow(section, { label, description = '', checked = false, onToggle }) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'jellio-settings-row';
    row.setAttribute('data-focusable', 'true');
    row.setAttribute('data-focus-left', '#settings-sidebar .jellio-active');
    row.innerHTML = `
      <div style="text-align:left;flex:1;padding-right:16px;">
        <div style="font-size:16px;font-weight:700;color:#fff;">${escapeHtml(label)}</div>
        ${description ? `<div style="font-size:13px;color:var(--jellio-text-secondary);margin-top:3px;">${escapeHtml(description)}</div>` : ''}
      </div>
      <div class="jellio-settings-switch ${checked ? 'on' : ''}">
        <div class="jellio-settings-switch-thumb"></div>
      </div>
    `;
    row.addEventListener('click', () => onToggle());
    section.appendChild(row);
    return row;
  }

  _addButtonRow(section, { label, description = '', valueText = '', onClick, danger = false }) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'jellio-settings-row';
    row.setAttribute('data-focusable', 'true');
    row.setAttribute('data-focus-left', '#settings-sidebar .jellio-active');
    row.innerHTML = `
      <div style="text-align:left;flex:1;padding-right:16px;">
        <div style="font-size:16px;font-weight:700;color:${danger ? '#ff8a80' : '#fff'};">${escapeHtml(label)}</div>
        ${description ? `<div style="font-size:13px;color:var(--jellio-text-secondary);margin-top:3px;">${escapeHtml(description)}</div>` : ''}
      </div>
      ${valueText ? `<span style="font-size:14px;font-weight:700;color:var(--jellio-accent);">${escapeHtml(valueText)}</span>` : ''}
    `;
    row.addEventListener('click', () => onClick());
    section.appendChild(row);
    return row;
  }

  _addChipRow(section, { label, chips = [], activeValue, onSelect }) {
    const wrap = document.createElement('div');
    wrap.style.marginBottom = '16px';
    wrap.innerHTML = `<div style="font-size:15px;font-weight:700;color:#fff;margin-bottom:8px;">${escapeHtml(label)}</div>`;
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;';
    chips.forEach((chip, idx) => {
      const val = typeof chip === 'object' ? chip.value : chip;
      const text = typeof chip === 'object' ? chip.label : String(chip);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `jellio-edition-pill ${val === activeValue ? 'active' : ''}`;
      btn.setAttribute('data-focusable', 'true');
      if (idx === 0) btn.setAttribute('data-focus-left', '#settings-sidebar .jellio-active');
      btn.textContent = text;
      btn.addEventListener('click', () => onSelect(val));
      row.appendChild(btn);
    });
    wrap.appendChild(row);
    section.appendChild(wrap);
  }

  async renderAccountPane(pane) {
    const session = getSession();
    const userId = session && session.userId;
    const avatarUrl = userId ? getUserImageUrl(userId, null, 180) : '';

    const profSec = this._addSection(pane, 'Profile & Server');
    const card = document.createElement('div');
    card.style.cssText = 'display:flex;align-items:center;gap:18px;margin-bottom:16px;';
    card.innerHTML = `
      <div style="width:72px;height:72px;border-radius:50%;overflow:hidden;background:rgba(255,255,255,0.08);display:flex;align-items:center;justify-content:center;font-size:26px;font-weight:800;color:#fff;flex-shrink:0;">
        ${avatarUrl ? `<img src="${avatarUrl}" style="width:100%;height:100%;object-fit:cover;" onerror="this.style.display='none'">` : escapeHtml((session && session.username ? session.username[0] : 'U').toUpperCase())}
      </div>
      <div>
        <div style="font-size:20px;font-weight:800;color:#fff;">${escapeHtml((session && session.username) || 'Not Signed In')}</div>
        <div style="font-size:13px;color:var(--jellio-text-secondary);margin-top:2px;">${escapeHtml((session && session.serverAddress) || '')}</div>
      </div>
    `;
    profSec.appendChild(card);

    this._addButtonRow(profSec, {
      label: 'Change Profile Avatar',
      description: 'Pick a preset avatar from the server gallery',
      valueText: 'Choose',
      onClick: () => this._openAvatarPickerModal(),
    });

    if (!this.profileSettings && session) {
      this.profileSettings = await getProfileSettings().catch(() => ({ IsPrivate: false }));
      if (this.destroyed || this.activeCategory !== 'account') return;
    }

    const isPrivate = !!(this.profileSettings && this.profileSettings.IsPrivate);
    this._addToggleRow(profSec, {
      label: 'Private Profile',
      description: 'Hide your watch history and activity from followers',
      checked: isPrivate,
      onToggle: async () => {
        const next = !isPrivate;
        try {
          await setProfilePrivacy(next);
          this.profileSettings = Object.assign({}, this.profileSettings, { IsPrivate: next });
          showToast(next ? 'Profile is now private' : 'Profile is now public', 'success');
          this.renderCategoryPane('account');
        } catch (err) {
          showToast('Failed to update privacy setting', 'error');
        }
      },
    });

    const authSec = this._addSection(pane, 'Session');
    this._addButtonRow(authSec, {
      label: 'Switch Account',
      description: 'Change to another saved Jellyfin user',
      valueText: 'Accounts',
      onClick: () => {
        if (typeof this.options.onSwitchAccount === 'function') this.options.onSwitchAccount();
      },
    });
    this._addButtonRow(authSec, {
      label: 'Sign Out',
      description: 'Clear current session on this TV',
      danger: true,
      onClick: () => {
        clearSession();
        if (typeof this.options.onLogout === 'function') this.options.onLogout();
      },
    });
  }

  async _openAvatarPickerModal() {
    const presets = await getAvatarPresets().catch(() => []);
    const session = getSession();
    this._openModal({
      title: 'Choose Profile Avatar',
      subtitle: 'Select an avatar preset for your profile.',
      renderBody: (body) => {
        if (!presets.length) {
          body.innerHTML = `<div style="color:var(--jellio-text-secondary);padding:20px 0;">No avatar presets available on this server.</div>`;
          return;
        }
        const grid = document.createElement('div');
        grid.style.cssText = 'display:grid;grid-template-columns:repeat(4,1fr);gap:14px;max-height:50vh;overflow-y:auto;';
        presets.forEach((p) => {
          const id = p.Id || p.id || p;
          const url = getAvatarPresetUrl(id);
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'jellio-btn jellio-btn-secondary';
          btn.setAttribute('data-focusable', 'true');
          btn.style.cssText = 'padding:10px;border-radius:14px;display:flex;flex-direction:column;align-items:center;gap:8px;';
          btn.innerHTML = `<img src="${url}" style="width:76px;height:76px;border-radius:50%;object-fit:cover;" alt=""><span style="font-size:12px;">${escapeHtml(p.Name || id)}</span>`;
          btn.addEventListener('click', async () => {
            try {
              await setUserAvatarFromPreset(session && session.userId, id);
              showToast('Avatar updated', 'success');
              this._closeModal();
              this.renderCategoryPane('account');
            } catch (err) {
              showToast('Failed to set avatar', 'error');
            }
          });
          grid.appendChild(btn);
        });
        body.appendChild(grid);
      },
    });
  }

  renderPlaybackPane(pane) {
    const streamSec = this._addSection(pane, 'Stream Selection & Buffering');
    this._addToggleRow(streamSec, {
      label: 'Prefer Ready Sources',
      description: 'Automatically prioritize already cached / instant streams',
      checked: PlayerPrefs.getPreferReadySources(),
      onToggle: () => {
        PlayerPrefs.setPreferReadySources(!PlayerPrefs.getPreferReadySources());
        this.renderCategoryPane('playback');
      },
    });
    this._addToggleRow(streamSec, {
      label: 'Remember Stream Choice',
      description: 'Reuse the last chosen stream when resuming a title',
      checked: PlayerPrefs.getRememberStreamChoice(),
      onToggle: () => {
        PlayerPrefs.setRememberStreamChoice(!PlayerPrefs.getRememberStreamChoice());
        this.renderCategoryPane('playback');
      },
    });
    this._addToggleRow(streamSec, {
      label: 'Avoid Video Transcodes',
      description: 'Prefer Direct Play streams even if lower bitrate',
      checked: PlayerPrefs.getAvoidVideoTranscodes(),
      onToggle: () => {
        PlayerPrefs.setAvoidVideoTranscodes(!PlayerPrefs.getAvoidVideoTranscodes());
        this.renderCategoryPane('playback');
      },
    });
    this._addToggleRow(streamSec, {
      label: 'Prebuffer Streams',
      description: 'Warm up next stream segments and connections in advance',
      checked: PlayerPrefs.getPrebuffer(),
      onToggle: () => {
        PlayerPrefs.setPrebuffer(!PlayerPrefs.getPrebuffer());
        this.renderCategoryPane('playback');
      },
    });
    this._addToggleRow(streamSec, {
      label: 'Stall Switch Prompt',
      description: 'Offer to switch streams if playback buffers for 15+ seconds',
      checked: PlayerPrefs.getBufferSwitch(),
      onToggle: () => {
        PlayerPrefs.setBufferSwitch(!PlayerPrefs.getBufferSwitch());
        this.renderCategoryPane('playback');
      },
    });

    const expSec = this._addSection(pane, 'Playback Automation');
    this._addToggleRow(expSec, {
      label: 'Auto-Skip Intro',
      description: 'Automatically jump past intro segments when available',
      checked: PlayerPrefs.getAutoSkipIntro(),
      onToggle: () => {
        PlayerPrefs.setAutoSkipIntro(!PlayerPrefs.getAutoSkipIntro());
        this.renderCategoryPane('playback');
      },
    });
    this._addChipRow(expSec, {
      label: 'Up Next Countdown',
      chips: [
        { value: 0, label: 'Off' },
        { value: 5, label: '5s' },
        { value: 10, label: '10s' },
        { value: 15, label: '15s' },
        { value: 20, label: '20s' },
      ],
      activeValue: PlayerPrefs.getUpNextCountdownSeconds(),
      onSelect: (val) => {
        PlayerPrefs.setUpNextCountdownSeconds(val);
        this.renderCategoryPane('playback');
      },
    });
    this._addToggleRow(expSec, {
      label: 'Remove from Watchlist After Watching',
      description: 'Automatically clear finished movies and series from your Watchlist',
      checked: PlayerPrefs.getRemoveFromWatchlistAfterWatching(),
      onToggle: async () => {
        const next = !PlayerPrefs.getRemoveFromWatchlistAfterWatching();
        PlayerPrefs.setRemoveFromWatchlistAfterWatching(next);
        await setWatchlistAutoRemove(next);
        this.renderCategoryPane('playback');
      },
    });

    const audioSec = this._addSection(pane, 'Audio & Sync');
    const delayMs = PlayerPrefs.getAudioDelayMs();
    this._addChipRow(audioSec, {
      label: `Audio Delay Offset (${delayMs} ms)`,
      chips: [
        { value: delayMs - 50, label: '-50ms' },
        { value: 0, label: 'Reset (0ms)' },
        { value: delayMs + 50, label: '+50ms' },
      ],
      activeValue: delayMs,
      onSelect: (val) => {
        PlayerPrefs.setAudioDelayMs(val);
        this.renderCategoryPane('playback');
      },
    });
    this._addToggleRow(audioSec, {
      label: 'Dialogue Boost',
      description: 'Amplify vocal clarity on HTML5 fallback playback',
      checked: PlayerPrefs.getDialogueBoost(),
      onToggle: () => {
        PlayerPrefs.setDialogueBoost(!PlayerPrefs.getDialogueBoost());
        this.renderCategoryPane('playback');
      },
    });
    this._addToggleRow(audioSec, {
      label: 'HDMI Audio Passthrough',
      description: 'Pass AC3/DTS/E-AC3 bitstreams to connected AVR/soundbar',
      checked: PlayerPrefs.getAudioPassthrough(),
      onToggle: () => {
        PlayerPrefs.setAudioPassthrough(!PlayerPrefs.getAudioPassthrough());
        this.renderCategoryPane('playback');
      },
    });

    const subSec = this._addSection(pane, 'Subtitles & Default Languages');
    const style = PlayerPrefs.getSubtitleStyle();
    const persistSub = () => saveSubtitleStyle(PlayerPrefs.getSubtitleStyle()).catch(() => {});

    this._addChipRow(subSec, {
      label: 'Subtitle Size',
      chips: ['small', 'normal', 'large', 'xlarge'],
      activeValue: style.size,
      onSelect: (val) => {
        PlayerPrefs.setSubtitleSize(val);
        persistSub();
        this.renderCategoryPane('playback');
      },
    });
    this._addChipRow(subSec, {
      label: 'Subtitle Color',
      chips: ['white', 'yellow', 'cyan', 'green'],
      activeValue: style.color,
      onSelect: (val) => {
        PlayerPrefs.setSubtitleColor(val);
        persistSub();
        this.renderCategoryPane('playback');
      },
    });
    this._addChipRow(subSec, {
      label: 'Subtitle Edge',
      chips: ['outline', 'shadow', 'none'],
      activeValue: style.edge,
      onSelect: (val) => {
        PlayerPrefs.setSubtitleEdge(val);
        persistSub();
        this.renderCategoryPane('playback');
      },
    });
    this._addChipRow(subSec, {
      label: 'Subtitle Position',
      chips: ['low', 'bottom', 'high'],
      activeValue: style.position,
      onSelect: (val) => {
        PlayerPrefs.setSubtitlePosition(val);
        persistSub();
        this.renderCategoryPane('playback');
      },
    });

    const session = getSession();
    const topLangs = [{ value: '', label: 'Auto' }, ...LANGUAGE_OPTIONS.slice(0, 7).map((l) => ({ value: l.code, label: l.name }))];
    this._addChipRow(subSec, {
      label: 'Preferred Audio Language',
      chips: topLangs,
      activeValue: PlayerPrefs.getAudioLanguage() || '',
      onSelect: (val) => {
        PlayerPrefs.setAudioLanguage(val || null);
        updateLanguagePreferences(session && session.userId, val || '', undefined).catch(() => {});
        this.renderCategoryPane('playback');
      },
    });
    this._addChipRow(subSec, {
      label: 'Preferred Subtitle Language',
      chips: [{ value: 'off', label: 'Off' }, ...topLangs.filter((l) => l.value)],
      activeValue: PlayerPrefs.getSubtitleLanguage() || 'off',
      onSelect: (val) => {
        PlayerPrefs.setSubtitleLanguage(val);
        updateLanguagePreferences(session && session.userId, undefined, val === 'off' ? '' : val).catch(() => {});
        this.renderCategoryPane('playback');
      },
    });
  }

  async renderRecommendationsPane(pane) {
    const recSec = this._addSection(pane, 'Home & Recommendations');
    this._addToggleRow(recSec, {
      label: 'Community Watching Row',
      description: 'Show what others on this server are watching on Home',
      checked: CommunityPrefs.getEnabled(),
      onToggle: () => {
        CommunityPrefs.setEnabled(!CommunityPrefs.getEnabled());
        this.renderCategoryPane('recommendations');
      },
    });

    this._addButtonRow(recSec, {
      label: 'Customize Home Screen Rows',
      description: 'Reorder or hide rows directly on the Home screen',
      valueText: 'Open Editor',
      onClick: () => {
        if (typeof this.options.onCustomizeHome === 'function') this.options.onCustomizeHome();
      },
    });

    this._addButtonRow(recSec, {
      label: 'Reset Home Row Order',
      description: 'Restore default Home row layout and show hidden rows',
      valueText: 'Reset',
      onClick: () => {
        HomeRowPreferences.setRowOrder([]);
        HomeRowPreferences.setHiddenRows([]);
        showToast('Home layout reset to defaults', 'success');
      },
    });

    const genreSec = this._addSection(pane, 'Pinned Custom Genre Rows');
    if (this.genreCounts.length === 0) {
      this.genreCounts = await getGenreCounts().catch(() => []);
      if (this.destroyed || this.activeCategory !== 'recommendations') return;
    }

    const customGenres = RecommendationPrefs.getCustomGenres();
    const candidates = (this.genreCounts || [])
      .map((g) => (typeof g === 'string' ? g : (g.Name || g.Genre || '')))
      .filter(Boolean)
      .slice(0, 12);

    if (candidates.length === 0) {
      const msg = document.createElement('div');
      msg.style.cssText = 'color:var(--jellio-text-secondary);font-size:14px;';
      msg.textContent = customGenres.length ? `Pinned: ${customGenres.join(', ')}` : 'Search for any genre to pin a row to Home.';
      genreSec.appendChild(msg);
    } else {
      const chipWrap = document.createElement('div');
      chipWrap.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;';
      candidates.forEach((g) => {
        const active = customGenres.includes(g);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `jellio-edition-pill ${active ? 'active' : ''}`;
        btn.setAttribute('data-focusable', 'true');
        btn.setAttribute('data-focus-left', '#settings-sidebar .jellio-active');
        btn.textContent = g;
        btn.addEventListener('click', async () => {
          const next = active ? customGenres.filter((x) => x !== g) : [...customGenres, g];
          RecommendationPrefs.setCustomGenres(next);
          await saveProfileRecommendations(RecommendationPrefs.getSelectedGenres(), next).catch(() => {});
          this.renderCategoryPane('recommendations');
        });
        chipWrap.appendChild(btn);
      });
      genreSec.appendChild(chipWrap);
    }
  }

  async renderAniSyncPane(pane) {
    const headSec = this._addSection(pane, 'Ani-Sync Tracker');
    if (!this.aniSyncSettings) {
      const loading = document.createElement('div');
      loading.style.cssText = 'color:var(--jellio-text-secondary);padding:12px 0;';
      loading.textContent = 'Loading Ani-Sync settings...';
      headSec.appendChild(loading);
      this.aniSyncSettings = await getAniSyncSettings();
      if (this.destroyed || this.activeCategory !== 'anisync') return;
      pane.innerHTML = '';
      this.renderAniSyncPane(pane);
      return;
    }

    const s = this.aniSyncSettings || {
      SelectedService: 'anilist',
      Enabled: false,
      SyncAllConnected: false,
      OnlyAnimeItems: true,
      Services: [],
      RecentLogs: [],
    };
    const services = Array.isArray(s.Services) && s.Services.length > 0
      ? s.Services
      : [
          { Id: 'anilist', Name: 'AniList', Connected: false },
          { Id: 'mal', Name: 'MyAnimeList', Connected: false },
          { Id: 'shikimori', Name: 'Shikimori', Connected: false },
          { Id: 'simkl', Name: 'Simkl', Connected: false },
        ];

    this._addToggleRow(headSec, {
      label: 'Enable Ani-Sync',
      description: 'Automatically sync watched episodes and movies',
      checked: !!s.Enabled,
      onToggle: async () => {
        try {
          this.aniSyncSettings = await updateAniSyncPreferences({ Enabled: !s.Enabled });
          this.renderCategoryPane('anisync');
        } catch (err) {
          showToast('Failed to update Ani-Sync', 'error');
        }
      },
    });

    this._addToggleRow(headSec, {
      label: 'Sync All Connected Trackers',
      description: 'Scrobble progress to every connected service instead of only one',
      checked: !!s.SyncAllConnected,
      onToggle: async () => {
        try {
          this.aniSyncSettings = await updateAniSyncPreferences({ SyncAllConnected: !s.SyncAllConnected });
          this.renderCategoryPane('anisync');
        } catch (err) {
          showToast('Failed to update Ani-Sync preferences', 'error');
        }
      },
    });

    this._addToggleRow(headSec, {
      label: 'Only Sync Anime Items',
      description: 'Limit Ani-Sync updates to anime libraries and tags',
      checked: s.OnlyAnimeItems !== false,
      onToggle: async () => {
        try {
          this.aniSyncSettings = await updateAniSyncPreferences({ OnlyAnimeItems: !(s.OnlyAnimeItems !== false) });
          this.renderCategoryPane('anisync');
        } catch (err) {
          showToast('Failed to update Ani-Sync filter', 'error');
        }
      },
    });

    const svcSec = this._addSection(pane, 'Connected Services');
    this._addChipRow(svcSec, {
      label: 'Primary Tracker',
      chips: services.map((sv) => ({ value: sv.Id, label: sv.Name || sv.Id })),
      activeValue: s.SelectedService || this.selectedAniSyncProvider,
      onSelect: async (val) => {
        this.selectedAniSyncProvider = val;
        try {
          this.aniSyncSettings = await updateAniSyncPreferences({ SelectedService: val });
        } catch (e) {}
        this.renderCategoryPane('anisync');
      },
    });

    services.forEach((sv) => {
      const statusTxt = sv.Connected
        ? `Connected${sv.Username ? ` (${sv.Username})` : ''}`
        : 'Not connected';
      this._addButtonRow(svcSec, {
        label: sv.Name || sv.Id,
        description: sv.LastError || statusTxt,
        valueText: sv.Connected ? 'Options' : 'Connect',
        onClick: () => {
          if (sv.Id === 'simkl' && !sv.Connected) {
            this._openSimklPinModal();
          } else if (sv.Connected) {
            this._openConnectedServiceModal(sv);
          } else {
            this._openTokenConnectModal(sv);
          }
        },
      });
    });

    this._addButtonRow(svcSec, {
      label: 'Sync Recent History Now',
      description: 'Push recent watched items to connected trackers',
      valueText: 'Sync Now',
      onClick: async () => {
        try {
          const res = await syncAniSyncNow('recent', s.SelectedService);
          showToast((res && res.Message) || `Synced ${(res && res.SyncedCount) || 0} items`, 'success');
          if (res && res.Settings) this.aniSyncSettings = res.Settings;
          this.renderCategoryPane('anisync');
        } catch (err) {
          showToast('Ani-Sync run failed', 'error');
        }
      },
    });
  }

  async _openSimklPinModal() {
    this._openModal({
      title: 'Simkl Quick TV Login',
      subtitle: 'Scan the QR code or enter the PIN at simkl.com/pin.',
      renderBody: async (body) => {
        body.innerHTML = `<div style="color:var(--jellio-text-secondary);">Requesting Simkl PIN...</div>`;
        try {
          const pin = await startSimklPin();
          if (!this.activeModalEl || !pin || !pin.UserCode) throw new Error('No PIN returned');
          const qrUrl = pin.VerificationUrl || 'https://simkl.com/pin';
          body.innerHTML = `
            <div style="display:flex;gap:24px;align-items:center;margin:12px 0;">
              <div style="background:#fff;padding:10px;border-radius:12px;">${renderQrSvg(qrUrl, 190)}</div>
              <div>
                <div style="font-size:14px;color:var(--jellio-text-secondary);">Code:</div>
                <div style="font-size:34px;font-weight:800;font-family:monospace;color:#fff;letter-spacing:0.16em;">${escapeHtml(pin.UserCode)}</div>
                <div style="font-size:13px;color:var(--jellio-text-tertiary);margin-top:8px;">${escapeHtml(qrUrl)}</div>
              </div>
            </div>
          `;
          const intervalMs = Math.max(3000, (pin.Interval || 5) * 1000);
          this.simklPollTimer = setInterval(async () => {
            try {
              const res = await pollSimklPin(pin.UserCode);
              if (res && res.Approved) {
                clearInterval(this.simklPollTimer);
                this.simklPollTimer = null;
                if (res.Settings) this.aniSyncSettings = res.Settings;
                showToast(`Connected Simkl${res.Username ? ` (${res.Username})` : ''}`, 'success');
                this._closeModal();
                this.renderCategoryPane('anisync');
              }
            } catch (e) {}
          }, intervalMs);
        } catch (err) {
          body.innerHTML = `<div style="color:#ff8a80;">Failed to start Simkl PIN login.</div>`;
        }
      },
    });
  }

  _openConnectedServiceModal(sv) {
    this._openModal({
      title: sv.Name || sv.Id,
      subtitle: sv.Username ? `Signed in as ${sv.Username}` : 'Tracker connected',
      renderBody: (body) => {
        const testBtn = document.createElement('button');
        testBtn.type = 'button';
        testBtn.className = 'jellio-btn jellio-btn-primary';
        testBtn.setAttribute('data-focusable', 'true');
        testBtn.textContent = 'Test Connection';
        testBtn.style.marginRight = '10px';
        testBtn.addEventListener('click', async () => {
          try {
            const res = await testAniSync(sv.Id);
            showToast((res && res.Message) || 'Connection OK', res && res.Ok ? 'success' : 'error');
          } catch (e) {
            showToast('Connection test failed', 'error');
          }
        });

        const discBtn = document.createElement('button');
        discBtn.type = 'button';
        discBtn.className = 'jellio-btn jellio-btn-secondary';
        discBtn.setAttribute('data-focusable', 'true');
        discBtn.textContent = 'Disconnect';
        discBtn.style.color = '#ff8a80';
        discBtn.addEventListener('click', async () => {
          await disconnectAniSync(sv.Id);
          this.aniSyncSettings = await getAniSyncSettings();
          this._closeModal();
          this.renderCategoryPane('anisync');
        });

        body.appendChild(testBtn);
        body.appendChild(discBtn);
      },
    });
  }

  _openTokenConnectModal(sv) {
    openOnScreenKeyboard({
      title: `Connect ${sv.Name || sv.Id} Access Token`,
      initialValue: '',
      placeholder: 'Paste OAuth / Access token...',
      onSubmit: async (token) => {
        const cleaned = String(token || '').trim();
        if (!cleaned) return;
        try {
          const res = await connectAniSync(sv.Id, { AccessToken: cleaned });
          if (res && res.Settings) this.aniSyncSettings = res.Settings;
          showToast(res && res.Connected ? `Connected ${sv.Name}` : 'Token saved', 'success');
          this.renderCategoryPane('anisync');
        } catch (err) {
          showToast('Failed to connect tracker', 'error');
        }
      },
    });
  }

  renderRemotePane(pane) {
    const qhSec = this._addSection(pane, 'Quick Hub Shortcut');
    this._addToggleRow(qhSec, {
      label: 'Show Quick Hub Pill',
      description: 'Display Quick Hub pill & clock in the top-right corner',
      checked: QuickHubPrefs.getShowPill(),
      onToggle: () => {
        QuickHubPrefs.setShowPill(!QuickHubPrefs.getShowPill());
        this.options.onDisplayChanged && this.options.onDisplayChanged();
        this.renderCategoryPane('remote');
      },
    });

    const curBtn = QuickHubPrefs.getButton();
    const customLabel = QuickHubPrefs.getCustomKeyLabel();
    this._addChipRow(qhSec, {
      label: 'Quick Hub Shortcut Button',
      chips: [
        { value: QuickHubButton.BACK, label: 'Back' },
        { value: QuickHubButton.PLAY_PAUSE, label: 'Play/Pause' },
        { value: QuickHubButton.RED, label: 'Red' },
        { value: QuickHubButton.GREEN, label: 'Green' },
        { value: QuickHubButton.YELLOW, label: 'Yellow' },
        { value: QuickHubButton.BLUE, label: 'Blue' },
        { value: QuickHubButton.CUSTOM, label: customLabel ? `Custom (${customLabel})` : 'Custom' },
      ],
      activeValue: curBtn,
      onSelect: (val) => {
        if (val === QuickHubButton.CUSTOM) {
          this._openRecordRemoteButtonModal();
        } else {
          QuickHubPrefs.setButton(val);
          this.options.onQuickHubChanged && this.options.onQuickHubChanged();
          this.renderCategoryPane('remote');
        }
      },
    });

    this._addChipRow(qhSec, {
      label: 'Activation Trigger',
      chips: [
        { value: QuickHubTrigger.HOLD, label: 'Long Hold' },
        { value: QuickHubTrigger.DOUBLE_PRESS, label: 'Double Press' },
        { value: QuickHubTrigger.SINGLE_PRESS, label: 'Single Press' },
      ],
      activeValue: QuickHubPrefs.getTrigger(),
      onSelect: (val) => {
        QuickHubPrefs.setTrigger(val);
        this.options.onQuickHubChanged && this.options.onQuickHubChanged();
        this.renderCategoryPane('remote');
      },
    });

    this._addButtonRow(qhSec, {
      label: 'Record Custom Remote Key',
      description: customLabel ? `Currently mapped: ${customLabel}` : 'Assign any spare button on your Samsung remote',
      valueText: 'Record Key',
      onClick: () => this._openRecordRemoteButtonModal(),
    });
  }

  _openRecordRemoteButtonModal() {
    this._openModal({
      title: 'Record Remote Button',
      subtitle: 'Press any spare button on your remote control to bind it to Quick Hub. Press Back to cancel.',
      renderBody: (body) => {
        body.innerHTML = `<div style="padding:24px;text-align:center;border:1px dashed rgba(255,255,255,0.28);border-radius:14px;color:#fff;font-size:17px;font-weight:700;">Waiting for key press...</div>`;
        const capture = (e) => {
          const rawCode = e.keyCode || e.which;
          const norm = normalizeKey(e);
          if (isBackKey(e)) {
            e.preventDefault();
            e.stopPropagation();
            cleanup();
            this._closeModal();
            return;
          }
          if (!isBindableCustomKey(rawCode, norm)) return;
          e.preventDefault();
          e.stopPropagation();
          const label = describeRemoteKey(rawCode, norm);
          QuickHubPrefs.setCustomKeyCode(rawCode);
          QuickHubPrefs.setCustomKeyLabel(label);
          QuickHubPrefs.setButton(QuickHubButton.CUSTOM);
          cleanup();
          this._closeModal();
          this.options.onQuickHubChanged && this.options.onQuickHubChanged();
          showToast(`Bound ${label} to Quick Hub`, 'success');
          this.renderCategoryPane('remote');
        };
        const cleanup = () => {
          if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
            window.removeEventListener('keydown', capture, true);
          }
        };
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener('keydown', capture, true);
        }
        this._extraModalCleanup = cleanup;
      },
    });
  }

  renderDisplayPane(pane) {
    const scaleSec = this._addSection(pane, 'Interface Scale & Safe Area');
    this._addChipRow(scaleSec, {
      label: 'Interface Scale',
      chips: [
        { value: 100, label: '100% (Default)' },
        { value: 90, label: '90% (Compact)' },
        { value: 80, label: '80% (Large Library)' },
      ],
      activeValue: DisplayPreferences.getInterfaceScalePercent(),
      onSelect: (val) => {
        DisplayPreferences.setInterfaceScalePercent(val);
        this.options.onDisplayChanged && this.options.onDisplayChanged();
        this.options.onToast && this.options.onToast(`Interface scale set to ${val}%`);
        this.renderCategoryPane('display');
      },
    });

    const curOverscan = DisplayPreferences.getOverscanPercent();
    const overscanWrap = document.createElement('div');
    overscanWrap.style.cssText = 'display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;';
    overscanWrap.innerHTML = `
      <div>
        <div style="font-size:16px;font-weight:700;color:#fff;">Overscan Calibration (${curOverscan}%)</div>
        <div style="font-size:13px;color:var(--jellio-text-secondary);">Align white corner brackets to the edge of your TV screen</div>
      </div>
      <div style="display:flex;gap:8px;">
        <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" data-focus-left="#settings-sidebar .jellio-active" id="overscan-minus">-</button>
        <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" id="overscan-plus">+</button>
      </div>
    `;
    scaleSec.appendChild(overscanWrap);
    const showBracketsOnFocus = (el) => {
      el.addEventListener('focus', () => this._showOverscanBrackets());
      el.addEventListener('blur', () => {
        setTimeout(() => {
          const cur = getCurrentFocused();
          if (!cur || (cur.id !== 'overscan-minus' && cur.id !== 'overscan-plus')) {
            this._hideOverscanBrackets();
          }
        }, 50);
      });
    };
    const minusBtn = overscanWrap.querySelector('#overscan-minus');
    const plusBtn = overscanWrap.querySelector('#overscan-plus');
    showBracketsOnFocus(minusBtn);
    showBracketsOnFocus(plusBtn);
    minusBtn.addEventListener('click', () => {
      DisplayPreferences.setOverscanPercent(Math.max(0, curOverscan - 1));
      this.options.onDisplayChanged && this.options.onDisplayChanged();
      this.renderCategoryPane('display');
      const m = this.container.querySelector('#overscan-minus');
      if (m) focusElement(m);
    });
    plusBtn.addEventListener('click', () => {
      DisplayPreferences.setOverscanPercent(Math.min(8, curOverscan + 1));
      this.options.onDisplayChanged && this.options.onDisplayChanged();
      this.renderCategoryPane('display');
      const p = this.container.querySelector('#overscan-plus');
      if (p) focusElement(p);
    });

    const hudSec = this._addSection(pane, 'Clock, Pills & Effects');
    this._addToggleRow(hudSec, {
      label: 'Show Top Clock',
      checked: DisplayPreferences.getShowClock(),
      onToggle: () => {
        DisplayPreferences.setShowClock(!DisplayPreferences.getShowClock());
        this.options.onDisplayChanged && this.options.onDisplayChanged();
        this.renderCategoryPane('display');
      },
    });
    this._addToggleRow(hudSec, {
      label: '24-Hour Clock',
      checked: DisplayPreferences.getClockUse24h(),
      onToggle: () => {
        DisplayPreferences.setClockUse24h(!DisplayPreferences.getClockUse24h());
        this.options.onDisplayChanged && this.options.onDisplayChanged();
        this.renderCategoryPane('display');
      },
    });
    this._addChipRow(hudSec, {
      label: 'Clock Style',
      chips: [
        { value: 'minimal', label: 'Minimal' },
        { value: 'pill', label: 'Pill' },
        { value: 'glass', label: 'Glass' },
      ],
      activeValue: DisplayPreferences.getClockStyle(),
      onSelect: (val) => {
        DisplayPreferences.setClockStyle(val);
        this.options.onDisplayChanged && this.options.onDisplayChanged();
        this.renderCategoryPane('display');
      },
    });
    this._addToggleRow(hudSec, {
      label: 'Show Now Playing Pill',
      checked: DisplayPreferences.getShowNowPlayingPill(),
      onToggle: () => {
        DisplayPreferences.setShowNowPlayingPill(!DisplayPreferences.getShowNowPlayingPill());
        this.options.onDisplayChanged && this.options.onDisplayChanged();
        this.renderCategoryPane('display');
      },
    });
    this._addChipRow(hudSec, {
      label: 'Motion Policy',
      chips: [
        { value: 'auto', label: 'Auto' },
        { value: 'full', label: 'Full' },
        { value: 'reduced', label: 'Reduced' },
      ],
      activeValue: DisplayPreferences.getMotionPreference(),
      onSelect: (val) => {
        DisplayPreferences.setMotionPreference(val);
        DisplayPreferences.setReduceMotion(val === 'reduced');
        this.options.onDisplayChanged && this.options.onDisplayChanged();
        this.renderCategoryPane('display');
      },
    });
    this._addToggleRow(hudSec, {
      label: 'Seasonal Visual Effects',
      description: 'Ambient holiday particle & color accents',
      checked: DisplayPreferences.getSeasonalEffects(),
      onToggle: () => {
        DisplayPreferences.setSeasonalEffects(!DisplayPreferences.getSeasonalEffects());
        this.options.onDisplayChanged && this.options.onDisplayChanged();
        this.renderCategoryPane('display');
      },
    });

    const langChips = DISPLAY_LANGUAGES.map((l) => ({ value: l.code, label: l.name }));
    this._addChipRow(hudSec, {
      label: 'Display Language',
      chips: langChips,
      activeValue: getDisplayLanguage(),
      onSelect: (val) => {
        setDisplayLanguage(val);
        this.renderCategoryPane('display');
      },
    });
  }

  _showOverscanBrackets() {
    if (this.overscanBracketsEl || typeof document === 'undefined') return;
    const frame = document.getElementById('jellio-overscan-frame') || document.body;
    const el = document.createElement('div');
    el.className = 'jellio-overscan-brackets';
    el.innerHTML = `
      <div class="jellio-overscan-corner tl"></div>
      <div class="jellio-overscan-corner tr"></div>
      <div class="jellio-overscan-corner bl"></div>
      <div class="jellio-overscan-corner br"></div>
    `;
    frame.appendChild(el);
    this.overscanBracketsEl = el;
  }

  _hideOverscanBrackets() {
    if (this.overscanBracketsEl) {
      this.overscanBracketsEl.remove();
      this.overscanBracketsEl = null;
    }
  }

  renderAboutPane(pane) {
    const aboutSec = this._addSection(pane, 'Jellio TV for Tizen');
    const info = document.createElement('div');
    info.style.cssText = 'color:var(--jellio-text-secondary);font-size:15px;line-height:1.7;margin-bottom:14px;';
    info.innerHTML = `
      <div><strong style="color:#fff;">App Version:</strong> ${escapeHtml(APP_VERSION)}</div>
      <div><strong style="color:#fff;">Latest Release:</strong> ${escapeHtml(CURRENT_CHANGELOG.title || 'Jellio TV')}</div>
      <div><strong style="color:#fff;">Playback Engine:</strong> ${typeof window !== 'undefined' && window.webapis && window.webapis.avplay ? 'Samsung AVPlay Hardware' : 'HTML5 Video'}</div>
    `;
    aboutSec.appendChild(info);

    this._addButtonRow(aboutSec, {
      label: "View What's New Changelog",
      description: `Inspect v${APP_VERSION} and previous release notes`,
      valueText: 'Open',
      onClick: () => {
        const pop = new ChangelogPopup({ release: CURRENT_CHANGELOG });
        pop.show();
      },
    });

    this._addButtonRow(aboutSec, {
      label: 'Reset First-Run Onboarding',
      description: 'Show the 3-step language, overscan & Quick Hub setup on next launch',
      valueText: 'Reset',
      onClick: () => {
        const session = getSession();
        if (session && session.userId && typeof localStorage !== 'undefined') {
          localStorage.removeItem(`jellio_onboarding_done_${session.userId}`);
        }
        showToast('Onboarding wizard will appear on next startup', 'info');
      },
    });
  }

  _openModal({ title, subtitle = '', renderBody }) {
    this._closeModal();
    const root = (typeof document !== 'undefined' && (document.getElementById('jellio-overlay-root') || document.body));
    if (!root) return;
    const modal = document.createElement('div');
    modal.className = 'jellio-modal-backdrop';
    modal.innerHTML = `
      <div class="jellio-modal" style="max-width:660px;">
        <div class="jellio-modal-title">${escapeHtml(title)}</div>
        ${subtitle ? `<div class="jellio-modal-subtitle">${escapeHtml(subtitle)}</div>` : ''}
        <div id="settings-modal-body" style="margin:18px 0;"></div>
        <div style="display:flex;justify-content:flex-end;">
          <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" id="settings-modal-close">Close</button>
        </div>
      </div>
    `;
    modal.addEventListener('click', (e) => {
      if (e.target === modal) this._closeModal();
    });
    modal.querySelector('#settings-modal-close').addEventListener('click', () => this._closeModal());

    root.appendChild(modal);
    this.activeModalEl = modal;
    renderBody(modal.querySelector('#settings-modal-body'));
    pushFocusTrap(modal, () => this._closeModal());
    focusFirstIn(modal);
  }

  _closeModal() {
    if (this.simklPollTimer) {
      clearInterval(this.simklPollTimer);
      this.simklPollTimer = null;
    }
    if (typeof this._extraModalCleanup === 'function') {
      this._extraModalCleanup();
      this._extraModalCleanup = null;
    }
    if (this.activeModalEl) {
      popFocusTrap();
      this.activeModalEl.remove();
      this.activeModalEl = null;
    }
  }

  destroy() {
    this.destroyed = true;
    this._hideOverscanBrackets();
    this._closeModal();
  }
}
