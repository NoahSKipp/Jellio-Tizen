/**
 * Port of Jellio-TV EndRecs.kt (v1.3.0 / v1.4.0), PausedTooLong.kt (v1.5.0), and SeekWatch.kt (v1.2.4 / v1.2.6).
 */

export const END_RECS_LIMIT = 12;
export const END_RECS_PREVIEW_DELAY_MS = 5000;
export const END_RECS_OLD_DAYS = 120;
export const PAUSED_EXIT_LIMIT_MS = 60 * 60 * 1000; // 1 hour

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Determines whether playback ending should show the "More Like This" End Screen:
 * - Movies always qualify
 * - Standalone videos qualify
 * - Episodes qualify ONLY when `hasNextEpisode === false` (series/season finale or latest aired episode)
 */
export function endRecsQualify(item, hasNextEpisode = false) {
  if (!item || typeof item !== 'object') return false;
  if (item.Type === 'Episode') {
    return !hasNextEpisode;
  }
  return item.Type === 'Movie' || item.Type === 'Video' || !item.Type;
}

/**
 * For an Episode, recommendations should be fetched for its parent `SeriesId` rather than the episode ID.
 */
export function recommendationSourceId(item) {
  if (!item || typeof item !== 'object') return null;
  if (item.Type === 'Episode' && item.SeriesId) return item.SeriesId;
  return item.Id || null;
}

/**
 * Returns `'tv'` for Series/Episode and `'movie'` for Movies so TMDB recommendations query the right catalog.
 */
export function recommendationMediaType(item) {
  if (!item || typeof item !== 'object') return 'movie';
  if (item.Type === 'Episode' || item.Type === 'Series') return 'tv';
  return 'movie';
}

/**
 * Extracts TMDB ID from `item.ProviderIds` or `seriesItem.ProviderIds` (case-insensitive key lookup).
 */
export function tmdbIdOf(item, seriesItem = null) {
  const candidates = item && item.Type === 'Episode'
    ? [seriesItem, item]
    : [item, seriesItem];

  for (const target of candidates) {
    const pids = target && target.ProviderIds;
    if (!pids || typeof pids !== 'object') continue;
    for (const [k, v] of Object.entries(pids)) {
      if (k.toLowerCase() === 'tmdb' && v) {
        const cleaned = String(v).trim();
        if (/^\d+$/.test(cleaned)) return cleaned;
      }
    }
  }
  return null;
}

/**
 * Extracts items from a DetailScreen "More Like This" row if already loaded.
 */
export function similarRowItems(rows) {
  if (!Array.isArray(rows)) return [];
  const match = rows.find((r) => r && (r.id === 'similar' || /more like this|similar/i.test(r.title || '')));
  return match && Array.isArray(match.items) ? match.items : [];
}

/**
 * Filters recommendations per v1.3.0 / v1.4.0 rules:
 * - Excludes the title that just finished (and its parent SeriesId)
 * - Excludes titles watched within the last 120 days (`END_RECS_OLD_DAYS`)
 * - Keeps unwatched titles AND titles watched more than 120 days ago
 * - Deduplicates by Id and caps at `END_RECS_LIMIT` (12)
 */
export function keepRecommendations(items, currentItem, nowMs = Date.now()) {
  if (!Array.isArray(items)) return [];
  const excludeIds = new Set();
  if (currentItem && currentItem.Id) excludeIds.add(String(currentItem.Id));
  if (currentItem && currentItem.SeriesId) excludeIds.add(String(currentItem.SeriesId));

  const cutoffMs = nowMs - END_RECS_OLD_DAYS * DAY_MS;
  const out = [];

  for (const rec of items) {
    if (!rec || !rec.Id) continue;
    const id = String(rec.Id);
    if (excludeIds.has(id)) continue;

    const ud = rec.UserData || {};
    if (ud.Played === true) {
      const lastPlayed = ud.LastPlayedDate ? Date.parse(ud.LastPlayedDate) : NaN;
      // If watched recently (within 120 days) or Played without an old timestamp, skip it
      if (!Number.isFinite(lastPlayed) || lastPlayed > cutoffMs) {
        continue;
      }
    }

    excludeIds.add(id);
    out.push(rec);
    if (out.length >= END_RECS_LIMIT) break;
  }

  return out;
}

/**
 * Prefers TMDB recommendations when non-empty, falling back to Jellyfin `/Items/{id}/Similar`.
 */
