import test from 'node:test';
import assert from 'node:assert/strict';

import { encodeQrMatrix, renderQrSvg } from '../src/runtime/qrcode.js';
import {
  ForgotPasswordMode,
  sanitizeForgotPasswordUrl,
  forgotPasswordConfigFrom,
  forgotPasswordFlowFor,
  isNeutralResetStatus,
} from '../src/runtime/forgotPassword.js';
import {
  FINISHED_FRACTION,
  isPartlyWatched,
  isFinished,
  recentlyPlayedFirst,
} from '../src/runtime/resumeRules.js';
import { detectSourceEdition, getAvailableEditions } from '../src/runtime/editions.js';
import {
  endRecsQualify,
  keepRecommendations,
  chooseRecommendations,
  shouldExitAfterPause,
  SeekWatch,
} from '../src/runtime/endRecs.js';
import {
  parseSubtitleTimestamp,
  parseSubtitles,
  findActiveCues,
} from '../src/player/subtitleRenderer.js';
import { focusElement, moveFocus, Direction } from '../src/input/spatialNav.js';
import {
  DisplayPreferences,
  PlayerPrefs,
  QuickHubPrefs,
  CommunityPrefs,
  RecommendationPrefs,
} from '../src/data/prefs.js';
import { LivePlayerScreen } from '../src/ui/player/livePlayerScreen.js';

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    clear: () => { store.clear(); },
  };
}

test('qrcode: encodeQrMatrix and renderQrSvg produce valid matrix and SVG', () => {
  const qr = encodeQrMatrix('https://jellio.tv/pair?code=ABCD12');
  assert.ok(qr && typeof qr.size === 'number' && qr.size >= 21);
  assert.ok(Array.isArray(qr.matrix));
  assert.equal(qr.matrix.length, qr.size);
  assert.equal(qr.matrix[0].length, qr.size);

  const svg = renderQrSvg('https://jellio.tv/pair?code=ABCD12', 200);
  assert.ok(svg.startsWith('<svg'));
  assert.ok(svg.includes('width="200"'));
  assert.ok(svg.includes('</svg>'));
});

test('forgotPassword: URL sanitization, flow modes, and neutral status checks', () => {
  assert.equal(sanitizeForgotPasswordUrl('https://auth.example.com/reset'), 'https://auth.example.com/reset');
  assert.equal(sanitizeForgotPasswordUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeForgotPasswordUrl('http://local.server/forgot'), 'http://local.server/forgot');

  const cfgEmail = forgotPasswordConfigFrom({ ForgotPasswordUrl: null, EmailResetEnabled: true });
  assert.equal(forgotPasswordFlowFor(cfgEmail).mode, ForgotPasswordMode.EMAIL);

  const cfgUrl = forgotPasswordConfigFrom({ ForgotPasswordUrl: 'https://reset.example.com', EmailResetEnabled: true });
  const flowUrl = forgotPasswordFlowFor(cfgUrl);
  assert.equal(flowUrl.mode, ForgotPasswordMode.QR_URL);
  assert.equal(flowUrl.url, 'https://reset.example.com');

  const cfgCode = forgotPasswordConfigFrom({ ForgotPasswordUrl: '', EmailResetEnabled: false });
  assert.equal(forgotPasswordFlowFor(cfgCode).mode, ForgotPasswordMode.CODE);

  assert.equal(isNeutralResetStatus(200), true);
  assert.equal(isNeutralResetStatus(204), true);
  assert.equal(isNeutralResetStatus(500), false);
});

test('resumeRules: thresholds and recentlyPlayedFirst ordering', () => {
  assert.equal(FINISHED_FRACTION, 0.9);
  const runtime = 1000 * 10_000_000;
  assert.equal(isPartlyWatched({ RunTimeTicks: runtime, UserData: { PlaybackPositionTicks: 100 * 10_000_000 } }), true);
  assert.equal(isFinished({ RunTimeTicks: runtime, UserData: { PlaybackPositionTicks: 950 * 10_000_000 } }), true);
  assert.equal(isFinished({ RunTimeTicks: runtime, UserData: { PlaybackPositionTicks: 500 * 10_000_000 } }), false);

  const items = [
    { Id: 'old', MediaType: 'Video', RunTimeTicks: runtime, UserData: { PlaybackPositionTicks: 50 * 10_000_000, LastPlayedDate: '2026-01-01T00:00:00Z' } },
    { Id: 'new', MediaType: 'Video', RunTimeTicks: runtime, UserData: { PlaybackPositionTicks: 50 * 10_000_000, LastPlayedDate: '2026-12-01T00:00:00Z' } },
  ];
  const sorted = recentlyPlayedFirst(items);
  assert.equal(sorted[0].Id, 'new');
  assert.equal(sorted[1].Id, 'old');
});

