/**
 * Port of Jellio-TV ResumeRules.kt (v1.2.4 / v1.2.7 / v1.2.8).
 * Consistent resume threshold, finished detection, and Continue Watching recency sorting.
 */

export const FINISHED_FRACTION = 0.9;

function parseLastPlayedTimestamp(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return 0;
  const ts = Date.parse(dateStr);
  return Number.isFinite(ts) ? ts : 0;
}

/**
 * True if an item has a saved playback position strictly before the 90% finished mark
 * and is not explicitly marked `Played`.
 */
export function isPartlyWatched(item) {
  if (!item || typeof item !== 'object') return false;
  const ud = item.UserData || {};
  if (ud.Played === true) return false;
  const posTicks = Number(ud.PlaybackPositionTicks || 0);
  if (posTicks <= 0) return false;
  const runtimeTicks = Number(item.RunTimeTicks || 0);
  if (runtimeTicks > 0 && posTicks / runtimeTicks >= FINISHED_FRACTION) {
    return false;
  }
  return true;
}

/**
 * True if an item is marked `Played` or its saved position is >= 90% of runtime.
 */
export function isFinished(item) {
  if (!item || typeof item !== 'object') return false;
  const ud = item.UserData || {};
  if (ud.Played === true) return true;
  const posTicks = Number(ud.PlaybackPositionTicks || 0);
  const runtimeTicks = Number(item.RunTimeTicks || 0);
  if (runtimeTicks > 0 && posTicks / runtimeTicks >= FINISHED_FRACTION) {
    return true;
  }
  return false;
}

/**
 * Filters non-video entries (e.g. audiobooks / books) and sorts most-recently-played first.
 * Preserves input order when timestamps tie or are absent.
 */
export function recentlyPlayedFirst(items) {
  if (!Array.isArray(items)) return [];
  const NON_VIDEO_TYPES = new Set(['Book', 'AudioBook', 'Audio', 'Photo', 'Folder']);
  return items
    .map((item, idx) => ({ item, idx }))
    .filter(({ item }) => {
      if (!item || typeof item !== 'object') return false;
      if (item.MediaType && item.MediaType !== 'Video') return false;
      if (item.Type && NON_VIDEO_TYPES.has(item.Type)) return false;
      return isPartlyWatched(item);
    })
    .sort((a, b) => {
      const ta = parseLastPlayedTimestamp(a.item.UserData && a.item.UserData.LastPlayedDate);
      const tb = parseLastPlayedTimestamp(b.item.UserData && b.item.UserData.LastPlayedDate);
      if (tb !== ta) return tb - ta;
      return a.idx - b.idx;
    })
    .map(({ item }) => item);
}