export function chooseRecommendations({ tmdbItems = [], jellyfinSimilar = [], currentItem = null, nowMs = Date.now() }) {
  const fromTmdb = keepRecommendations(tmdbItems, currentItem, nowMs);
  if (fromTmdb.length > 0) return fromTmdb;
  return keepRecommendations(jellyfinSimilar, currentItem, nowMs);
}

/**
 * Formats preview metadata for the 5-second dwell preview on EndScreen.
 */
export function previewRec(item) {
  if (!item || typeof item !== 'object') return null;
  return {
    id: item.Id,
    title: item.Name || '',
    year: item.ProductionYear ? String(item.ProductionYear) : '',
    rating: item.CommunityRating ? Number(item.CommunityRating).toFixed(1) : '',
    officialRating: item.OfficialRating || '',
    overview: item.Overview || '',
  };
}

/**
 * Port of PausedTooLong.kt (v1.5.0):
 * Returns true once playback has remained continuously paused for >= 1 hour.
 */
export function shouldExitAfterPause(pausedSinceMs, nowMs = Date.now(), limitMs = PAUSED_EXIT_LIMIT_MS) {
  if (!pausedSinceMs || !Number.isFinite(pausedSinceMs) || pausedSinceMs <= 0) return false;
  return nowMs - pausedSinceMs >= limitMs;
}

/**
 * Port of SeekWatch.kt (v1.2.4 / v1.2.6):
 * Guards against two Direct Play / HLS container bugs on TV media engines:
 * 1. A user seek lands back at 0 or misses the target by > 15s after ready -> re-issue seek once.
 * 2. Mid-playback spontaneous jump backward > 30s without user seek -> restore prior position.
 */
export class SeekWatch {
  constructor() {
    this.pendingTargetTicks = null;
    this.pendingIssuedAtMs = 0;
    this.retriedCurrentTarget = false;
    this.lastTrustedPositionTicks = 0;
  }

  recordSeek(targetTicks, nowMs = Date.now()) {
    this.pendingTargetTicks = Math.max(0, Number(targetTicks) || 0);
    this.pendingIssuedAtMs = nowMs;
    this.retriedCurrentTarget = false;
  }

  clearSeek() {
    this.pendingTargetTicks = null;
    this.pendingIssuedAtMs = 0;
    this.retriedCurrentTarget = false;
  }

  /**
   * Evaluates a reported playback position (in ticks) and returns:
   * - `{ action: 'retry-seek', targetTicks }` when a seek missed its mark
   * - `{ action: 'recover-jump', targetTicks }` when playback spontaneously jumped backward > 30s
   * - `{ action: 'none' }` when healthy
   */
  observePosition(positionTicks, isSeeking = false, nowMs = Date.now()) {
    const pos = Math.max(0, Number(positionTicks) || 0);
    if (isSeeking) return { action: 'none' };

    const TICKS_PER_SEC = 10_000_000;

    if (this.pendingTargetTicks !== null) {
      const elapsed = nowMs - this.pendingIssuedAtMs;
      const diff = Math.abs(pos - this.pendingTargetTicks);
      if (diff <= 15 * TICKS_PER_SEC) {
        // Landed near target
        this.lastTrustedPositionTicks = pos;
        this.clearSeek();
        return { action: 'none' };
      }
      if (elapsed >= 1200 && !this.retriedCurrentTarget) {
        this.retriedCurrentTarget = true;
        this.pendingIssuedAtMs = nowMs;
        return { action: 'retry-seek', targetTicks: this.pendingTargetTicks };
      }
      if (elapsed >= 5000) {
        // Give up retrying after 5s so we never loop forever on unseekable streams
        this.lastTrustedPositionTicks = pos;
        this.clearSeek();
      }
      return { action: 'none' };
    }

    // Spontaneous > 30s backward jump check during steady playback
    const jumpBack = this.lastTrustedPositionTicks - pos;
    if (this.lastTrustedPositionTicks > 45 * TICKS_PER_SEC && jumpBack > 30 * TICKS_PER_SEC) {
      const target = this.lastTrustedPositionTicks;
      this.recordSeek(target, nowMs);
      this.retriedCurrentTarget = true; // recover at most once
      return { action: 'recover-jump', targetTicks: target };
    }

    if (pos > 0) {
      this.lastTrustedPositionTicks = pos;
    }
    return { action: 'none' };
  }
}
