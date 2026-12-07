// What's New changelog data for Jellio for Tizen.
import { readString, writeString } from '../../runtime/storage.js';

const KEY_LAST_SEEN_CHANGELOG = 'jellio_last_seen_changelog';

export function isBigRelease(version) {
  if (!version || typeof version !== 'string') return false;
  const parts = version.replace(/^v/, '').split('.');
  return parts.length >= 3 && parts[2] === '0';
}

const RAW_RELEASES = [
  {
    version: '0.1.0',
    title: "What's New in Jellio for Tizen",
    subtitle: 'Version 0.1.0',
    summary: 'Initial pre-1.0 release of Jellio for Samsung Tizen 4.0+ Smart TVs.',
    features: [
      {
        title: 'Samsung AVPlay & HTML5 Playback',
        description: 'Hardware AVPlay transparent video plane pipeline with automatic HTML5 fallback, SRT/VTT/ASS subtitle parsing with live sync offset, SeekWatch recovery, Dialogue Boost, Auto-Skip Intro/Credits, and 1-hour idle pause exit.',
      },
      {
        title: 'Stream Warmup, Editions & Failover',
        description: 'Proactive stream warmup with Ready badges, Edition selector pills, automatic failover across alternate streams, and BufferWatch stall switching.',
      },
      {
        title: 'Discovery, End Screen & Live TV',
        description: 'Curated Home rows, End Screen recommendations with 5-second dwell previews, 1200px ClearLogos, Live TV channel zapping with EPG guide, and QR Stream Link pairing.',
      },
      {
        title: 'Ani-Sync, Display Scale & Quick Hub',
        description: 'Multi-tracker Ani-Sync (AniList, MyAnimeList, Shikimori, Simkl PIN), Interface Size scaling (100% / 90% / 80%), live overscan calibration brackets, QR/Email Forgot Password, Quick Hub, and SyncPlay.',
      },
    ],
  },
];

export const CHANGELOG_RELEASES = RAW_RELEASES.map((rel) => ({
  ...rel,
  highlights: rel.features,
}));

export const CURRENT_CHANGELOG = CHANGELOG_RELEASES[0];
export const LATEST_BIG_CHANGELOG = CHANGELOG_RELEASES.find((r) => isBigRelease(r.version)) || CURRENT_CHANGELOG;

export function getLastSeenChangelogVersion() {
  return readString(KEY_LAST_SEEN_CHANGELOG, '');
}

export function markLatestChangelogSeen() {
  writeString(KEY_LAST_SEEN_CHANGELOG, CURRENT_CHANGELOG.version);
}

export function shouldShowChangelogNotification() {
  const lastSeen = getLastSeenChangelogVersion();
  if (!lastSeen) return false;
  if (!isBigRelease(CURRENT_CHANGELOG.version)) return false;
  return lastSeen !== CURRENT_CHANGELOG.version;
}