test('editions: source edition detection and multi-edition extraction', () => {
  assert.equal(detectSourceEdition({ Name: 'Movie.2024.Directors.Cut.2160p.mkv' }), "Director's Cut");
  assert.equal(detectSourceEdition({ Name: 'Movie.2024.Extended.1080p.mkv' }), 'Extended Edition');
  assert.equal(detectSourceEdition({ Name: 'Movie.2024.Black.and.White.mkv' }), 'Black & White');
  assert.equal(detectSourceEdition({ Name: 'Movie.2024.1080p.Bluray.mkv' }), 'Standard');

  const singleEdition = [{ Name: 'Movie.1080p.mkv' }, { Name: 'Movie.2160p.mkv' }];
  assert.deepEqual(getAvailableEditions(singleEdition), []);

  const multiEdition = [
    { Name: 'Movie.Directors.Cut.2160p.mkv' },
    { Name: 'Movie.2160p.mkv' },
  ];
  const editions = getAvailableEditions(multiEdition);
  assert.equal(editions.includes('Standard'), true);
  assert.equal(editions.includes("Director's Cut"), true);
});

test('endRecs: qualification, recency filter, TMDB preference, pause exit, and SeekWatch', () => {
  assert.equal(endRecsQualify({ Type: 'Movie' }, false), true);
  assert.equal(endRecsQualify({ Type: 'Episode' }, true), false);
  assert.equal(endRecsQualify({ Type: 'Episode' }, false), true);

  const now = Date.UTC(2026, 11, 1);
  const veryOld = '2025-01-01T00:00:00Z';
  const yesterday = '2026-11-30T00:00:00Z';

  const candidates = [
    { Id: 'cur', UserData: {} },
    { Id: 'recent_watched', UserData: { Played: true, LastPlayedDate: yesterday } },
    { Id: 'old_watched', UserData: { Played: true, LastPlayedDate: veryOld } },
    { Id: 'unwatched', UserData: { Played: false } },
  ];

  const kept = keepRecommendations(candidates, { Id: 'cur' }, now);
  assert.deepEqual(kept.map((i) => i.Id), ['old_watched', 'unwatched']);

  const chosen = chooseRecommendations({
    tmdbItems: [{ Id: 'tmdb1', UserData: {} }],
    jellyfinSimilar: [{ Id: 'sim1', UserData: {} }],
    currentItem: { Id: 'cur' },
    nowMs: now,
  });
  assert.equal(chosen[0].Id, 'tmdb1');

  assert.equal(shouldExitAfterPause(now - 30 * 60 * 1000, now), false);
  assert.equal(shouldExitAfterPause(now - 61 * 60 * 1000, now), true);

  const sw = new SeekWatch();
  const TICKS = 10_000_000;
  sw.recordSeek(120 * TICKS, 1000);
  const r1 = sw.observePosition(0, false, 3000);
  assert.equal(r1.action, 'retry-seek');
  assert.equal(r1.targetTicks, 120 * TICKS);
  assert.equal(sw.observePosition(121 * TICKS, false, 4000).action, 'none');
  const r2 = sw.observePosition(10 * TICKS, false, 5000);
  assert.equal(r2.action, 'recover-jump');
  assert.equal(r2.targetTicks, 121 * TICKS);
});

test('subtitleRenderer: SRT, VTT, ASS parsing and synced cue lookup', () => {
  assert.equal(parseSubtitleTimestamp('00:01:02,500'), 62500);
  assert.equal(parseSubtitleTimestamp('01:15.250'), 75250);

  const srt = `1
00:00:01,000 --> 00:00:04,000
Hello world!

2
00:00:05,000 --> 00:00:08,000
Second line`;
  const srtCues = parseSubtitles(srt, 'srt');
  assert.equal(srtCues.length, 2);
  assert.equal(findActiveCues(srtCues, 2000, 0)[0].text, 'Hello world!');
  assert.equal(findActiveCues(srtCues, 2000, 2000).length, 0);
  assert.equal(findActiveCues(srtCues, 3500, 2000)[0].text, 'Hello world!');

  const vtt = `WEBVTT

00:00:02.000 --> 00:00:06.000
<i>VTT caption</i>`;
  const vttCues = parseSubtitles(vtt, 'vtt');
  assert.equal(vttCues.length, 1);
  assert.equal(vttCues[0].text, 'VTT caption');

  const ass = `[Script Info]
Title: Test
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:03.00,0:00:07.50,Default,,0,0,0,,{\\an8}ASS Top\\NLine 2`;
  const assCues = parseSubtitles(ass, 'ass');
  assert.equal(assCues.length, 1);
  assert.equal(assCues[0].text, 'ASS Top\nLine 2');
});

