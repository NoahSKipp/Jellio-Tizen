// User and device preferences stored in localStorage.
import { readString, writeString, readJson, writeJson, remove, storageReadable } from '../runtime/storage.js';

// Keys
const KEYS = {
  // Display
  OVERSCAN: 'jellio_overscan_percent',
  UI_SCALE: 'jellio_ui_scale',
  INTERFACE_SCALE_PERCENT: 'jellio_interface_scale_percent',
  SHOW_CLOCK: 'jellio_show_clock',
  CLOCK_USE_24H: 'jellio_clock_24h',
  SHOW_NOW_PLAYING_PILL: 'jellio_show_now_playing_pill',
  REDUCE_MOTION: 'jellio_reduce_motion',
  MOTION_PREFERENCE: 'jellio_motion_preference',
  SEASONAL_EFFECTS: 'jellio_seasonal_effects',

  // Player
  PREFER_READY_SOURCES: 'jellio_prefer_ready_sources',
  REMEMBER_STREAM_CHOICE: 'jellio_remember_stream_choice',
  AVOID_VIDEO_TRANSCODES: 'jellio_avoid_video_transcodes',
  AUTO_SKIP_INTRO: 'jellio_player_autoskip',
  UP_NEXT_COUNTDOWN: 'jellio_up_next_countdown',
  SUBTITLE_SIZE: 'jellio_subtitle_size',
  SUBTITLE_BACKGROUND: 'jellio_subtitle_background',
  SUBTITLE_COLOR: 'jellio_subtitle_color',
  SUBTITLE_EDGE: 'jellio_subtitle_edge',
  SUBTITLE_POSITION: 'jellio_subtitle_position',
  SUBTITLE_LOOK: 'jellio_subtitle_look',
  SUBTITLE_SYNC_MAP: 'jellio_subtitle_sync_offsets',
  AUDIO_DELAY_MS: 'jellio_audio_delay_ms',
  DIALOGUE_BOOST: 'jellio_dialogue_boost',
  AUDIO_PASSTHROUGH: 'jellio_audio_passthrough',
  PREBUFFER_STREAMS: 'jellio_prebuffer_streams',
  BUFFER_SWITCH_PROMPT: 'jellio_buffer_switch_prompt',
  REMOVE_WATCHLIST_WATCHED: 'jellio_remove_watchlist_watched',
  AUDIO_LANGUAGE: 'jellio_audio_language_pref',
  SUBTITLE_LANGUAGE: 'jellio_subtitle_language_pref',
  REMEMBERED_SOURCES_MAP: 'jellio_remembered_sources',

  // QuickHub
  QUICK_HUB_SHOW_PILL: 'jellio_quick_hub_show_pill',
  QUICK_HUB_BUTTON: 'jellio_quick_hub_button',
  QUICK_HUB_TRIGGER: 'jellio_quick_hub_trigger',
  QUICK_HUB_CUSTOM_KEY: 'jellio_quick_hub_custom_key_code',
  QUICK_HUB_CUSTOM_KEY_LABEL: 'jellio_quick_hub_custom_key_label',

  // Home & Recommendations & Community
  HOME_ROW_ORDER: 'jellio_home_row_order',
  HOME_HIDDEN_ROWS: 'jellio_home_hidden_rows',
  COMMUNITY_ROW_ENABLED: 'jellio_community_row_enabled',
  COMMUNITY_EXCLUDED_USERS: 'jellio_community_excluded_users',
  REC_SELECTED_GENRES: 'jellio_rec_selected_genres',
  REC_CUSTOM_GENRES: 'jellio_rec_custom_genres',

  // Onboarding & Changelog
  ONBOARDING_DONE_PREFIX: 'jellio_onboarding_done_',
  CHANGELOG_SEEN_PREFIX: 'jellio_last_seen_changelog_',
};

