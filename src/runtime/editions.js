/**
 * Port of Jellio-TV Edition.kt.
 * Detects Theatrical, Director's Cut, Extended, IMAX, Unrated, Monochrome, and Remastered editions
 * from media source names/paths and Jellyfin/Gelato edition tags.
 */

export const MONOCHROME_REGEX = /\b(black\s*(?:&|and)\s*white|b&w|monochrome|noir\s*edition|chrome\s*edition|minus\s*color)\b/i;

export const CUT_PATTERNS = [
  { regex: /\bdirector'?s?\s*cut\b/i, label: "Director's Cut" },
  { regex: /\bfinal\s*cut\b/i, label: 'Final Cut' },
  { regex: /\bultimate\s*(?:edition|cut)\b/i, label: 'Ultimate Edition' },
  { regex: /\bextended\s*(?:edition|cut)?\b/i, label: 'Extended Edition' },
  { regex: /\bspecial\s*edition\b/i, label: 'Special Edition' },
  { regex: /\bunrated(?:\s*(?:edition|cut))?\b/i, label: 'Unrated' },
  { regex: /\buncut\b/i, label: 'Uncut' },
  { regex: /\bimax(?:\s*enhanced)?\b/i, label: 'IMAX' },
  { regex: /\bopen\s*matte\b/i, label: 'Open Matte' },
  { regex: /\bremastered\b/i, label: 'Remastered' },
  { regex: /\bcriterion(?:\s*collection)?\b/i, label: 'Criterion' },
  { regex: /\btheatrical(?:\s*(?:edition|cut))?\b/i, label: 'Theatrical' },
];

/**
 * Extracts explicit edition label from a MediaSource or Item if tagged by server/Gelato.
 */
export function rawEditionTag(sourceOrItem) {
  if (!sourceOrItem || typeof sourceOrItem !== 'object') return null;
  const direct =
    sourceOrItem.Edition ||
    sourceOrItem.EditionName ||
    (sourceOrItem.ProviderIds && (sourceOrItem.ProviderIds.Edition || sourceOrItem.ProviderIds.GelatoEdition));
  if (typeof direct === 'string' && direct.trim()) {
    return direct.trim();
  }
  return null;
}

/**
 * Detects the edition label of a single MediaSource. Returns `'Standard'` when unmarked.
 */
export function detectSourceEdition(source) {
  if (!source || typeof source !== 'object') return 'Standard';
  const explicit = rawEditionTag(source);
  if (explicit) return explicit;

  const haystack = `${source.Name || ''} ${source.Path || ''}`.replace(/[._]+/g, ' ');
  if (!haystack.trim()) return 'Standard';

  const parts = [];
  for (const { regex, label } of CUT_PATTERNS) {
    if (regex.test(haystack)) {
      parts.push(label);
      break;
    }
  }
  if (MONOCHROME_REGEX.test(haystack)) {
    parts.push('Black & White');
  }

  return parts.length > 0 ? parts.join(' · ') : 'Standard';
}

/**
 * Groups an array of MediaSources by detected edition label while preserving source order.
 */
export function groupSourcesByEdition(sources) {
  const map = new Map();
  if (!Array.isArray(sources)) return map;
  for (const src of sources) {
    const edition = detectSourceEdition(src);
    if (!map.has(edition)) map.set(edition, []);
    map.get(edition).push(src);
  }
  return map;
}

/**
 * Returns distinct edition names when more than one edition exists (e.g. `['Standard', "Director's Cut"]`).
 * Returns `[]` when all sources belong to the same edition so no redundant pill row is rendered.
 */
export function getAvailableEditions(itemOrSources) {
  const sources = Array.isArray(itemOrSources)
    ? itemOrSources
    : (itemOrSources && Array.isArray(itemOrSources.MediaSources) ? itemOrSources.MediaSources : []);
  if (sources.length <= 1) return [];

  const groups = groupSourcesByEdition(sources);
  if (groups.size <= 1) return [];

  const editions = Array.from(groups.keys());
  // Keep 'Standard' or 'Theatrical' first when present
  editions.sort((a, b) => {
    const rank = (name) => (name === 'Theatrical' ? 0 : name === 'Standard' ? 1 : 2);
    return rank(a) - rank(b);
  });
  return editions;
}