test('spatialNav: focusElement sets tabindex=-1 on non-button focusables and honors data-focus-left override', () => {
  const prevDoc = globalThis.document;
  function makeNode(tag, rect, attrs = {}) {
    const attrStore = new Map(Object.entries(attrs));
    const cls = new Set();
    const node = {
      tagName: tag.toUpperCase(),
      classList: {
        add: (...a) => a.forEach((x) => cls.add(x)),
        remove: (...a) => a.forEach((x) => cls.delete(x)),
        contains: (x) => cls.has(x),
      },
      setAttribute: (k, v) => attrStore.set(k, String(v)),
      getAttribute: (k) => (attrStore.has(k) ? attrStore.get(k) : null),
      hasAttribute: (k) => attrStore.has(k),
      getBoundingClientRect: () => rect,
      focus: () => {
        globalThis.document.activeElement = node;
      },
      scrollIntoView: () => {},
      closest: () => null,
      parentElement: null,
    };
    return node;
  }

  const leftTarget = makeNode('button', { left: 20, top: 100, right: 180, bottom: 150, width: 160, height: 50 }, {
    'data-focusable': 'true',
    class: 'jellio-active',
  });
  const card = makeNode('div', { left: 400, top: 100, right: 600, bottom: 150, width: 200, height: 50 }, {
    'data-focusable': 'true',
    'data-focus-left': '#settings-sidebar .jellio-active',
  });

  const docObj = {
    activeElement: null,
    contains: () => true,
    querySelectorAll: (sel) => {
      if (sel.includes('data-focusable')) return [leftTarget, card];
      return [];
    },
    querySelector: (sel) => (sel === '#settings-sidebar .jellio-active' ? leftTarget : null),
  };
  docObj.body = docObj;
  globalThis.document = docObj;

  assert.equal(card.getAttribute('tabindex'), null);
  focusElement(card);
  assert.equal(card.getAttribute('tabindex'), '-1');
  assert.equal(globalThis.document.activeElement, card);

  const moved = moveFocus(Direction.LEFT);
  assert.equal(moved, true);
  assert.equal(globalThis.document.activeElement, leftTarget);

  globalThis.document = prevDoc;
});

test('prefs: v1.0-v1.7 DisplayPreferences, PlayerPrefs, QuickHubPrefs, CommunityPrefs, RecommendationPrefs', () => {
  const prevWin = globalThis.window;
  globalThis.window = { localStorage: createMemoryStorage() };

  DisplayPreferences.setInterfaceScalePercent(80);
  assert.equal(DisplayPreferences.getInterfaceScalePercent(), 80);
  assert.equal(DisplayPreferences.getUiScale(), 0.8);

  DisplayPreferences.setClockStyle('24h');
  assert.equal(DisplayPreferences.getClockStyle(), '24h');

  DisplayPreferences.setShowNowPlayingPill(false);
  assert.equal(DisplayPreferences.getShowNowPlayingPill(), false);

  DisplayPreferences.setMotionPreference('reduced');
  assert.equal(DisplayPreferences.getMotionPreference(), 'reduced');

  PlayerPrefs.setSubtitleColor('yellow');
  PlayerPrefs.setSubtitleEdge('outline');
  PlayerPrefs.setSubtitlePosition('high');
  assert.deepEqual(PlayerPrefs.getSubtitleStyle(), {
    size: 'normal',
    background: 'none',
    color: 'yellow',
    edge: 'outline',
    position: 'high',
    look: 'clean',
  });

  PlayerPrefs.setSubtitleOffsetMs('item-1', -200);
  assert.equal(PlayerPrefs.getSubtitleOffsetMs('item-1'), -200);

  PlayerPrefs.setAudioDelayMs(150);
  assert.equal(PlayerPrefs.getAudioDelayMs(), 150);

  PlayerPrefs.setDialogueBoost(true);
  PlayerPrefs.setAudioPassthrough(true);
  PlayerPrefs.setPrebuffer(false);
  PlayerPrefs.setBufferSwitch(false);
  PlayerPrefs.setRemoveFromWatchlistAfterWatching(true);
  assert.equal(PlayerPrefs.getDialogueBoost(), true);
  assert.equal(PlayerPrefs.getAudioPassthrough(), true);
  assert.equal(PlayerPrefs.getPrebuffer(), false);
  assert.equal(PlayerPrefs.getBufferSwitch(), false);
  assert.equal(PlayerPrefs.getRemoveFromWatchlistAfterWatching(), true);

  QuickHubPrefs.setCustomKeyLabel('Channel Up');
  assert.equal(QuickHubPrefs.getCustomKeyLabel(), 'Channel Up');

  CommunityPrefs.setEnabled(false);
  assert.equal(CommunityPrefs.getEnabled(), false);

  RecommendationPrefs.setCustomGenres(['Sci-Fi', 'Anime']);
  assert.deepEqual(RecommendationPrefs.getCustomGenres(), ['Sci-Fi', 'Anime']);

  globalThis.window = prevWin;
});

test('livePlayerScreen module loads cleanly and exports LivePlayerScreen', () => {
  assert.equal(typeof LivePlayerScreen, 'function');
  const instance = new LivePlayerScreen({ channels: [{ Id: 'ch1', Name: 'News' }] });
  assert.equal(instance.channels.length, 1);
});