// --- Display Preferences ---
export const DisplayPreferences = {
  getOverscanPercent() {
    const val = parseInt(readString(KEYS.OVERSCAN, '0'), 10);
    return isNaN(val) ? 0 : Math.max(0, Math.min(8, val));
  },
  setOverscanPercent(percent) {
    const clamped = Math.max(0, Math.min(8, Number(percent) || 0));
    writeString(KEYS.OVERSCAN, String(clamped));
  },

  getInterfaceScalePercent() {
    const explicit = readString(KEYS.INTERFACE_SCALE_PERCENT, null);
    if (explicit !== null) {
      const p = parseInt(explicit, 10);
      if (p === 80 || p === 90 || p === 100) return p;
    }
    const legacy = parseFloat(readString(KEYS.UI_SCALE, '1.0'));
    if (!isNaN(legacy)) {
      if (legacy <= 0.85) return 80;
      if (legacy <= 0.95) return 90;
    }
    return 100;
  },
  setInterfaceScalePercent(percent) {
    const allowed = [100, 90, 80].includes(Number(percent)) ? Number(percent) : 100;
    writeString(KEYS.INTERFACE_SCALE_PERCENT, String(allowed));
    writeString(KEYS.UI_SCALE, (allowed / 100).toFixed(2));
  },

  getUiScale() {
    const explicit = readString(KEYS.UI_SCALE, null);
    if (explicit !== null) {
      const val = parseFloat(explicit);
      if (!isNaN(val)) return val;
    }
    return this.getInterfaceScalePercent() / 100;
  },
  setUiScale(scale) {
    const num = parseFloat(scale);
    const valid = isNaN(num) ? 1.0 : num;
    writeString(KEYS.UI_SCALE, String(valid));
    const pct = valid <= 0.85 ? 80 : valid <= 0.95 ? 90 : 100;
    writeString(KEYS.INTERFACE_SCALE_PERCENT, String(pct));
  },

  getShowClock() {
    const val = readString(KEYS.SHOW_CLOCK, 'true');
    return val !== 'false';
  },
  setShowClock(show) {
    writeString(KEYS.SHOW_CLOCK, String(Boolean(show)));
  },

  getClockUse24h() {
    const val = readString(KEYS.CLOCK_USE_24H, 'false');
    return val === 'true';
  },
  setClockUse24h(use24h) {
    writeString(KEYS.CLOCK_USE_24H, String(Boolean(use24h)));
  },

  getClockStyle() {
    if (!this.getShowClock()) return 'off';
    return this.getClockUse24h() ? '24h' : '12h';
  },
  setClockStyle(style) {
    if (style === 'off') {
      this.setShowClock(false);
    } else if (style === '24h') {
      this.setShowClock(true);
      this.setClockUse24h(true);
    } else {
      this.setShowClock(true);
      this.setClockUse24h(false);
    }
  },

  getShowNowPlayingPill() {
    return readString(KEYS.SHOW_NOW_PLAYING_PILL, 'true') !== 'false';
  },
  setShowNowPlayingPill(show) {
    writeString(KEYS.SHOW_NOW_PLAYING_PILL, String(Boolean(show)));
  },

  getReduceMotion() {
    return readString(KEYS.REDUCE_MOTION, 'false') === 'true';
  },
  setReduceMotion(reduce) {
    writeString(KEYS.REDUCE_MOTION, String(Boolean(reduce)));
  },

  getMotionPreference() {
    const pref = readString(KEYS.MOTION_PREFERENCE, null);
    if (pref && ['auto', 'full', 'reduced', 'still', 'off'].includes(pref)) {
      return pref;
    }
    if (!this.getSeasonalEffects()) return 'off';
    if (this.getReduceMotion()) return 'reduced';
    return 'auto';
  },
  setMotionPreference(mode) {
    const clean = ['auto', 'full', 'reduced', 'still', 'off'].includes(mode) ? mode : 'auto';
    writeString(KEYS.MOTION_PREFERENCE, clean);
    this.setSeasonalEffects(clean !== 'off');
    this.setReduceMotion(clean === 'reduced' || clean === 'still');
  },

  getSeasonalEffects() {
    return readString(KEYS.SEASONAL_EFFECTS, 'true') !== 'false';
  },
  setSeasonalEffects(enable) {
    writeString(KEYS.SEASONAL_EFFECTS, String(Boolean(enable)));
  },

  getAll() {
    return {
      overscanPercent: this.getOverscanPercent(),
      uiScale: this.getUiScale(),
      interfaceScalePercent: this.getInterfaceScalePercent(),
      showClock: this.getShowClock(),
      clockUse24h: this.getClockUse24h(),
      clockStyle: this.getClockStyle(),
      showNowPlayingPill: this.getShowNowPlayingPill(),
      reduceMotion: this.getReduceMotion(),
      motionPreference: this.getMotionPreference(),
      seasonalEffects: this.getSeasonalEffects(),
    };
  },
};

