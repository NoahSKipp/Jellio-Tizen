// What's New changelog data for Jellio Tizen (1:1 with Jellio-TV Changelog.kt up to v1.7.0).
import { readString, writeString } from '../../runtime/storage.js';

const KEY_LAST_SEEN_CHANGELOG = 'jellio_last_seen_changelog';

export function isBigRelease(version) {
  if (!version || typeof version !== 'string') return false;
  const parts = version.replace(/^v/, '').split('.');
  return parts.length >= 3 && parts[2] === '0';
}

const RAW_RELEASES = [
  {
    version: '1.7.0',
    title: 'What\'s New in Jellio TV',
    subtitle: 'Version 1.7.0',
    summary: 'Interface Size scaling (100% / 90% / 80%), saved sign-in verification with header-only auth, and improved connection diagnostics.',
    features: [
      {
        title: 'Interface Size Scaling',
        description: 'Scale the entire TV interface between 100%, 90%, and 80% from Display settings so more rows and cards fit comfortably on large screens.',
      },
      {
        title: 'Hardened Saved Sign-In',
        description: 'Saved sessions verify credentials strictly in the Authorization header with automatic connection retry and clear status feedback.',
      },
      {
        title: 'Full Samsung Tizen Parity',
        description: 'Hardware AVPlay plane rendering, live VTT/SRT subtitle sync, Live TV channel zapping, and Ani-Sync integration.',
      },
    ],
  },
  {
    version: '1.6.0',
    title: 'What\'s New in Jellio TV',
    subtitle: 'Version 1.6.0',
    summary: 'QR Code & Email Forgot Password flows configured directly by your Jellio server.',
    features: [
      {
        title: 'Scan-to-Reset Password QR',
        description: 'When your server admin configures a password reset portal URL, Forgot Password displays an instant scannable QR code on your TV.',
      },
      {
        title: 'Email Password Reset',
        description: 'Supports server-managed email password reset links alongside Jellyfin\'s classic local PIN reset flow.',
      },
    ],
  },
  {
    version: '1.5.0',
    title: 'What\'s New in Jellio TV',
    subtitle: 'Version 1.5.0',
    summary: 'Automatic idle pause exit that saves your playback position and frees server streams.',
    features: [
      {
        title: '1-Hour Pause Protection',
        description: 'Leaving video paused for over an hour automatically saves your exact spot and exits the player cleanly.',
      },
      {
        title: 'Subtitle & Audio Sync Controls',
        description: 'Fine-tune per-title subtitle timing in 100ms steps and toggle Dialogue Boost directly from the player bar.',
      },
    ],
  },
  {
    version: '1.4.0',
    title: 'What\'s New in Jellio TV',
    subtitle: 'Version 1.4.0',
    summary: 'Smarter End-of-Playback recommendations powered by TMDB and watch recency.',
    features: [
      {
        title: 'TMDB End Screen Picks',
        description: 'More Like This at the end of a movie or series finale pulls fresh TMDB recommendations with Jellyfin Similar fallback.',
      },
      {
        title: '120-Day Rewatch Filtering',
        description: 'Recently watched titles are hidden from end-screen suggestions while older favorites remain eligible.',
      },
    ],
  },
  {
    version: '1.3.0',
    title: 'What\'s New in Jellio TV',
    subtitle: 'Version 1.3.0',
    summary: 'End-of-Movie & Series Finale More Like This screen with live dwell previews.',
    features: [
      {
        title: 'End Screen Recommendations',
        description: 'Finishing a movie or caught-up series finale reveals a curated More Like This row with Replay and Back controls.',
      },
      {
        title: '5-Second Dwell Backdrop Preview',
        description: 'Resting focus on a recommendation crossfades the background art and synopsis so you can pick what to watch next.',
      },
    ],
  },
  {
    version: '1.2.0',
    title: 'What\'s New in Jellio TV',
    subtitle: 'Version 1.2.0',
    summary: 'Instant Continue Watching & Next Up streaming, ultra-crisp 4K ClearLogos, and SeekWatch protection.',
    features: [
      {
        title: 'Instant Watch Rows on Home',
        description: 'Continue Watching and Next Up appear as soon as they arrive while catalog and genre rows load in the background.',
      },
      {
        title: 'Ultra-Crisp 1200px Show Logos',
        description: 'Hero and Showcase ClearLogos load at lossless quality=100 up to 1200px wide for razor-sharp 4K TV rendering.',
      },
      {
        title: 'SeekWatch Stream Recovery',
        description: 'Detects missed Direct Play seeks and unexpected backward jumps, automatically restoring your playback position.',
      },
    ],
  },
  {
    version: '1.1.0',
    title: 'What\'s New in Jellio TV',
    subtitle: 'Version 1.1.0',
    summary: 'Refined Settings navigation, Quick Hub onboarding step, and smoother Profile browsing.',
    features: [
      {
        title: 'Streamlined Two-Pane Settings',
        description: 'Scrollable category rail with instant focus memory and Back navigation from any setting back to its category.',
      },
      {
        title: 'Quick Hub Setup Step',
        description: 'Configure your preferred Quick Hub remote shortcut right inside the first-run Setup Wizard.',
      },
    ],
  },
  {
    version: '1.0.0',
    title: 'What\'s New in Jellio TV',
    subtitle: 'Version 1.0.0',
    summary: 'Jellio TV 1.0 milestone with unified ErrorState recovery, Ani-Sync, Live TV QR Pairing, and cinema polish.',
    features: [
      {
        title: 'Jellio TV 1.0 Milestone',
        description: 'Complete cinema-grade TV interface with unified retry cards, blurred cast headers, and preserved Home scroll state.',
      },
      {
        title: 'Ani-Sync & Simkl Integration',
        description: 'Connect AniList, MyAnimeList, Kitsu, and Simkl to sync anime watch progress automatically.',
      },
      {
        title: 'Live TV Stream Links & QR Pairing',
        description: 'Pair personal M3U/Xtream streams via QR code and zap channels effortlessly with Up/Down.',
      },
    ],
  },
  {
    version: '0.85.0',
    title: 'What\'s New in Jellio TV',
    subtitle: 'Version 0.85.0',
    summary: 'Proactive stream warmup with Ready badges, smarter Top Picks recommendations, and typo-tolerant fuzzy search.',
    features: [
      {
        title: 'Expanded Stream Warmup & Ready Badge',
        description: 'Streams warm up ahead of time across Home, detail pages, and backup sources, with a Ready badge shown in the stream picker.',
      },
      {
        title: 'Smarter Personal Top Picks',
        description: 'Top Picks uses weighted taste signals, recency decay, cast and director affinity, diversity caps, and deduplication across Home rows.',
      },
      {
        title: 'Fuzzy Search & Similar Results',
        description: 'Search handles typos and aliases cleanly with query suggestions and an always-on Similar results row.',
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