// --- Player Preferences ---
const REMEMBER_TTL_MS = 4 * 24 * 60 * 60 * 1000;
const SUBTITLE_SYNC_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const PlayerPrefs = {
  getPreferReadySources() {
    return readString(KEYS.PREFER_READY_SOURCES, 'true') !== 'false';
  },
  setPreferReadySources(pref) {
    writeString(KEYS.PREFER_READY_SOURCES, String(Boolean(pref)));
  },

  getRememberStreamChoice() {
    return readString(KEYS.REMEMBER_STREAM_CHOICE, 'true') !== 'false';
  },
  setRememberStreamChoice(remember) {
    writeString(KEYS.REMEMBER_STREAM_CHOICE, String(Boolean(remember)));
  },

  getRememberedSourceId(itemId) {
    if (!this.getRememberStreamChoice()) return null;
    const map = readJson(KEYS.REMEMBERED_SOURCES_MAP, {});
    const entry = map[String(itemId)];
    if (!entry || !entry.mediaSourceId || !entry.timestampMs) return null;
    if (Date.now() - entry.timestampMs > REMEMBER_TTL_MS) return null;
    return entry.mediaSourceId;
  },
  rememberSourceId(itemId, mediaSourceId) {
    if (!this.getRememberStreamChoice()) return;
    const now = Date.now();
    const map = readJson(KEYS.REMEMBERED_SOURCES_MAP, {});
    const cleanMap = {};
    for (const [id, entry] of Object.entries(map)) {
      if (entry && now - entry.timestampMs <= REMEMBER_TTL_MS) {
        cleanMap[id] = entry;
      }
    }
    cleanMap[String(itemId)] = { mediaSourceId, timestampMs: now };
    writeJson(KEYS.REMEMBERED_SOURCES_MAP, cleanMap);
  },

  getAvoidVideoTranscodes() {
    return readString(KEYS.AVOID_VIDEO_TRANSCODES, 'false') === 'true';
  },
  setAvoidVideoTranscodes(avoid) {
    writeString(KEYS.AVOID_VIDEO_TRANSCODES, String(Boolean(avoid)));
  },

  getAutoSkipIntro() {
    return readString(KEYS.AUTO_SKIP_INTRO, 'false') === 'true';
  },
  setAutoSkipIntro(skip) {
    writeString(KEYS.AUTO_SKIP_INTRO, String(Boolean(skip)));
  },

  getUpNextCountdownSeconds() {
    const val = parseInt(readString(KEYS.UP_NEXT_COUNTDOWN, '15'), 10);
    return isNaN(val) ? 15 : Math.max(0, val);
  },
  setUpNextCountdownSeconds(sec) {
    writeString(KEYS.UP_NEXT_COUNTDOWN, String(Math.max(0, Number(sec) || 0)));
  },

  getSubtitleSize() {
    return readString(KEYS.SUBTITLE_SIZE, 'normal');
  },
  setSubtitleSize(size) {
    writeString(KEYS.SUBTITLE_SIZE, size || 'normal');
  },

  getSubtitleBackground() {
    return readString(KEYS.SUBTITLE_BACKGROUND, 'none');
  },
  setSubtitleBackground(bg) {
    writeString(KEYS.SUBTITLE_BACKGROUND, bg || 'none');
  },

  getSubtitleColor() {
    return readString(KEYS.SUBTITLE_COLOR, 'white');
  },
  setSubtitleColor(color) {
    writeString(KEYS.SUBTITLE_COLOR, color || 'white');
  },

  getSubtitleEdge() {
    return readString(KEYS.SUBTITLE_EDGE, 'shadow');
  },
  setSubtitleEdge(edge) {
    writeString(KEYS.SUBTITLE_EDGE, edge || 'shadow');
  },

  getSubtitlePosition() {
    return readString(KEYS.SUBTITLE_POSITION, 'bottom');
  },
  setSubtitlePosition(pos) {
    writeString(KEYS.SUBTITLE_POSITION, pos || 'bottom');
  },

  getSubtitleLook() {
    return readString(KEYS.SUBTITLE_LOOK, 'clean');
  },
  setSubtitleLook(look) {
    const clean = look || 'clean';
    writeString(KEYS.SUBTITLE_LOOK, clean);
    if (clean === 'classic') {
      this.setSubtitleBackground('dim');
      this.setSubtitleColor('white');
      this.setSubtitleEdge('none');
    } else if (clean === 'cinema') {
      this.setSubtitleBackground('none');
      this.setSubtitleColor('yellow');
      this.setSubtitleEdge('outline');
    } else {
      this.setSubtitleBackground('none');
      this.setSubtitleColor('white');
      this.setSubtitleEdge('shadow');
    }
  },

  getSubtitleStyle() {
    return {
      size: this.getSubtitleSize(),
      background: this.getSubtitleBackground(),
      color: this.getSubtitleColor(),
      edge: this.getSubtitleEdge(),
      position: this.getSubtitlePosition(),
      look: this.getSubtitleLook(),
    };
  },

  getSubtitleOffsetMs(itemId) {
    if (!itemId) return 0;
    const map = readJson(KEYS.SUBTITLE_SYNC_MAP, {});
    const entry = map[String(itemId)];
    if (!entry || typeof entry.offsetMs !== 'number') return 0;
    if (entry.timestampMs && Date.now() - entry.timestampMs > SUBTITLE_SYNC_TTL_MS) return 0;
    return entry.offsetMs;
  },
  setSubtitleOffsetMs(itemId, offsetMs) {
    if (!itemId) return;
    const clamped = Math.max(-30000, Math.min(30000, Math.round(Number(offsetMs) || 0)));
    const now = Date.now();
    const map = readJson(KEYS.SUBTITLE_SYNC_MAP, {});
    const cleanMap = {};
    for (const [id, entry] of Object.entries(map)) {
      if (entry && (!entry.timestampMs || now - entry.timestampMs <= SUBTITLE_SYNC_TTL_MS)) {
        cleanMap[id] = entry;
      }
    }
    if (clamped === 0) {
      delete cleanMap[String(itemId)];
    } else {
      cleanMap[String(itemId)] = { offsetMs: clamped, timestampMs: now };
    }
    writeJson(KEYS.SUBTITLE_SYNC_MAP, cleanMap);
  },

  getAudioDelayMs() {
    const v = parseInt(readString(KEYS.AUDIO_DELAY_MS, '0'), 10);
    return isNaN(v) ? 0 : Math.max(-5000, Math.min(5000, v));
  },
  setAudioDelayMs(ms) {
    const clamped = Math.max(-5000, Math.min(5000, Math.round(Number(ms) || 0)));
    writeString(KEYS.AUDIO_DELAY_MS, String(clamped));
  },

  getDialogueBoost() {
    return readString(KEYS.DIALOGUE_BOOST, 'false') === 'true';
  },
  setDialogueBoost(enabled) {
    writeString(KEYS.DIALOGUE_BOOST, String(Boolean(enabled)));
  },

  getAudioPassthrough() {
    return readString(KEYS.AUDIO_PASSTHROUGH, 'true') !== 'false';
  },
  setAudioPassthrough(enabled) {
    writeString(KEYS.AUDIO_PASSTHROUGH, String(Boolean(enabled)));
  },

  getPrebuffer() {
    return readString(KEYS.PREBUFFER_STREAMS, 'true') !== 'false';
  },
  setPrebuffer(enabled) {
    writeString(KEYS.PREBUFFER_STREAMS, String(Boolean(enabled)));
  },

  getBufferSwitch() {
    return readString(KEYS.BUFFER_SWITCH_PROMPT, 'true') !== 'false';
  },
  setBufferSwitch(enabled) {
    writeString(KEYS.BUFFER_SWITCH_PROMPT, String(Boolean(enabled)));
  },

  getRemoveFromWatchlistAfterWatching() {
    return readString(KEYS.REMOVE_WATCHLIST_WATCHED, 'false') === 'true';
  },
  setRemoveFromWatchlistAfterWatching(enabled) {
    writeString(KEYS.REMOVE_WATCHLIST_WATCHED, String(Boolean(enabled)));
  },

  getAudioLanguage() {
    return readString(KEYS.AUDIO_LANGUAGE, null);
  },
  setAudioLanguage(lang) {
    if (lang) writeString(KEYS.AUDIO_LANGUAGE, lang);
    else remove(KEYS.AUDIO_LANGUAGE);
  },

  getSubtitleLanguage() {
    return readString(KEYS.SUBTITLE_LANGUAGE, null);
  },
  setSubtitleLanguage(lang) {
    if (lang) writeString(KEYS.SUBTITLE_LANGUAGE, lang);
    else remove(KEYS.SUBTITLE_LANGUAGE);
  },

  getAll() {
    return {
      preferReadySources: this.getPreferReadySources(),
      rememberStreamChoice: this.getRememberStreamChoice(),
      avoidVideoTranscodes: this.getAvoidVideoTranscodes(),
      autoSkipIntro: this.getAutoSkipIntro(),
      upNextCountdownSeconds: this.getUpNextCountdownSeconds(),
      subtitleSize: this.getSubtitleSize(),
      subtitleBackground: this.getSubtitleBackground(),
      subtitleColor: this.getSubtitleColor(),
      subtitleEdge: this.getSubtitleEdge(),
      subtitlePosition: this.getSubtitlePosition(),
      subtitleLook: this.getSubtitleLook(),
      audioDelayMs: this.getAudioDelayMs(),
      dialogueBoost: this.getDialogueBoost(),
      audioPassthrough: this.getAudioPassthrough(),
      prebuffer: this.getPrebuffer(),
      bufferSwitch: this.getBufferSwitch(),
      removeFromWatchlistAfterWatching: this.getRemoveFromWatchlistAfterWatching(),
      audioLanguage: this.getAudioLanguage(),
      subtitleLanguage: this.getSubtitleLanguage(),
    };
  },
};

// --- QuickHub Preferences ---
export const QuickHubPrefs = {
  getShowPill() {
    return readString(KEYS.QUICK_HUB_SHOW_PILL, 'true') !== 'false';
  },
  setShowPill(show) {
    writeString(KEYS.QUICK_HUB_SHOW_PILL, String(Boolean(show)));
  },

  getButton() {
    return readString(KEYS.QUICK_HUB_BUTTON, 'BACK');
  },
  setButton(btn) {
    writeString(KEYS.QUICK_HUB_BUTTON, btn || 'BACK');
  },

  getTrigger() {
    return readString(KEYS.QUICK_HUB_TRIGGER, 'HOLD');
  },
  setTrigger(trig) {
    writeString(KEYS.QUICK_HUB_TRIGGER, trig || 'HOLD');
  },

  getCustomKeyCode() {
    const code = readString(KEYS.QUICK_HUB_CUSTOM_KEY, null);
    return code === null ? null : parseInt(code, 10);
  },
  setCustomKeyCode(code) {
    if (code === null || code === undefined) remove(KEYS.QUICK_HUB_CUSTOM_KEY);
    else writeString(KEYS.QUICK_HUB_CUSTOM_KEY, String(code));
  },

  getCustomKeyLabel() {
    return readString(KEYS.QUICK_HUB_CUSTOM_KEY_LABEL, '');
  },
  setCustomKeyLabel(label) {
    if (!label) remove(KEYS.QUICK_HUB_CUSTOM_KEY_LABEL);
    else writeString(KEYS.QUICK_HUB_CUSTOM_KEY_LABEL, String(label));
  },

  getAll() {
    return {
      showPill: this.getShowPill(),
      button: this.getButton(),
      trigger: this.getTrigger(),
      customKeyCode: this.getCustomKeyCode(),
      customKeyLabel: this.getCustomKeyLabel(),
    };
  },
};

// --- Community & Recommendations Preferences ---
export const CommunityPrefs = {
  getEnabled() {
    return readString(KEYS.COMMUNITY_ROW_ENABLED, 'true') !== 'false';
  },
  setEnabled(enabled) {
    writeString(KEYS.COMMUNITY_ROW_ENABLED, String(Boolean(enabled)));
  },
  getExcludedUserIds() {
    const arr = readJson(KEYS.COMMUNITY_EXCLUDED_USERS, []);
    return Array.isArray(arr) ? arr : [];
  },
  setExcludedUserIds(ids) {
    writeJson(KEYS.COMMUNITY_EXCLUDED_USERS, Array.isArray(ids) ? ids : []);
  },
};

export const RecommendationPrefs = {
  getSelectedGenres() {
    const arr = readJson(KEYS.REC_SELECTED_GENRES, []);
    return Array.isArray(arr) ? arr : [];
  },
  setSelectedGenres(genres) {
    writeJson(KEYS.REC_SELECTED_GENRES, Array.isArray(genres) ? genres : []);
  },
  getCustomGenres() {
    const arr = readJson(KEYS.REC_CUSTOM_GENRES, []);
    return Array.isArray(arr) ? arr : [];
  },
  setCustomGenres(genres) {
    writeJson(KEYS.REC_CUSTOM_GENRES, Array.isArray(genres) ? genres : []);
  },
};

// --- Home Preferences ---
export const HomePrefs = {
  getRowOrder() {
    return readJson(KEYS.HOME_ROW_ORDER, null);
  },
  setRowOrder(order) {
    if (Array.isArray(order)) writeJson(KEYS.HOME_ROW_ORDER, order);
    else remove(KEYS.HOME_ROW_ORDER);
  },

  getHiddenRowKeys() {
    return readJson(KEYS.HOME_HIDDEN_ROWS, []);
  },
  setHiddenRowKeys(keys) {
    if (Array.isArray(keys)) writeJson(KEYS.HOME_HIDDEN_ROWS, keys);
    else remove(KEYS.HOME_HIDDEN_ROWS);
  },
  isRowHidden(key) {
    const list = this.getHiddenRowKeys();
    return list.includes(key);
  },
  getHiddenRows() {
    return this.getHiddenRowKeys();
  },
  setHiddenRows(keys) {
    this.setHiddenRowKeys(keys);
  },
};

export const HomeRowPreferences = HomePrefs;

// --- Changelog & Onboarding Preferences ---
export function isBigRelease(version) {
  if (!version || typeof version !== 'string') return false;
  const clean = version.trim().replace(/^v/i, '');
  const parts = clean.split('.');
  if (parts.length >= 3) {
    const patch = parseInt(parts[2], 10);
    const build = parts.length > 3 ? parseInt(parts[3], 10) : 0;
    return !isNaN(patch) && patch === 0 && (!build || build === 0);
  }
  if (parts.length === 2) return true;
  return false;
}

export const OnboardingPrefs = {
  shouldShowOnboarding(userId) {
    if (!userId) return false;
    if (!storageReadable()) return false;
    const seen = readString(KEYS.ONBOARDING_DONE_PREFIX + userId, null);
    return seen !== 'true';
  },
  markOnboardingSeen(userId) {
    if (!userId) return;
    writeString(KEYS.ONBOARDING_DONE_PREFIX + userId, 'true');
  },
};

export const ChangelogPrefs = {
  shouldShowChangelog(version = '0.1.0', userId = 'global') {
    if (!isBigRelease(version)) return false;
    const key = KEYS.CHANGELOG_SEEN_PREFIX + (userId || 'global');
    const seen = readString(key, null);
    if (seen && seen !== version) {
      remove(key);
      return true;
    }
    return seen !== version;
  },
  markChangelogSeen(version, userId = 'global') {
    if (!version) return;
    const key = KEYS.CHANGELOG_SEEN_PREFIX + (userId || 'global');
    writeString(key, version);
  },
};
